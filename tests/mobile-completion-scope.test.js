"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { selectCompletions } = require("../lib/mobile-completion-scope");

test("completion scope filters by date and falls back to finished route time", async () => {
  const connection = {
    async query() { return [[{ id: "a", orderId: "oa", dates: '["2026-11-29T02:00:00Z"]' }, { id: "b", orderId: "ob", dates: '[null]' }, { id: "c", orderId: "oc", dates: '["2026-11-01T00:00:00Z"]' }]]; },
    async execute() { return [[{ workOrderId: "b", dates: '["2026-11-29T03:00:00Z",null]' }]]; },
  };
  const result = await selectCompletions(connection, { from: "2026-11-29", to: "2026-11-29" }, (value) => value ? value.slice(0, 10) : "");
  assert.deepEqual(result.map((item) => item.id), ["a", "b"]);
});
