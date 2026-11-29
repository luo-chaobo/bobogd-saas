"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTenantStateStore } = require("../lib/saas-state-store");

test("mobile board state reads its business sections without audit logs", async () => {
  const tables = [];
  const connection = {
    async query() { return [[]]; },
    async execute(sql) { const match = sql.match(/FROM `([^`]+)`/); if (match) tables.push(match[1]); return [[]]; },
    async commit() {}, async rollback() {}, release() {},
  };
  const pool = { async execute() { return [[]]; }, async getConnection() { return connection; } };
  const store = createTenantStateStore({ driver: "mysql", pool, dataDir: "." });
  const state = await store.readMobileBoardState({ tenantId: "a", slug: "a" });
  for (const table of ["bobo_orders_v2", "bobo_work_orders_v2", "bobo_routes_v2", "bobo_reports_v2", "bobo_exceptions_v2", "raw_users"]) assert.ok(tables.includes(table), table);
  assert.ok(!tables.includes("raw_audit_logs"));
  assert.deepEqual(state.auditLogs, []);
});
