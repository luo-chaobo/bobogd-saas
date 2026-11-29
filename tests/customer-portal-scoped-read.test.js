"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTenantStateStore } = require("../lib/saas-state-store");

test("customer portal reads only authorized customer sections without audit logs", async () => {
  const queries = [];
  const connection = {
    async query(sql) { queries.push({ sql, params: [] }); return [[]]; },
    async execute(sql, params) { queries.push({ sql, params }); return [[]]; },
    async commit() {}, async rollback() {}, release() {},
  };
  const pool = {
    async execute(sql) { return [sql.includes("information_schema") ? [{ TABLE_NAME: "bobo_state_write_lock" }] : [{ id: 1 }]]; },
    async getConnection() { return connection; },
  };
  const store = createTenantStateStore({ driver: "mysql", pool, dataDir: "." });
  const state = await store.readCustomerPortalState({ tenantId: "factory", slug: "factory" }, "customer-a");
  assert.deepEqual(state.orders, []);
  assert.equal(queries.some(({ sql }) => sql.includes("raw_audit_logs")), false);
  for (const table of ["bobo_orders_v2", "bobo_work_orders_v2", "bobo_routes_v2", "bobo_reports_v2", "bobo_exceptions_v2", "raw_customers"]) {
    const query = queries.find(({ sql }) => sql.includes(`FROM \`${table}\``));
    assert.ok(query, `missing ${table}`);
    assert.deepEqual(query.params, ["customer-a"]);
  }
  await assert.rejects(store.readCustomerPortalState({ tenantId: "factory", slug: "factory" }, ""), /customer/i);
});
