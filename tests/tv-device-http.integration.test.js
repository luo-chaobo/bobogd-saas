"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mysql = require("mysql2/promise");

test("TV registration, binding, pause, renewal and revocation over HTTP", { skip: !process.env.TV_DEVICE_HTTP_TEST }, async () => {
  const base = "http://127.0.0.1:33111";
  const pool = mysql.createPool({ host: "127.0.0.1", port: 33317, user: "root", database: "tv_device_test" });
  const request = (path, options) => fetch(`${base}${path}`, options);
  try {
    const registration = await request("/api/tv-device/register", { method: "POST" });
    assert.equal(registration.status, 201);
    const { code } = await registration.json();
    const cookie = registration.headers.get("set-cookie").split(";")[0];
    const deviceHeaders = { Cookie: cookie };
    let response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 403);

    response = await request("/api/platform/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "testadmin", password: "test-password" }) });
    assert.equal(response.status, 200);
    const { sessionToken } = await response.json();
    const platformHeaders = { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" };
    const endpoint = "/api/platform/tenants/future-machinery/tv-devices";
    response = await request(endpoint, { method: "POST", headers: platformHeaders, body: JSON.stringify({ code, label: "test TV" }) });
    assert.equal(response.status, 200, await response.text());
    response = await request(endpoint, { method: "POST", headers: platformHeaders, body: JSON.stringify({ code, label: "duplicate" }) });
    assert.equal(response.status, 400);
    response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 200, await response.text());
    response = await request("/api/tv-dashboard?device=1&company=tenant-b", { headers: deviceHeaders });
    assert.equal(response.status, 200);
    assert.notEqual((await response.json()).companyName, "tenant-b");
    response = await request("/api/tv-dashboard?device=1&company=tenant-b");
    assert.equal(response.status, 403);
    response = await request("/api/orders", { headers: deviceHeaders });
    assert.equal(response.status, 401);

    await pool.execute("UPDATE saas_tenants SET status = 'suspended' WHERE tenant_id = 'future-machinery'");
    response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 403);
    await pool.execute("UPDATE saas_tenants SET status = 'active' WHERE tenant_id = 'future-machinery'");
    await pool.execute("UPDATE saas_entitlements SET status = 'suspended' WHERE tenant_id = 'future-machinery'");
    response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 403);
    await pool.execute("UPDATE saas_entitlements SET status = 'active' WHERE tenant_id = 'future-machinery'");
    response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 200, await response.text());

    response = await request(endpoint, { headers: platformHeaders });
    const list = await response.json();
    const device = list.devices.find((item) => item.label === "test TV" && item.status === "bound");
    assert.ok(device);
    response = await request(`${endpoint}/${encodeURIComponent(device.device_id)}`, { method: "DELETE", headers: platformHeaders });
    assert.equal(response.status, 200);
    response = await request("/api/tv-dashboard?device=1", { headers: deviceHeaders });
    assert.equal(response.status, 403);
  } finally {
    await pool.execute("UPDATE saas_tenants SET status = 'active' WHERE tenant_id = 'future-machinery'");
    await pool.execute("UPDATE saas_entitlements SET status = 'active' WHERE tenant_id = 'future-machinery'");
    await pool.end();
  }
});

test("two bound devices cannot select the other tenant", { skip: !process.env.TV_DEVICE_HTTP_TEST }, async () => {
  const base = "http://127.0.0.1:33111";
  const request = (path, options) => fetch(`${base}${path}`, options);
  const login = await request("/api/platform/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "testadmin", password: "test-password" }) });
  const { sessionToken } = await login.json();
  const headers = { Authorization: `Bearer ${sessionToken}`, "Content-Type": "application/json" };
  async function bind(tenantId) {
    const response = await request("/api/tv-device/register", { method: "POST" });
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const { code } = await response.json();
    const bound = await request(`/api/platform/tenants/${tenantId}/tv-devices`, { method: "POST", headers, body: JSON.stringify({ code, label: `isolation-${tenantId}` }) });
    assert.equal(bound.status, 200);
    return cookie;
  }
  const first = await bind("future-machinery");
  const second = await bind("tenant-b");
  const firstResponse = await request("/api/tv-dashboard?device=1&company=tenant-b", { headers: { Cookie: first } });
  const secondResponse = await request("/api/tv-dashboard?device=1&company=future-machinery", { headers: { Cookie: second } });
  assert.equal(firstResponse.status, 200, await firstResponse.clone().text());
  assert.equal(secondResponse.status, 200, await secondResponse.clone().text());
  const firstData = await firstResponse.json();
  const secondData = await secondResponse.json();
  assert.notEqual(firstData.companyName, secondData.companyName);
  assert.equal(secondData.companyName, "B");
});
