"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createTenantScheduleEvents } = require("../lib/tenant-schedule-events");

class Response extends EventEmitter {
  constructor() { super(); this.messages = []; this.destroyed = false; }
  writeHead(status) { this.status = status; }
  write(message) { this.messages.push(message); return true; }
  end() { this.emit("close"); }
}

test("schedule notifications remain within their tenant and closed connections are removed", () => {
  const events = createTenantScheduleEvents(2);
  const first = new Response();
  const second = new Response();
  assert.equal(events.subscribe("a", first, Date.now() + 60000), true);
  assert.equal(events.subscribe("b", second, Date.now() + 60000), true);
  assert.equal(events.subscribe("a", new Response(), Date.now() + 60000), false);
  events.publish("a");
  assert.equal(first.messages.filter((message) => message.includes("event: schedule")).length, 1);
  assert.equal(second.messages.filter((message) => message.includes("event: schedule")).length, 0);
  events.closeTenant("a");
  events.publish("a");
  assert.equal(first.messages.filter((message) => message.includes("event: schedule")).length, 1);
  second.end();
  const replacement = new Response();
  assert.equal(events.subscribe("a", replacement, Date.now() + 60000), true);
  replacement.end();
});

test("source changes notify only the upstream customer whose visible data changed", () => {
  const events = createTenantScheduleEvents();
  const first = new Response();
  const second = new Response();
  events.subscribe("customer-tenant-a", first, Date.now() + 60000, { tenantId: "owner", customerId: "a" });
  events.subscribe("customer-tenant-b", second, Date.now() + 60000, { tenantId: "owner", customerId: "b" });
  const state = {
    customers: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    orders: [{ id: "oa", customerId: "a", productName: "A1" }, { id: "ob", customerId: "b", productName: "B1" }],
    workOrders: [], routes: [], reports: [], users: [], exceptions: [],
  };
  events.trackSource("owner", state);
  state.orders[1].productName = "B2";
  events.publishSourceChanges("owner", state);
  assert.equal(first.messages.filter((message) => message.includes("event: schedule")).length, 0);
  assert.equal(second.messages.filter((message) => message.includes("event: schedule")).length, 1);
  state.orders[0].productName = "A2";
  events.publishSourceChanges("owner", state);
  assert.equal(first.messages.filter((message) => message.includes("event: schedule")).length, 1);
  assert.equal(second.messages.filter((message) => message.includes("event: schedule")).length, 1);
  first.end();
  second.end();
});

test("a delayed close does not remove a newer connection for the same tenant", () => {
  const events = createTenantScheduleEvents();
  const old = new Response();
  old.end = () => {};
  events.subscribe("customer-tenant", old, Date.now() + 60000, { tenantId: "owner", customerId: "a" });
  events.closeTenant("customer-tenant");
  const next = new Response();
  events.subscribe("customer-tenant", next, Date.now() + 60000, { tenantId: "owner", customerId: "a" });
  old.emit("close");
  const state = { customers: [{ id: "a" }], orders: [{ id: "one", customerId: "a" }] };
  events.trackSource("owner", state);
  state.orders[0].productName = "new";
  events.publishSourceChanges("owner", state);
  assert.equal(next.messages.filter((message) => message.includes("event: schedule")).length, 1);
  next.end();
});
