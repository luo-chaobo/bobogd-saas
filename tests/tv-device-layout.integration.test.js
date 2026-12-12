"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("device board fits common landscape resolutions", { skip: !process.env.TV_DEVICE_HTTP_TEST }, async () => {
  const { chromium } = require("playwright");
  const base = "http://127.0.0.1:33111";
  const registration = await fetch(`${base}/api/tv-device/register`, { method: "POST" });
  assert.equal(registration.status, 201);
  const { code } = await registration.json();
  const cookie = registration.headers.get("set-cookie").split(";")[0];
  const login = await fetch(`${base}/api/platform/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "testadmin", password: "test-password" }) });
  const { sessionToken } = await login.json();
  const binding = await fetch(`${base}/api/platform/tenants/future-machinery/tv-devices`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
    body: JSON.stringify({ code, label: "layout test" }),
  });
  assert.equal(binding.status, 200);
  const browser = await chromium.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true });
  try {
    for (const [width, height] of [[1280, 720], [1920, 1080], [3840, 2160], [1280, 1024]]) {
      const context = await browser.newContext({ viewport: { width, height } });
      await context.addCookies([{ name: "bobo_tv_device", value: cookie.split("=")[1], domain: "127.0.0.1", path: "/", httpOnly: true, secure: true, sameSite: "Strict" }]);
      const page = await context.newPage();
      await page.goto(`${base}/tv-large.html?device=1`);
      await page.locator(".header").waitFor();
      const bounds = await page.locator("#tv").boundingBox();
      assert.ok(bounds && Math.abs(bounds.width - width) < 2 && Math.abs(bounds.height - height) < 2, `${width}x${height} board bounds`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

test("first launch displays a code and enters the bound board", { skip: !process.env.TV_DEVICE_HTTP_TEST }, async () => {
  const { chromium } = require("playwright");
  const base = "http://127.0.0.1:33111";
  const browser = await chromium.launch({ executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${base}/tv-device.html`);
    await page.waitForFunction(() => /^[0-9]{8}$/.test(document.getElementById("code").textContent));
    const code = await page.locator("#code").textContent();
    const login = await fetch(`${base}/api/platform/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "testadmin", password: "test-password" }) });
    const { sessionToken } = await login.json();
    const bound = await fetch(`${base}/api/platform/tenants/future-machinery/tv-devices`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ code, label: "first-launch test" }),
    });
    assert.equal(bound.status, 200);
    await page.waitForURL("**/tv-large.html?source=all&device=1", { timeout: 10000 });
    await page.locator(".header").waitFor();
  } finally {
    await browser.close();
  }
});
