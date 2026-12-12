"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");
const { createDeviceSecret, hashDeviceSecret } = require("../lib/tv-device-credentials");
const { createTvDeviceStore } = require("../lib/tv-device-store");

test("MySQL atomically binds once and scopes revocation to the tenant", { skip: !process.env.TV_DEVICE_TEST_MYSQL_PORT }, async () => {
  const port = Number(process.env.TV_DEVICE_TEST_MYSQL_PORT);
  assert.equal(port, 33317, "This test only permits the isolated test database port");
  const pool = mysql.createPool({ host: "127.0.0.1", port, user: "root", database: "tv_device_test", connectionLimit: 4 });
  try {
    await pool.execute("DELETE FROM saas_tv_devices");
    const store = createTvDeviceStore(pool);
    const secret = createDeviceSecret();
    await store.register("tv_test", hashDeviceSecret(secret), "12345678", new Date(Date.now() + 60000));
    const results = await Promise.all([store.bind("12345678", "tenant-a", "A"), store.bind("12345678", "tenant-b", "B")]);
    assert.equal(results.filter(Boolean).length, 1);
    const device = await store.authenticate("tv_test", secret);
    const otherTenant = device.tenantId === "tenant-a" ? "tenant-b" : "tenant-a";
    assert.equal(await store.revoke("tv_test", otherTenant), false);
    assert.equal(await store.revoke("tv_test", device.tenantId), true);
    assert.equal((await store.authenticate("tv_test", secret)).status, "revoked");
    await store.register("tv_expired", hashDeviceSecret(createDeviceSecret()), "87654321", new Date(Date.now() - 60000));
    assert.equal(await store.bind("87654321", "tenant-a", "late"), false);
  } finally {
    await pool.end();
  }
});
