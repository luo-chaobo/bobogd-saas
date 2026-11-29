"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const net = require("node:net");
const mysql = require("mysql2/promise");
const { readForwardSnapshot, writeForwardSnapshot } = require("../lib/forward-row-migration");
const { prepareTenantRowState } = require("../lib/saas-row-migration");
const { createTenantStateStore } = require("../lib/saas-state-store");
const { readTenantTaskSnapshot } = require("../lib/saas-task-snapshot");
const { hashPassword } = require("../lib/passwords");
const { processOneOutbox } = require("../lib/outbox-worker");
const { selectCompletions } = require("../lib/mobile-completion-scope");

async function verifyScopedSaasApi(admin, port, source, catalog, upstreamA, upstreamB) {
  const user = `rt_${randomBytes(6).toString("hex")}`;
  const password = "local-row-test-password";
  const root = path.resolve(__dirname, "..");
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "bobo-saas-scoped-"));
  let child;
  const streams = [];
  try {
    await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY '${password}'`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${catalog}\`.* TO '${user}'@'%'`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${source}\`.* TO '${user}'@'%'`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${upstreamA}\`.* TO '${user}'@'%'`);
    await admin.query(`GRANT ALL PRIVILEGES ON \`${upstreamB}\`.* TO '${user}'@'%'`);
    fs.cpSync(path.join(root, "lib"), path.join(temporary, "lib"), { recursive: true });
    fs.cpSync(path.join(root, "db"), path.join(temporary, "db"), { recursive: true });
    fs.copyFileSync(path.join(root, "server.js"), path.join(temporary, "server.js"));
    fs.mkdirSync(path.join(temporary, "public"));
    fs.mkdirSync(path.join(temporary, "public", "uploads", "tenants", "future-machinery", "drawings"), { recursive: true });
    fs.writeFileSync(path.join(temporary, "public", "uploads", "tenants", "future-machinery", "drawings", "sample.pdf"), "isolated test file");
    const probe = net.createServer();
    await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
    const appPort = probe.address().port;
    await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
    const env = {
      ...process.env, PORT: String(appPort), DB_DRIVER: "mysql", SAAS_ENABLED: "true",
      NODE_PATH: path.join(root, "node_modules"), MYSQL_DATABASE: "legacy_not_used",
      SAAS_CATALOG_MYSQL_HOST: "127.0.0.1", SAAS_CATALOG_MYSQL_PORT: String(port),
      SAAS_CATALOG_MYSQL_DATABASE: catalog, SAAS_CATALOG_MYSQL_USER: user, SAAS_CATALOG_MYSQL_PASSWORD: password,
      SAAS_TENANT_DATABASES_JSON: JSON.stringify({
        "future-machinery": { host: "127.0.0.1", port, database: source, user, password },
        "up-aa": { host: "127.0.0.1", port, database: upstreamA, user, password },
        "up-bb": { host: "127.0.0.1", port, database: upstreamB, user, password },
      }),
      SAAS_SCOPED_TASK_SHADOW: "1",
      SAAS_REQUIRE_ROW_STORAGE: "1",
      SAAS_SESSION_SECRET: "local-session-secret-at-least-32-characters", SAAS_TENANT_CREDENTIAL_SECRET: "local-tenant-secret-at-least-32-characters",
      SAAS_FUTURE_MACHINERY_ADMIN_NAME: "测试管理员", SAAS_FUTURE_MACHINERY_ADMIN_PHONE: "13800009999", SAAS_FUTURE_MACHINERY_ADMIN_PASSWORD: "local-admin-password",
    };
    child = spawn(process.execPath, [path.join(temporary, "server.js")], { cwd: temporary, env, stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    child.stderr.on("data", (chunk) => { errors += String(chunk); });
    const base = `http://127.0.0.1:${appPort}`;
    let login;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        login = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json", "x-company-slug": "future-machinery" }, body: JSON.stringify({ phone: "13800009999", password: "local-admin-password" }) });
        break;
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(login, `SaaS 样例服务未启动: ${errors}`);
    assert.equal(login.status, 200, await login.clone().text());
    const { sessionToken, user: loggedInUser } = await login.json();
    const headers = { authorization: `Bearer ${sessionToken}` };
    const fileUrl = `${base}/uploads/tenants/future-machinery/drawings/sample.pdf`;
    assert.notEqual((await fetch(fileUrl)).status, 200, "未登录不能读取租户附件");
    assert.equal((await fetch(fileUrl, { headers })).status, 200, "租户用户应能读取已引用附件");
    const bootstrap = await fetch(`${base}/api/bootstrap`, { headers });
    assert.equal(bootstrap.status, 200, await bootstrap.clone().text());
    const bootstrapData = await bootstrap.json();
    const accountResponse = await fetch(`${base}/api/me`, { headers });
    assert.equal(accountResponse.status, 200);
    assert.equal((await accountResponse.json()).user.companyName, "宁波未来机械");
    const dashboardResponse = await fetch(`${base}/api/dashboard`, { headers });
    assert.equal(dashboardResponse.status, 200, await dashboardResponse.clone().text());
    const dashboardData = await dashboardResponse.json();
    assert.equal(dashboardData.active, 1);
    assert.deepEqual(dashboardData.workOrders.map((item) => item.id), ["work-0"]);
    const mobileDashboard = await fetch(`${base}/api/dashboard?scope=mobile`, { headers });
    assert.equal(mobileDashboard.status, 200);
    const mobileData = await mobileDashboard.json();
    assert.equal(mobileData.active, dashboardData.active);
    assert.deepEqual(mobileData.workOrders.map((item) => item.id), ["work-0"]);
    assert.equal(mobileData.workOrders[0].drawings, undefined);
    const completionsResponse = await fetch(`${base}/api/mobile/completions?period=today`, { headers });
    assert.equal(completionsResponse.status, 200, await completionsResponse.clone().text());
    assert.equal((await completionsResponse.json()).count, 0);
    for (const [id, slug, customerId] of [["up-a", "up-aa", "customer-0"], ["up-b", "up-bb", "customer-other"]]) {
      await admin.execute(`INSERT INTO \`${catalog}\`.saas_tenants (tenant_id, slug, name, tenant_type, source_customer_id, status, state_key, created_at, updated_at) VALUES (?, ?, ?, 'upstream_customer', ?, 'active', ?, NOW(), NOW())`, [id, slug, slug, customerId, `tenant:${id}`]);
      await admin.execute(`INSERT INTO \`${catalog}\`.saas_entitlements (entitlement_id, tenant_id, annual_amount_fen, currency, starts_at, ends_at, status, payment_status, created_by, created_at) VALUES (?, ?, 0, 'CNY', '2020-01-01', '2099-12-31', 'active', 'waived', 'test', NOW())`, [`ent-${id}`, id]);
    }
    async function subscribeUpstream(slug, phone) {
      const signed = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json", "x-company-slug": slug }, body: JSON.stringify({ phone, password: "local-customer-password" }) });
      assert.equal(signed.status, 200, await signed.clone().text());
      const session = (await signed.json()).sessionToken;
      for (const portalPath of ["/api/customer-portal/orders", "/api/customer-portal/dashboard", "/api/customer-portal/completions"]) {
        const portalResponse = await fetch(base + portalPath, { headers: { authorization: `Bearer ${session}` } });
        assert.equal(portalResponse.status, 200, await portalResponse.clone().text());
        const portalBody = await portalResponse.json();
        assert.doesNotMatch(JSON.stringify(portalBody), slug === "up-aa" ? /customer-other/ : /order-0|work-0|route-0/);
      }
      assert.notEqual((await fetch(fileUrl, { headers: { authorization: `Bearer ${session}` } })).status, 200, "其他租户不能读取附件");
      const tokenResult = await fetch(`${base}/api/tv-viewer-token`, { headers: { authorization: `Bearer ${session}` } });
      assert.equal(tokenResult.status, 200, await tokenResult.clone().text());
      const token = (await tokenResult.json()).token;
      const customerBoard = await fetch(base + "/api/tv-dashboard?limit=1&viewerToken=" + encodeURIComponent(token));
      assert.equal(customerBoard.status, 200);
      const customerPage = await customerBoard.json();
      assert.equal(customerPage.activeOrderTotal, slug === "up-aa" ? 1 : 0);
      const controller = new AbortController();
      streams.push(controller);
      const response = await fetch(`${base}/api/schedule-events?viewerToken=${encodeURIComponent(token)}`, { signal: controller.signal });
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      assert.match(new TextDecoder().decode((await reader.read()).value), /event: ready/);
      return reader;
    }
    const issued = await fetch(base + "/api/tv-viewer-token", { headers });
    assert.equal(issued.status, 200);
    const boardToken = (await issued.json()).token;
    async function board(source, offset = 0) {
      const query = new URLSearchParams({ viewerToken: boardToken, source, offset, limit: 1 });
      const response = await fetch(base + "/api/tv-dashboard?" + query);
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    }
    const first = await board("all");
    assert.equal(first.activeOrders.length, 1);
    const next = await board("all", first.activeOrderTotal);
    assert.equal(next.generatedAt, first.generatedAt);
    assert.deepEqual(next.activeOrders, []);
    assert.equal((await board("platform")).activeOrderTotal, 0);
    assert.equal((await board("factory")).activeOrderTotal, first.activeOrderTotal);
    assert.equal(first.activeOrders[0].customer.name, undefined);
    const usersTable = "`" + source + "`.raw_users";
    async function updateViewer(field, value) {
      await admin.execute("UPDATE " + usersTable + " SET payload = JSON_SET(payload, ?, CAST(? AS JSON)) WHERE record_id = ?",
        [field, JSON.stringify(value), loggedInUser.id]);
    }
    await updateViewer("$.phone", "13456125046");
    const privileged = await board("all");
    assert.equal(privileged.activeOrders[0].customer.name, "样例客户");
    await updateViewer("$.phone", "13800009999");
    assert.equal((await board("all")).activeOrders[0].customer.name, undefined);
    await updateViewer("$.active", false);
    const denied = await fetch(base + "/api/tv-dashboard?viewerToken=" + encodeURIComponent(boardToken));
    assert.equal(denied.status, 401);
    await updateViewer("$.active", true);
    const viewerA = await subscribeUpstream("up-aa", "13800009991");
    const viewerB = await subscribeUpstream("up-bb", "13800009992");
    const processId = bootstrapData.processes.find((item) => item.name === "激光").id;
    async function createOrder(customerId, orderNo) {
      const response = await fetch(`${base}/api/orders`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ orderNo, customerId, productName: "通知测试", quantity: 1, quantityUnit: "件", dueDate: "2099-01-01", processIds: [processId] }) });
      assert.equal(response.status, 200, await response.clone().text());
    }
    const waitForMessage = (reader) => Promise.race([reader.read(), new Promise((_, reject) => setTimeout(() => reject(new Error("没有收到对应客户的看板通知")), 3000))]);
    const pendingB = viewerB.read();
    await createOrder("customer-0", "notify-customer-a");
    assert.match(new TextDecoder().decode((await waitForMessage(viewerA)).value), /event: schedule/);
    assert.equal(await Promise.race([pendingB.then(() => "unexpected"), new Promise((resolve) => setTimeout(() => resolve("silent"), 300))]), "silent");
    assert.notEqual((await board("all")).generatedAt, first.generatedAt);
    const pendingA = viewerA.read();
    await createOrder("customer-other", "notify-customer-b");
    assert.match(new TextDecoder().decode((await pendingB).value), /event: schedule/);
    assert.equal(await Promise.race([pendingA.then(() => "unexpected"), new Promise((resolve) => setTimeout(() => resolve("silent"), 300))]), "silent");
    for (const controller of streams) controller.abort();
    const taskResponse = await fetch(`${base}/api/my-tasks`, { headers });
    assert.equal(taskResponse.status, 200, await taskResponse.clone().text());
    assert.ok((await taskResponse.json()).tasks.some((task) => task.id === "route-0"));
    for (let attempt = 0; attempt < 10 && !output.includes("租户任务范围读取影子校验一致"); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.match(output, /租户任务范围读取影子校验一致/, errors);
    assert.doesNotMatch(errors, /范围读取影子校验/);
    await admin.query(`UPDATE \`${source}\`.bobo_routes_v2 SET payload = JSON_SET(payload, '$.status', '已完成', '$.planQty', 10, '$.completedQty', 0) WHERE id = 'route-0'`);
    const reopened = await fetch(`${base}/api/report-context?routeId=route-0`, { headers });
    assert.equal(reopened.status, 200, await reopened.clone().text());
    assert.equal((await reopened.json()).route.status, "待开始");
    await admin.query(`UPDATE \`${source}\`.bobo_routes_v2 SET payload = JSON_SET(payload, '$.status', '进行中') WHERE id = 'route-0'`);
    await admin.query(`REVOKE SELECT ON \`${source}\`.* FROM '${user}'@'%'`);
    for (const table of ["bobo_state_write_lock", "raw_users"]) {
      await admin.query(`GRANT SELECT ON \`${source}\`.\`${table}\` TO '${user}'@'%'`);
    }
    const me = await fetch(`${base}/api/me`, { headers });
    assert.equal(me.status, 200, await me.clone().text());
    assert.equal((await me.json()).user.tenantId, "future-machinery");
    for (const table of ["bobo_orders_v2", "bobo_work_orders_v2", "bobo_routes_v2", "bobo_reports_v2", "bobo_exceptions_v2"]) {
      await admin.query(`GRANT SELECT ON \`${source}\`.\`${table}\` TO '${user}'@'%'`);
    }
    const context = await fetch(`${base}/api/report-context?routeId=route-0`, { headers });
    assert.equal(context.status, 200, await context.clone().text());
    assert.equal((await context.json()).workOrder.workNo, "W-0");
    const foreign = await fetch(`${base}/api/report-context?routeId=route-1`, { headers });
    assert.equal(foreign.status, 404);
    await admin.execute(`UPDATE \`${source}\`.raw_users SET payload = JSON_SET(payload, '$.active', false) WHERE record_id = ?`, [loggedInUser.id]);
    const disabled = await fetch(`${base}/api/me`, { headers });
    assert.equal(disabled.status, 401);
  } finally {
    for (const controller of streams) controller.abort();
    if (child && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
    if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith("bobo-saas-scoped-")) throw new Error("临时路径无效");
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function main() {
  if (process.env.BOBO_LOCAL_ROW_TEST !== "1") throw new Error("仅允许手动启用隔离数据库验证");
  const port = Number(process.env.BOBO_LOCAL_ROW_PORT);
  const uuid = process.env.BOBO_LOCAL_ROW_UUID;
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[a-f0-9-]{36}$/i.test(uuid || "")) throw new Error("验证端口或服务器标识无效");
  const options = { host: "127.0.0.1", port, user: "root", password: "", connectionLimit: 3 };
  const admin = mysql.createPool(options);
  const prefix = `bobo_row_trial_${randomBytes(6).toString("hex")}`;
  const databases = [`${prefix}_a`, `${prefix}_b`, `${prefix}_catalog`, `bobo_restore_${randomBytes(6).toString("hex")}`, `${prefix}_saas_catalog`, `${prefix}_up2`, `${prefix}_outbox`];
  const pools = [];
  const created = [];
  try {
    const [[server]] = await admin.query("SELECT @@server_uuid AS uuid");
    if (server.uuid.toLowerCase() !== uuid.toLowerCase()) throw new Error("验证数据库服务器身份不匹配");
    for (const database of databases) {
      await admin.query(`CREATE DATABASE \`${database}\``);
      created.push(database);
    }
    await admin.query(`CREATE TABLE \`${databases[2]}\`.saas_tenants (tenant_id VARCHAR(80) PRIMARY KEY, slug VARCHAR(80))`);
    await admin.query(`CREATE TABLE \`${databases[2]}\`.saas_tenant_database_provisions (tenant_id VARCHAR(80) PRIMARY KEY, database_name VARCHAR(80))`);
    await admin.execute(`INSERT INTO \`${databases[2]}\`.saas_tenants VALUES (?, ?)`, ["b", "bb"]);
    await admin.execute(`INSERT INTO \`${databases[2]}\`.saas_tenant_database_provisions VALUES (?, ?)`, ["b", databases[1]]);
    await admin.execute(`INSERT INTO \`${databases[2]}\`.saas_tenants VALUES (?, ?)`, ["a", "aa"]);
    await admin.execute(`INSERT INTO \`${databases[2]}\`.saas_tenant_database_provisions VALUES (?, ?)`, ["a", databases[0]]);
    await admin.query(`CREATE TABLE \`${databases[3]}\`.app_state (name VARCHAR(80) PRIMARY KEY, value_json JSON NOT NULL, updated_at DATETIME NOT NULL)`);
    for (const [index, database] of databases.slice(0, 2).entries()) {
      const pool = mysql.createPool({ ...options, database });
      pools.push(pool);
      await pool.query("CREATE TABLE app_state (name VARCHAR(80) PRIMARY KEY, value_json JSON NOT NULL, updated_at DATETIME NOT NULL)");
      const state = {
        users: [{ id: `user-${index}`, name: "操作员", role: "laser_worker", active: true }, ...(index === 0 ? [{ id: "other-worker", name: "其他员工", role: "laser_worker", active: true }] : [{ id: "viewer-a", name: "客户 A", role: "owner", phone: "13800009991", active: true, password: hashPassword("local-customer-password") }])],
        customers: [{ id: `customer-${index}`, name: "样例客户" }, ...(index === 0 ? [{ id: "customer-other", name: "其他客户" }] : [])],
        orders: [{ id: `order-${index}`, customerId: `customer-${index}` }],
        workOrders: [{ id: `work-${index}`, orderId: `order-${index}`, workNo: `W-${index}`, status: "生产中", creationStatus: "confirmed", planQty: 10 }],
        routes: [{ id: `route-${index}`, workOrderId: `work-${index}`, processName: "激光", status: "进行中", planQty: 10, completedQty: 0 },
          ...(index === 0 ? [{ id: "route-assigned", workOrderId: "work-0", processName: "激光", assignedTo: "other-worker", status: "进行中", planQty: 10, completedQty: 0 }] : [])],
        drawings: [{ id: `drawing-${index}`, workOrderId: `work-${index}`, ...(index === 0 ? { url: "/uploads/tenants/future-machinery/drawings/sample.pdf" } : {}) }],
        reports: [{ id: `report-${index}`, workOrderId: `work-${index}`, routeId: `route-${index}`, createdAt: "2026-11-14T12:00:00.000Z" }],
        exceptions: [{ id: `exception-${index}`, workOrderId: `work-${index}`, routeId: `route-${index}`, status: "已解决" }],
        settings: {},
      };
      await pool.execute("INSERT INTO app_state VALUES ('main', CAST(? AS JSON), NOW())", [JSON.stringify(state)]);
      if (index === 0) {
        const snapshot = await readForwardSnapshot(pool, prepareTenantRowState);
        await writeForwardSnapshot(pool, snapshot, 0, { allowLegacy: true });
      } else {
        const args = [path.join(__dirname, "../scripts/migrate-tenant-to-rows.cjs"), "--database", database,
          "--catalog-database", databases[2], "--tenant-id", "b", "--server-uuid", uuid];
        const env = { ...process.env, MYSQL_HOST: "127.0.0.1", MYSQL_PORT: String(port), MYSQL_USER: "root", MYSQL_PASSWORD: "" };
        const preview = spawnSync(process.execPath, args, { env, encoding: "utf8" });
        assert.equal(preview.status, 0, preview.stderr);
        const fingerprint = JSON.parse(preview.stdout).sha256;
        const applied = spawnSync(process.execPath, [...args, "--apply-sha256", fingerprint], { env, encoding: "utf8" });
        assert.equal(applied.status, 0, applied.stderr);
        assert.equal(JSON.parse(applied.stdout).applied, true);
      }
    }
    const upstreamPool = mysql.createPool({ ...options, database: databases[5] });
    pools.push(upstreamPool);
    const upstreamState = prepareTenantRowState({ users: [{ id: "viewer-b", name: "客户 B", role: "owner", phone: "13800009992", active: true, password: hashPassword("local-customer-password") }], settings: {} });
    await writeForwardSnapshot(upstreamPool, { state: upstreamState, legacyAudit: [] }, 0);
    const outboxPool = mysql.createPool({ ...options, database: databases[6] });
    pools.push(outboxPool);
    const events = [["event-a1", "A", 1], ["event-a2", "A", 2], ["event-b1", "B", 1]].map(([eventId, externalOrderNumber, sequence]) => ({ status: "pending", attempts: 0, event: { eventId, externalOrderNumber, sequence } }));
    await writeForwardSnapshot(outboxPool, { state: prepareTenantRowState({ settings: {}, platformWebhookEvents: events }), legacyAudit: [] }, 0);
    let clock = Date.parse("2026-11-15T00:00:00.000Z");
    let failed = false;
    const sent = [];
    const send = async (event) => {
      if (event.eventId === "event-a1" && !failed) { failed = true; throw new Error("模拟失败"); }
      sent.push(event.eventId);
    };
    const runOutbox = () => processOneOutbox(outboxPool, send, () => clock);
    assert.equal((await runOutbox()).delivered, false);
    assert.equal((await runOutbox()).delivered, true);
    assert.equal((await runOutbox()).claimed, false);
    clock += 5000;
    assert.equal((await runOutbox()).delivered, true);
    assert.equal((await runOutbox()).delivered, true);
    assert.deepEqual(sent, ["event-b1", "event-a1", "event-a2"]);
    const [[outboxStatus]] = await outboxPool.query("SELECT COUNT(*) AS count FROM bobo_outbox_v2 WHERE status = 'delivered'");
    assert.equal(Number(outboxStatus.count), 3);
    const tenants = [{ tenantId: "a", slug: "aa" }, { tenantId: "b", slug: "bb" }];
    const store = createTenantStateStore({ driver: "mysql", dataDir: "unused", getPool: (tenant) => pools[tenant.tenantId === "a" ? 0 : 1] });
    assert.equal(await store.isRowStorage(tenants[0]), true);
    const a = await store.read(tenants[0]);
    const b = await store.read(tenants[1]);
    const scopeConnection = await pools[0].getConnection();
    try {
      await scopeConnection.beginTransaction();
      await scopeConnection.execute("INSERT INTO bobo_work_orders_v2 (id, order_id, source_position, payload) VALUES (?, ?, ?, CAST(? AS JSON))", ["scope-completed", "order-0", 999900, JSON.stringify({ id: "scope-completed", status: "已完成", orderId: "order-0" })]);
      await scopeConnection.execute("INSERT INTO bobo_routes_v2 (id, work_order_id, source_position, payload) VALUES (?, ?, ?, CAST(? AS JSON))", ["scope-route", "scope-completed", 999900, JSON.stringify({ id: "scope-route", workOrderId: "scope-completed", status: "已完成", completedAt: "2026-11-29T03:00:00Z" })]);
      const selected = await selectCompletions(scopeConnection, { from: "2026-11-29", to: "2026-11-29" }, (value) => value ? String(value).slice(0, 10) : "");
      assert.deepEqual(selected.map((item) => item.id), ["scope-completed"]);
    } finally {
      await scopeConnection.rollback();
      scopeConnection.release();
    }
    for (const [tenant, full] of [[tenants[0], a], [tenants[1], b]]) {
      const mobile = await store.readMobileBoardState(tenant);
      for (const section of ["orders", "workOrders", "routes", "reports", "exceptions", "customers", "drawings", "processes", "users"]) {
        assert.deepEqual(mobile[section], full[section], `mobile board mismatch: ${section}`);
      }
      assert.deepEqual(mobile.auditLogs, []);
    }
    assert.deepEqual(a.orders.map((item) => item.id), ["order-0"]);
    assert.deepEqual(b.orders.map((item) => item.id), ["order-1"]);
    const portalA = await store.readCustomerPortalState(tenants[0], "customer-0");
    const portalB = await store.readCustomerPortalState(tenants[0], "customer-other");
    assert.deepEqual(portalA.customers.map((item) => item.id), ["customer-0"]);
    assert.deepEqual(portalA.orders.map((item) => item.id), ["order-0"]);
    assert.deepEqual(portalA.workOrders.map((item) => item.id), ["work-0"]);
    assert.deepEqual(portalA.routes.map((item) => item.id), ["route-0", "route-assigned"]);
    assert.deepEqual(portalA.reports.map((item) => item.id), ["report-0"]);
    assert.deepEqual(portalA.exceptions.map((item) => item.id), ["exception-0"]);
    assert.deepEqual(portalA.auditLogs, []);
    assert.deepEqual(portalB.customers.map((item) => item.id), ["customer-other"]);
    assert.deepEqual(portalB.orders, []);
    const scoped = await store.readReportContext(tenants[0], "route-0", "user-0");
    assert.deepEqual(scoped.routes.map((item) => item.id), ["route-0", "route-assigned"]);
    assert.deepEqual(scoped.workOrders.map((item) => item.id), ["work-0"]);
    assert.equal((await store.readReportContext(tenants[0], "route-1", "user-0")).routes.length, 0);
    const taskSnapshot = await readTenantTaskSnapshot(pools[0], "user-0", (user, route) => ({ ok: !route.assignedTo || route.assignedTo === user.id }));
    assert.deepEqual(taskSnapshot.state.workOrders.map((item) => item.id), ["work-0"]);
    assert.deepEqual(taskSnapshot.state.customers.map((item) => item.id), ["customer-0"]);
    assert.equal(taskSnapshot.state.drawings.length, 1);
    assert.equal(taskSnapshot.state.reports.length, 1);
    assert.equal(taskSnapshot.state.exceptions.length, 1);
    await assert.rejects(store.write(tenants[1], a), /不属于当前租户/);
    a.orders.push({ id: "order-new" });
    a.auditLogs.push({ id: "audit-new", createdAt: "2026-11-14T12:00:00.000Z", action: "report" });
    await store.write(tenants[0], a);
    a.orders[0].name = "updated";
    await store.write(tenants[0], a);
    assert.deepEqual((await store.read(tenants[0])).orders, [{ id: "order-0", customerId: "customer-0", name: "updated" }, { id: "order-new" }]);
    assert.deepEqual((await store.read(tenants[1])).orders, [{ id: "order-1", customerId: "customer-1" }]);
    const args = [path.join(__dirname, "../scripts/restore-tenant-from-rows.cjs"), "--source", databases[0], "--target", databases[3],
      "--catalog-database", databases[2], "--tenant-id", "a", "--server-uuid", uuid];
    const env = { ...process.env, MYSQL_HOST: "127.0.0.1", MYSQL_PORT: String(port), MYSQL_USER: "root", MYSQL_PASSWORD: "",
      SAAS_TENANT_DATABASES_JSON: JSON.stringify({ aa: { host: "127.0.0.1", port, user: "root", password: "test-only", database: databases[0] } }) };
    const preview = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    assert.equal(preview.status, 0, preview.stderr);
    const restored = spawnSync(process.execPath, [...args, "--apply-sha256", JSON.parse(preview.stdout).sha256], { env, encoding: "utf8" });
    assert.equal(restored.status, 0, restored.stderr);
    const repeated = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    assert.notEqual(repeated.status, 0);
    assert.match(repeated.stderr, /目标不是空数据库/);
    const [[restoreState]] = await admin.query(`SELECT CAST(value_json AS CHAR CHARACTER SET utf8mb4) AS payload FROM \`${databases[3]}\`.app_state WHERE name = 'main'`);
    assert.deepEqual(JSON.parse(restoreState.payload).orders, [{ id: "order-0", customerId: "customer-0", name: "updated" }, { id: "order-new" }]);
    assert.equal(JSON.parse(restoreState.payload).auditLogs[0].id, "audit-new");
    const [[legacy]] = await pools[0].query("SELECT JSON_LENGTH(value_json, '$.orders') AS count FROM app_state WHERE name = 'main'");
    assert.equal(Number(legacy.count), 1);
    await verifyScopedSaasApi(admin, port, databases[0], databases[4], databases[1], databases[5]);
    console.log("MySQL 租户迁移、重复写入、隔离、空库恢复和 SaaS 范围接口验证通过");
  } finally {
    await Promise.all(pools.map((pool) => pool.end()));
    for (const database of created) await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
    await admin.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
