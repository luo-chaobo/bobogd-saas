"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectMobileWorkOrder } = require("../lib/mobile-board-projection");

test("mobile board omits internal fields and keeps displayed order and route data", () => {
  const order = projectMobileWorkOrder({ id: "w", workNo: "1", productName: "p", status: "生产中", order: { dueDate: "2026-12-01", quantityUnit: "套", secret: "x" }, customer: { name: "客户", phone: "x" }, routes: [{ id: "r", processName: "焊接", status: "进行中", secret: "x" }], drawings: ["x"] });
  assert.equal(order.order.dueDate, "2026-12-01");
  assert.equal(order.routes[0].processName, "焊接");
  assert.equal(order.customer.phone, undefined);
  assert.equal(order.routes[0].secret, undefined);
  assert.equal(order.drawings, undefined);
});
