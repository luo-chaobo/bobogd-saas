"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSaasStore } = require("../lib/saas-store");

function createPool(tenant) {
  const statements = [];
  const query = async (sql) => {
    statements.push(sql);
    if (sql.includes("FROM saas_tenants")) return [[tenant].filter(Boolean)];
    if (sql.includes("delegation_count")) return [[{ delegation_count: 0, task_count: 0, rebate_count: 0 }]];
    return [{ affectedRows: 1 }];
  };
  const connection = {
    execute: query,
    beginTransaction: async () => { statements.push("BEGIN"); },
    commit: async () => { statements.push("COMMIT"); },
    rollback: async () => { statements.push("ROLLBACK"); },
    release() {},
  };
  return { statements, execute: query, getConnection: async () => connection };
}

test("tenant deletion preserves the platform tenant", async () => {
  const pool = createPool({ tenant_id: "future-machinery", slug: "future-machinery", name: "未来机械", tenant_type: "company" });
  const store = createSaasStore(pool);

  const result = await store.getTenantDeletionBlockers("future-machinery");

  assert.equal(result.blocked, true);
  assert.equal(result.reason, "平台主租户不可删除");
});

test("tenant deletion removes catalog records and retains its deletion audit", async () => {
  const pool = createPool({ tenant_id: "ten_example", slug: "example", name: "示例租户", tenant_type: "company" });
  const store = createSaasStore(pool);

  const result = await store.deleteTenant("ten_example", "platform-admin");

  assert.deepEqual(result, { tenantId: "ten_example", slug: "example", name: "示例租户" });
  assert.equal(pool.statements.some((sql) => sql.includes("INSERT INTO saas_audit_logs")), true);
  assert.equal(pool.statements.some((sql) => sql.includes("DELETE FROM saas_tenant_database_provisions")), true);
  assert.equal(pool.statements.some((sql) => sql.includes("DELETE FROM saas_tenants")), true);
  assert.equal(pool.statements.at(-1), "COMMIT");
});
