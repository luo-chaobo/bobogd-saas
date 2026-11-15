"use strict";

const { createHash } = require("node:crypto");
const { parseArgs } = require("node:util");
const { createPool } = require("mysql2/promise");
const { readForwardSnapshot, writeForwardSnapshot } = require("../lib/forward-row-migration");
const { prepareTenantRowState } = require("../lib/saas-row-migration");
const { parseTenantDatabaseConfigs } = require("../lib/saas-tenant-pools");

async function main() {
  const { values } = parseArgs({ options: {
    database: { type: "string" }, "catalog-database": { type: "string" }, "tenant-id": { type: "string" },
    "server-uuid": { type: "string" }, "apply-sha256": { type: "string" },
  } });
  const database = values.database;
  const catalog = values["catalog-database"];
  const tenantId = values["tenant-id"];
  const uuid = values["server-uuid"];
  const applyHash = values["apply-sha256"];
  const host = process.env.MYSQL_HOST;
  const port = Number(process.env.MYSQL_PORT);
  const user = process.env.MYSQL_USER;
  const password = process.env.MYSQL_PASSWORD;
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database || "") || !/^[a-zA-Z0-9_]{1,64}$/.test(catalog || "") || catalog === database || !/^[a-zA-Z0-9_-]{1,80}$/.test(tenantId || "") ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(uuid || "") ||
      (applyHash !== undefined && !/^[a-f0-9]{64}$/.test(applyHash)) ||
      !host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || password === undefined) {
    throw new Error("需要明确指定租户 ID、数据库、MySQL 服务器 UUID 和连接参数");
  }
  const pool = createPool({ host, port, user, password, database, dateStrings: true, connectionLimit: 2 });
  const connection = await pool.getConnection();
  const lockName = `bobo_state_${createHash("sha256").update(tenantId).digest("hex").slice(0, 40)}`;
  let locked = false;
  try {
    const [[identity]] = await connection.query("SELECT @@server_uuid AS uuid, DATABASE() AS database_name");
    if (identity.uuid.toLowerCase() !== uuid.toLowerCase() || identity.database_name !== database) throw new Error("数据库身份不匹配");
    const [tenants] = await connection.execute(`SELECT t.slug, p.database_name FROM \`${catalog}\`.saas_tenants t LEFT JOIN \`${catalog}\`.saas_tenant_database_provisions p ON p.tenant_id = t.tenant_id WHERE t.tenant_id = ?`, [tenantId]);
    if (tenants.length !== 1) throw new Error("租户不存在");
    let registeredDatabase = tenants[0].database_name;
    if (!registeredDatabase) {
      const configs = parseTenantDatabaseConfigs(process.env.SAAS_TENANT_DATABASES_JSON, { catalogDatabase: catalog });
      registeredDatabase = configs[tenants[0].slug]?.database;
    }
    if (registeredDatabase !== database) throw new Error("租户与业务数据库登记不匹配");
    const [[lock]] = await connection.execute("SELECT GET_LOCK(?, 15) AS acquired", [lockName]);
    if (Number(lock.acquired) !== 1) throw new Error("未能取得租户写锁");
    locked = true;
    const [tables] = await connection.query("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
    if (tables.length !== 1 || tables[0].name !== "app_state") throw new Error("租户库必须仅包含 app_state；请先检查已有表");
    const snapshot = await readForwardSnapshot(pool, prepareTenantRowState);
    const hash = createHash("sha256").update(JSON.stringify([uuid.toLowerCase(), database, tenantId, snapshot])).digest("hex");
    if (applyHash !== undefined && applyHash !== hash) throw new Error("源数据已变化，请重新预览");
    if (applyHash !== undefined) await writeForwardSnapshot(pool, snapshot, 0, { allowLegacy: true });
    const counts = Object.fromEntries(Object.entries(snapshot.state).map(([name, records]) => [name, Object.keys(records).length]));
    console.log(JSON.stringify({ applied: applyHash !== undefined, sha256: hash, counts }, null, 2));
  } finally {
    if (locked) await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]);
    connection.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
