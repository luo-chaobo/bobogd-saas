"use strict";

const { createHash } = require("node:crypto");
const { parseArgs } = require("node:util");
const { createPool } = require("mysql2/promise");
const { parseTenantDatabaseConfigs } = require("../lib/saas-tenant-pools");
const { readTenantRowSnapshot, restoreEmptyTenantState } = require("../lib/saas-row-restore");

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: "string" }, target: { type: "string" }, "catalog-database": { type: "string" },
    "tenant-id": { type: "string" }, "server-uuid": { type: "string" }, "apply-sha256": { type: "string" },
  } });
  const { source, target } = values;
  const catalog = values["catalog-database"];
  const tenantId = values["tenant-id"];
  const uuid = values["server-uuid"];
  const applyHash = values["apply-sha256"];
  const { MYSQL_HOST: host, MYSQL_PORT: portText, MYSQL_USER: user, MYSQL_PASSWORD: password } = process.env;
  const port = Number(portText);
  const schema = /^[a-zA-Z0-9_]{1,64}$/;
  if (![source, target, catalog].every((name) => schema.test(name || "")) || !/^bobo_restore_[a-z0-9_]{1,40}$/.test(target || "") || new Set([source, target, catalog].map((name) => String(name).toLowerCase())).size !== 3 ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(tenantId || "") || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid || "") ||
      (applyHash !== undefined && !/^[a-f0-9]{64}$/.test(applyHash)) || !host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || password === undefined) {
    throw new Error("需要指定不同的源库、空目标库、平台目录、租户 ID、MySQL 服务器 UUID 和连接参数");
  }
  const configs = parseTenantDatabaseConfigs(process.env.SAAS_TENANT_DATABASES_JSON, { catalogDatabase: catalog });
  if (Object.values(configs).some((item) => item.database.toLowerCase() === target.toLowerCase())) throw new Error("恢复目标已用于租户，拒绝覆盖");
  const options = { host, port, user, password, dateStrings: true, connectionLimit: 2 };
  const sourcePool = createPool({ ...options, database: source });
  const targetPool = createPool({ ...options, database: target });
  const connection = await sourcePool.getConnection();
  const tenantHash = createHash("sha256").update(tenantId).digest("hex").slice(0, 40);
  const lockName = `bobo_state_${tenantHash}`;
  const webhookLockName = `bobo_webhooks_${tenantHash}`;
  let locked = false;
  let webhookLocked = false;
  try {
    for (const [pool, database] of [[sourcePool, source], [targetPool, target]]) {
      const [[identity]] = await pool.query("SELECT @@server_uuid AS uuid, DATABASE() AS database_name");
      if (identity.uuid.toLowerCase() !== uuid.toLowerCase() || identity.database_name !== database) throw new Error("数据库身份不匹配");
    }
    const [tenants] = await connection.execute(`SELECT t.slug, p.database_name FROM \`${catalog}\`.saas_tenants t LEFT JOIN \`${catalog}\`.saas_tenant_database_provisions p ON p.tenant_id = t.tenant_id WHERE t.tenant_id = ?`, [tenantId]);
    if (tenants.length !== 1 || (tenants[0].database_name || configs[tenants[0].slug]?.database) !== source) throw new Error("租户与源数据库登记不匹配");
    const [registered] = await connection.execute(`SELECT tenant_id FROM \`${catalog}\`.saas_tenant_database_provisions WHERE database_name = ?`, [target]);
    if (registered.length) throw new Error("恢复目标已登记给租户，拒绝覆盖");
    const [[webhookLock]] = await connection.execute("SELECT GET_LOCK(?, 15) AS acquired", [webhookLockName]);
    if (Number(webhookLock.acquired) !== 1) throw new Error("未能取得租户回传锁");
    webhookLocked = true;
    const [[lock]] = await connection.execute("SELECT GET_LOCK(?, 15) AS acquired", [lockName]);
    if (Number(lock.acquired) !== 1) throw new Error("未能取得租户写锁");
    locked = true;
    const [marker] = await connection.query("SELECT id FROM bobo_state_write_lock WHERE id = 1");
    if (marker.length !== 1) throw new Error("源租户行存储尚未启用");
    const [tables] = await targetPool.query("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
    if (tables.length !== 1 || tables[0].name !== "app_state") throw new Error("恢复目标必须仅包含 app_state 表");
    const [[targetRows]] = await targetPool.query("SELECT COUNT(*) AS count FROM app_state");
    if (Number(targetRows.count) !== 0) throw new Error("恢复目标不是空数据库");
    const snapshot = await readTenantRowSnapshot(sourcePool);
    const hash = createHash("sha256").update(JSON.stringify([uuid.toLowerCase(), source, target, tenantId, snapshot])).digest("hex");
    if (applyHash !== undefined && applyHash !== hash) throw new Error("源数据已变化，请重新预览");
    if (applyHash !== undefined) await restoreEmptyTenantState(targetPool, snapshot);
    const counts = Object.fromEntries(Object.entries(snapshot).map(([name, records]) => [name, Object.keys(records).length]));
    console.log(JSON.stringify({ applied: applyHash !== undefined, sha256: hash, counts }, null, 2));
  } finally {
    if (locked) await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]);
    if (webhookLocked) await connection.execute("SELECT RELEASE_LOCK(?)", [webhookLockName]);
    connection.release();
    await Promise.all([sourcePool.end(), targetPool.end()]);
  }
}

main().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });
