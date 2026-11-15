"use strict";

const fs = require("fs");
const path = require("path");
const { readRowState, readConsistentRowState, withConsistentRowRead, ROW_METADATA } = require("./row-state-reader");
const { applyRowChanges } = require("./row-state-writer");
const { SECTIONS } = require("./state-sql-rehearsal");

function createTenantStateStore({ driver, pool, getPool, dataDir, requireRows = false }) {
  const rowOwners = new WeakMap();
  if (!dataDir) throw new Error("tenant state store requires dataDir");
  if (driver === "mysql" && !getPool && (!pool || typeof pool.execute !== "function")) throw new Error("MySQL tenant state store requires a pool resolver");
  if (!["mysql", "json"].includes(driver)) throw new Error("unsupported tenant state driver");

  function tenantPool(tenant) {
    if (getPool) {
      if (!tenant || typeof tenant !== "object" || !tenant.tenantId || !tenant.slug) throw new Error("tenant context is required");
      const resolvedPool = getPool(tenant);
      if (!resolvedPool || typeof resolvedPool.execute !== "function") throw new Error("tenant database is unavailable");
      return resolvedPool;
    }
    return pool;
  }

  function getStateKey(tenant) {
    if (getPool) return "main";
    const key = String(tenant?.stateKey || "").trim();
    if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(key)) throw new Error("tenant state key is invalid");
    return key;
  }

  function getJsonPath(tenant) {
    const tenantId = String(tenant?.tenantId || "").trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(tenantId)) throw new Error("tenant ID is invalid");
    return path.join(dataDir, "tenants", `${tenantId}.json`);
  }

  async function usesRowStorage(currentPool) {
    const [tables] = await currentPool.execute("SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bobo_state_write_lock'");
    if (!tables.length) return false;
    const [rows] = await currentPool.execute("SELECT id FROM bobo_state_write_lock");
    if (!rows.length) return false;
    if (rows.length !== 1 || Number(rows[0].id) !== 1) throw new Error("租户行存储写锁无效");
    return true;
  }

  async function read(tenant) {
    if (driver === "mysql") {
      const currentPool = tenantPool(tenant);
      if (await usesRowStorage(currentPool)) {
        const state = await readConsistentRowState(currentPool);
        rowOwners.set(state, { tenantId: tenant.tenantId, slug: tenant.slug, pool: currentPool });
        return state;
      }
      if (requireRows) throw new Error("租户尚未完成拆表，已拒绝使用旧存储");
      const [rows] = await currentPool.execute("SELECT value_json FROM app_state WHERE name = ? LIMIT 1", [getStateKey(tenant)]);
      if (!rows.length) return null;
      return typeof rows[0].value_json === "string" ? JSON.parse(rows[0].value_json) : rows[0].value_json;
    }
    const file = getJsonPath(tenant);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  }

  async function readReportContext(tenant, routeId, userId) {
    if (driver !== "mysql" || !getPool) return null;
    const currentPool = tenantPool(tenant);
    if (!await usesRowStorage(currentPool)) return null;
    return withConsistentRowRead(currentPool, async (connection) => {
      const sections = { users: { where: "record_id = ?", params: [String(userId || "")] } };
      if (typeof routeId === "string" && routeId.length <= 80) {
        const [targets] = await connection.execute(
          "SELECT w.id AS work_order_id, w.order_id FROM bobo_routes_v2 r JOIN bobo_work_orders_v2 w ON w.id = r.work_order_id WHERE r.id = ?",
          [routeId]
        );
        if (targets.length) {
          const target = targets[0];
          sections.workOrders = { where: "id = ?", params: [target.work_order_id] };
          sections.orders = { where: "id = ?", params: [target.order_id] };
          sections.routes = { where: "work_order_id = ?", params: [target.work_order_id] };
          sections.reports = { where: "work_order_id = ?", params: [target.work_order_id] };
          sections.exceptions = { where: "work_order_id = ?", params: [target.work_order_id] };
        }
      }
      return readRowState(connection, { sections, trackChanges: false });
    });
  }

  async function readUserState(tenant, userId) {
    if (driver !== "mysql" || !getPool) return null;
    const currentPool = tenantPool(tenant);
    if (!await usesRowStorage(currentPool)) return null;
    return withConsistentRowRead(currentPool, (connection) => readRowState(connection, {
      sections: { users: { where: "record_id = ?", params: [String(userId || "")] } },
      trackChanges: false,
    }));
  }

  async function write(tenant, state) {
    if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("tenant state must be an object");
    if (driver === "mysql") {
      if (state[ROW_METADATA]) {
        const owner = rowOwners.get(state);
        const currentPool = tenantPool(tenant);
        if (!tenant?.tenantId || owner?.tenantId !== tenant.tenantId || owner.slug !== tenant.slug || owner.pool !== currentPool) throw new Error("行存储状态不属于当前租户");
        const allowed = new Set(SECTIONS.map(([name]) => name));
        if (Object.keys(state).some((key) => !allowed.has(key))) throw new Error("行存储包含未映射的数据，已拒绝写入");
        const connection = await currentPool.getConnection();
        try {
          await connection.beginTransaction();
          const [locks] = await connection.execute("SELECT id FROM bobo_state_write_lock WHERE id = 1 FOR UPDATE");
          if (locks.length !== 1) throw new Error("租户行存储写锁缺失");
          await applyRowChanges(connection, state);
          const refreshed = await readRowState(connection);
          await connection.commit();
          const metadata = state[ROW_METADATA];
          metadata.clear();
          for (const [section, rows] of refreshed[ROW_METADATA]) metadata.set(section, rows);
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally {
          connection.release();
        }
        return;
      }
      const currentPool = tenantPool(tenant);
      if (await usesRowStorage(currentPool)) throw new Error("行存储写入缺少原始状态，已拒绝覆盖");
      if (requireRows) throw new Error("租户尚未完成拆表，已拒绝使用旧存储");
      await currentPool.execute(
        "REPLACE INTO app_state (name, value_json, updated_at) VALUES (?, CAST(? AS JSON), NOW())",
        [getStateKey(tenant), JSON.stringify(state)]
      );
      return;
    }
    const file = getJsonPath(tenant);
    const folder = path.dirname(file);
    fs.mkdirSync(folder, { recursive: true });
    const temporaryFile = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(temporaryFile, file);
  }

  async function isRowStorage(tenant) {
    return driver === "mysql" && await usesRowStorage(tenantPool(tenant));
  }

  return { read, readReportContext, readUserState, isRowStorage, write };
}

module.exports = { createTenantStateStore };
