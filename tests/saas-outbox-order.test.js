"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { hasEarlierUndeliveredEvent } = require("../lib/saas-outbox-order");

test("later events wait for earlier undelivered events for the same order", () => {
  const first = { status: "pending", nextAttemptAt: "2099-01-01T00:00:00.000Z", event: { externalOrderNumber: "A", sequence: 1 } };
  const second = { status: "pending", event: { externalOrderNumber: "A", sequence: 2 } };
  const other = { status: "pending", event: { externalOrderNumber: "B", sequence: 1 } };
  const events = [second, first, other];
  assert.equal(hasEarlierUndeliveredEvent(events, second), true);
  assert.equal(hasEarlierUndeliveredEvent(events, other), false);
  first.status = "delivered";
  assert.equal(hasEarlierUndeliveredEvent(events, second), false);
});
