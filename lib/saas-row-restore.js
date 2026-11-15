"use strict";

const { isDeepStrictEqual } = require("node:util");
const { readConsistentRowState } = require("./row-state-reader");
const { buildLegacyState } = require("./legacy-reconstruction");

async function readTenantRowSnapshot(pool) {
  const state = await readConsistentRowState(pool);
  return buildLegacyState(state, state.auditLogs);
}

async function restoreEmptyTenantState(pool, snapshot) {
  const state = buildLegacyState(snapshot, snapshot.auditLogs);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [tables] = await connection.query("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
    if (tables.length !== 1 || tables[0].name !== "app_state") throw new Error("恢复目标必须仅包含 app_state 表");
    const [rows] = await connection.query("SELECT name FROM app_state FOR UPDATE");
    if (rows.length) throw new Error("恢复目标不是空数据库");
    await connection.execute("INSERT INTO app_state (name, value_json, updated_at) VALUES ('main', CAST(? AS JSON), NOW())", [JSON.stringify(state)]);
    const [[restored]] = await connection.query("SELECT CAST(value_json AS CHAR CHARACTER SET utf8mb4) AS payload FROM app_state WHERE name = 'main'");
    if (!isDeepStrictEqual(JSON.parse(restored.payload), state)) throw new Error("恢复数据核对失败");
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { readTenantRowSnapshot, restoreEmptyTenantState };
