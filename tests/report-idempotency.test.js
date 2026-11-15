"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const net = require("node:net");

test("repeated ordinary reports are applied once and changed retries are rejected", async () => {
  const root = path.resolve(__dirname, "..");
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "bobo-report-idempotency-"));
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  let child;
  try {
    fs.cpSync(path.join(root, "lib"), path.join(temporary, "lib"), { recursive: true });
    fs.copyFileSync(path.join(root, "server.js"), path.join(temporary, "server.js"));
    fs.mkdirSync(path.join(temporary, "data"));
    fs.mkdirSync(path.join(temporary, "public"));
    fs.writeFileSync(path.join(temporary, "data", "db.json"), JSON.stringify({
      users: [{ id: "worker", name: "员工", role: "laser_worker", active: true }],
      customers: [{ id: "customer", name: "客户", active: true }],
      orders: [{ id: "order", orderNo: "A", customerId: "customer", quantity: 10, dueDate: "2099-01-01", status: "生产中" }],
      workOrders: [{ id: "work", workNo: "W", orderId: "order", planQty: 10, status: "生产中", currentProcess: "激光" }],
      routes: [{ id: "route", workOrderId: "work", processName: "激光", sequence: 1, assignedRole: "laser_worker", status: "进行中", planQty: 10, completedQty: 0 }],
      processes: [{ id: "laser", name: "激光", active: true }], reports: [], exceptions: [], settings: {},
      auditLogs: [{ id: "old", createdAt: "2000-01-01T00:00:00.000Z" }, { id: "recent", createdAt: new Date().toISOString() }],
    }));
    child = spawn(process.execPath, [path.join(temporary, "server.js")], {
      cwd: temporary, env: { ...process.env, PORT: String(port), DB_DRIVER: "json", SAAS_ENABLED: "false", SAAS_AUDIT_RETENTION_DAYS: "30", TV_VIEW_TOKEN_SECRET: "local-schedule-test-secret-123456", NODE_PATH: path.join(root, "node_modules") }, stdio: "ignore",
    });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try { ready = (await fetch(`${base}/api/bootstrap`, { headers: { "x-user-id": "worker" } })).ok; } catch {}
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, "隔离服务未启动");
    const context = await fetch(`${base}/api/report-context?routeId=route`, { headers: { "x-user-id": "worker" } });
    assert.equal(context.status, 200);
    assert.equal((await context.json()).workOrder.workNo, "W");
    const unauthorized = await fetch(`${base}/api/report-context?routeId=route`);
    assert.equal(unauthorized.status, 401);
    const tokenResponse = await fetch(`${base}/api/tv-viewer-token`, { headers: { "x-user-id": "worker" } });
    const { token } = await tokenResponse.json();
    assert.ok(token);
    const stream = await fetch(`${base}/api/schedule-events?viewerToken=${encodeURIComponent(token)}`);
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/);
    const send = (body) => fetch(`${base}/api/report`, { method: "POST", headers: { "content-type": "application/json", "x-user-id": "worker" }, body: JSON.stringify(body) });
    const body = { routeId: "route", completedQty: 2, submissionId: "1234567890abcdef" };
    const first = await send(body);
    const retry = await send(body);
    const changed = await send({ ...body, completedQty: 3 });
    const notice = await Promise.race([reader.read(), new Promise((_, reject) => setTimeout(() => reject(new Error("没有收到看板更新")), 3000))]);
    assert.match(new TextDecoder().decode(notice.value), /event: schedule/);
    await reader.cancel();
    assert.equal(first.status, 200, await first.text());
    assert.equal(retry.status, 200);
    assert.equal(changed.status, 409);
    const db = JSON.parse(fs.readFileSync(path.join(temporary, "data", "db.json"), "utf8"));
    assert.equal(db.reports.length, 1);
    assert.equal(db.routes[0].completedQty, 2);
    assert.equal(db.auditLogs.some((item) => item.id === "old"), false);
    assert.equal(db.auditLogs.some((item) => item.id === "recent"), true);
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith("bobo-report-idempotency-")) throw new Error("临时路径无效");
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
