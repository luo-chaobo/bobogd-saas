"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTvDeviceService } = require("../lib/tv-device-service");

test("a bound device follows its tenant status and entitlement on each request", async () => {
  const tenant = { tenantId: "tenant-a", status: "active" };
  let entitled = true;
  let touched = 0;
  const service = createTvDeviceService({
    devices: {
      authenticate: async () => ({ deviceId: "tv-a", tenantId: "tenant-a", status: "bound" }),
      touch: async () => { touched += 1; },
    },
    tenants: {
      findTenantById: async (tenantId) => tenantId === "tenant-a" ? tenant : null,
      findActiveEntitlement: async () => entitled ? {} : null,
    },
  });
  assert.equal((await service.authorize("tv-a", "secret")).status, "active");
  tenant.status = "suspended";
  assert.equal((await service.authorize("tv-a", "secret")).status, "tenant_suspended");
  tenant.status = "active";
  entitled = false;
  assert.equal((await service.authorize("tv-a", "secret")).status, "license_expired");
  entitled = true;
  assert.equal((await service.authorize("tv-a", "secret")).status, "active");
  assert.equal(touched, 2);
});

test("unbound or revoked devices cannot authorize access", async () => {
  for (const device of [null, { status: "revoked", tenantId: "tenant-a" }]) {
    const service = createTvDeviceService({ devices: { authenticate: async () => device }, tenants: {} });
    assert.equal((await service.authorize("tv", "bad")).status, "unbound");
  }
});

test("binding is rejected when the selected tenant is suspended or unlicensed", async () => {
  let bound = 0;
  let active = false;
  let entitled = false;
  const service = createTvDeviceService({
    devices: { bind: async () => { bound += 1; return true; } },
    tenants: {
      findTenantById: async () => ({ status: active ? "active" : "suspended" }),
      findActiveEntitlement: async () => entitled ? {} : null,
    },
  });
  assert.equal(await service.bind("12345678", "tenant-a", "TV"), false);
  active = true;
  assert.equal(await service.bind("12345678", "tenant-a", "TV"), false);
  entitled = true;
  assert.equal(await service.bind("12345678", "tenant-a", "TV"), true);
  assert.equal(bound, 1);
});
