"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { orderBelongsToCustomer, dateRangeForPeriod, customerPortalOrders, customerPortalSourceState, customerPortalTvDashboard, customerPortalWorkOrderIsActive } = require("../lib/upstream-customer-portal");
const { effectiveFeatureModules, normalizeTenantType } = require("../lib/saas-features");

test("upstream tenants receive only portal modules and keep their tenant type", () => {
  assert.equal(normalizeTenantType("upstream_customer"), "upstream_customer");
  assert.deepEqual(effectiveFeatureModules({ tenantType: "upstream_customer", slug: "acme", planModules: ["dashboard", "orders", "dispatch", "settings"] }), ["dashboard", "orders", "settings"]);
  assert.deepEqual(effectiveFeatureModules({ tenantType: "company", slug: "partner", planModules: ["dashboard", "orders", "dispatch"] }), ["dashboard", "orders", "dispatch"]);
});

test("customer portal matches orders only by the configured customer ID", () => {
  assert.equal(orderBelongsToCustomer({ customerId: "customer-a" }, "customer-a"), true);
  assert.equal(orderBelongsToCustomer({ customerId: "customer-b" }, "customer-a"), false);
  assert.equal(orderBelongsToCustomer({ customerName: "Acme" }, "customer-a"), false);
});

test("customer dashboard uses the same effective status as order query", () => {
  assert.equal(customerPortalWorkOrderIsActive({ status: "已完成", order: { status: "生产中" } }), true);
  assert.equal(customerPortalWorkOrderIsActive({ status: "生产中", order: { status: "已完成" } }), false);
  assert.equal(customerPortalWorkOrderIsActive({ status: "已完成" }), false);
  assert.equal(customerPortalWorkOrderIsActive({ order: { status: "已发货" } }), false);
  assert.equal(customerPortalWorkOrderIsActive({ order: { status: "已开票" } }), false);
});

test("customer portal period filters use the requested day window", () => {
  const today = new Date("2026-11-13T04:00:00.000Z");
  assert.deepEqual(dateRangeForPeriod("day", today), { from: "2026-11-13", to: "2026-11-13" });
  assert.deepEqual(dateRangeForPeriod("three-days", today), { from: "2026-11-11", to: "2026-11-13" });
  assert.deepEqual(dateRangeForPeriod("week", today), { from: "2026-11-07", to: "2026-11-13" });
  assert.deepEqual(dateRangeForPeriod("month", today), { from: "2026-10-15", to: "2026-11-13" });
  assert.deepEqual(dateRangeForPeriod("invalid", today), { from: "2026-10-15", to: "2026-11-13" });
});

test("customer portal projection filters before shaping data and preserves order employee names", () => {
  const state = {
    customers: [{ id: "customer-a", name: "Acme" }, { id: "customer-b", name: "Other" }],
    orders: [
      { id: "order-a", customerId: "customer-a", orderNo: "A-1", createdAt: "2026-11-13T01:00:00.000Z" },
      { id: "order-b", customerId: "customer-b", orderNo: "B-1", createdAt: "2026-11-13T01:00:00.000Z" },
    ],
    workOrders: [
      { id: "work-a", orderId: "order-a", workNo: "W-A", status: "生产中", planQty: 10 },
      { id: "work-b", orderId: "order-b", workNo: "W-B", status: "生产中", planQty: 20 },
    ],
    routes: [{ id: "route-a", workOrderId: "work-a", processName: "激光", status: "已完成", reporterName: "张师傅" }],
  };
  const result = customerPortalOrders(state, "customer-a", "month", new Date("2026-11-13T04:00:00.000Z"));
  assert.equal(result.length, 1);
  assert.equal(result[0].orderNo, "A-1");
  assert.equal(result[0].customerName, "Acme");
  assert.equal(result[0].routes[0].reporterName, "张师傅");
  assert.equal(result.some((item) => item.orderNo === "B-1"), false);
});

test("TV source projection includes only linked customer records and strips unrelated customer fields", () => {
  const state = {
    customers: [{ id: "customer-a", name: "Acme", phone: "private" }, { id: "customer-b", name: "Other" }],
    orders: [{ id: "order-a", customerId: "customer-a", note: "internal" }, { id: "order-b", customerId: "customer-b" }],
    workOrders: [{ id: "work-a", orderId: "order-a" }, { id: "work-b", orderId: "order-b" }],
    routes: [{ id: "route-a", workOrderId: "work-a", assignedTo: "worker-secret" }, { id: "route-b", workOrderId: "work-b" }],
    users: [{ id: "worker-secret", name: "Operator" }],
    reports: [{ id: "report-a", routeId: "route-a", reporterId: "worker-secret" }],
  };
  const projected = customerPortalSourceState(state, "customer-a");
  assert.deepEqual(projected.customers, [{ id: "customer-a", name: "Acme" }]);
  assert.equal(projected.orders.length, 1);
  assert.equal(projected.orders[0].note, undefined);
  assert.deepEqual(projected.workOrders.map((item) => item.id), ["work-a"]);
  assert.equal(projected.routes[0].assignedTo, undefined);
  assert.equal(projected.routes[0].reporterName, "Operator");
  assert.deepEqual(projected.users, [{ id: "worker-secret", name: "Operator" }]);
});

test("mini-program login and board expose company-code and customer-order behavior", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..", "miniprogram");
  const login = fs.readFileSync(path.join(root, "pages/login/login.wxml"), "utf8");
  const board = fs.readFileSync(path.join(root, "pages/board/board.js"), "utf8");
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(login, /公司代码/);
  assert.match(board, /\/api\/customer-portal\/dashboard/);
  assert.match(board, /completionPeriod/);
  assert.match(server, /GET \/api\/customer-portal\/orders/);
  assert.match(server, /上游客户账号仅能查询本公司订单/);
  assert.match(server, /上游客户管理员只能创建本公司的只读成员/);
  assert.match(server, /客户管理员只能移除本公司的只读成员/);
  assert.match(server, /req\.method === "GET" && url\.pathname === "\/api\/users"/);
  assert.match(server, /context\?\.tenantType === "upstream_customer"\) \{\s*return send\(res, 200, \{\s*companyName/);
});

test("TV source projection refuses an inactive customer profile", () => {
  assert.equal(customerPortalSourceState({ customers: [{ id: "customer-a", active: false }] }, "customer-a"), null);
  assert.deepEqual(customerPortalOrders({ customers: [{ id: "customer-a", active: false }] }, "customer-a"), []);
});

test("customer TV response hides internal user identifiers", () => {
  const dashboard = customerPortalTvDashboard({
    activeOrders: [{ routes: [{ assignedTo: "user-secret", lastReporterId: "user-secret", latestReport: { reporterId: "user-secret" }, reporterName: "Operator" }] }],
    delayedOrders: [],
    recentReports: [{ reporterId: "user-secret", reporterName: "Operator" }],
  });
  assert.deepEqual(dashboard.activeOrders[0].routes[0], { reporterName: "Operator" });
  assert.deepEqual(dashboard.recentReports[0], { reporterName: "Operator" });
});
