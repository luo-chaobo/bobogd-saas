"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTenantStateStore } = require("../lib/saas-state-store");

test("each tenant reads and writes only app_state.main in its own database", async () => {
  const calls = [];
  const pools = Object.fromEntries(["future-machinery", "xrjx"].map((slug) => [slug, {
    execute: async (sql, params) => {
      calls.push({ slug, sql, params });
      if (sql.includes("information_schema.tables")) return [[]];
      return sql.startsWith("SELECT") ? [[{ value_json: JSON.stringify({ company: slug }) }]] : [{ affectedRows: 1 }];
    },
  }]));
  const store = createTenantStateStore({ driver: "mysql", dataDir: "unused", getPool: (tenant) => pools[tenant.slug] });

  const first = await store.read({ tenantId: "future", slug: "future-machinery", stateKey: "must-not-be-used" });
  await store.write({ tenantId: "partner", slug: "xrjx", stateKey: "must-not-be-used" }, { company: "xrjx" });

  assert.deepEqual(first, { company: "future-machinery" });
  const stateCalls = calls.filter(({ sql }) => sql.includes("app_state"));
  assert.deepEqual(stateCalls.map(({ slug }) => slug), ["future-machinery", "xrjx"]);
  assert.equal(stateCalls[0].params[0], "main");
  assert.equal(stateCalls[1].params[0], "main");
});

test("tenant state store rejects a missing tenant context instead of falling back", async () => {
  const store = createTenantStateStore({
    driver: "mysql",
    dataDir: "unused",
    getPool: () => { throw new Error("tenant database is not configured"); },
  });

  await assert.rejects(store.read(null), /tenant context is required/);
  await assert.rejects(store.write(null, { users: [] }), /tenant context is required/);
});

test("row state is bound to the tenant whose database supplied it", async () => {
  const connection = {
    query: async () => [[]],
    execute: async (sql) => sql.includes("bobo_state_write_lock") ? [[{ id: 1 }]] : [[]],
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
  };
  const pool = {
    execute: async () => [[{ TABLE_NAME: "bobo_state_write_lock", id: 1 }]],
    getConnection: async () => connection,
  };
  const store = createTenantStateStore({ driver: "mysql", dataDir: "unused", getPool: () => pool });
  const state = await store.read({ tenantId: "a", slug: "tenant-a" });
  await assert.rejects(store.write({ tenantId: "b", slug: "tenant-b" }, state), /不属于当前租户/);
  await store.write({ tenantId: "a", slug: "tenant-a" }, state);
});

test("tenant migration preserves known values and refuses unknown sections", () => {
  const { prepareTenantRowState } = require("../lib/saas-row-migration");
  const { validateForwardState } = require("../lib/forward-row-migration");
  const state = prepareTenantRowState({ orders: [{ id: "one" }] });
  assert.deepEqual(state.orders, [{ id: "one" }]);
  assert.deepEqual(state.workOrders, []);
  assert.throws(() => prepareTenantRowState({ newData: [] }), /未映射字段/);
  assert.doesNotThrow(() => validateForwardState(prepareTenantRowState({ users: [{ id: "admin" }], settings: {} })));
});

test("strict row mode refuses legacy tenant reads and writes", async () => {
  const pool = { execute: async (sql) => {
    if (sql.includes("information_schema.tables")) return [[]];
    throw new Error("legacy data must not be accessed");
  } };
  const store = createTenantStateStore({ driver: "mysql", dataDir: "unused", getPool: () => pool, requireRows: true });
  const tenant = { tenantId: "a", slug: "aa" };
  await assert.rejects(store.read(tenant), /租户尚未完成拆表/);
  await assert.rejects(store.write(tenant, { users: [] }), /租户尚未完成拆表/);
});
