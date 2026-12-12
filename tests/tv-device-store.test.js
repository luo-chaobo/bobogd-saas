"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeviceSecret, hashDeviceSecret } = require("../lib/tv-device-credentials");
const { createTvDeviceStore, pairingCodeHash } = require("../lib/tv-device-store");

test("pairing codes require eight digits and are stored as hashes", () => {
  assert.equal(pairingCodeHash("1234567"), null);
  assert.equal(pairingCodeHash("abcdefgh"), null);
  assert.match(pairingCodeHash("12345678"), /^[a-f0-9]{64}$/);
});

test("device authentication requires the matching secret", async () => {
  const secret = createDeviceSecret();
  const pool = { execute: async () => [[{
    device_id: "device-1", secret_hash: hashDeviceSecret(secret), tenant_id: "tenant-1", status: "bound",
  }]] };
  const store = createTvDeviceStore(pool);
  assert.deepEqual(await store.authenticate("device-1", secret), {
    deviceId: "device-1", tenantId: "tenant-1", status: "bound",
  });
  assert.equal(await store.authenticate("device-1", createDeviceSecret()), null);
});

test("binding consumes only a pending unexpired code", async () => {
  const calls = [];
  const store = createTvDeviceStore({ execute: async (sql, values) => {
    calls.push({ sql, values });
    return [{ affectedRows: 1 }];
  } });
  assert.equal(await store.bind("bad", "tenant-1", "TV"), false);
  assert.equal(await store.bind("12345678", "tenant-1", "TV"), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /status = 'pending' AND pairing_expires_at > NOW\(\)/);
  assert.equal(calls[0].values[2], pairingCodeHash("12345678"));
});

test("revocation is scoped to both tenant and device", async () => {
  let call;
  const store = createTvDeviceStore({ execute: async (sql, values) => {
    call = { sql, values };
    return [{ affectedRows: 0 }];
  } });
  assert.equal(await store.revoke("device-1", "tenant-2"), false);
  assert.match(call.sql, /device_id = \? AND tenant_id = \?/);
  assert.deepEqual(call.values, ["device-1", "tenant-2"]);
});
