"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { taskDifferencePaths } = require("../lib/saas-task-snapshot");

test("task shadow comparison ignores object key order and reports paths without values", () => {
  const original = [{ id: "private-a", workOrder: { progress: 20, status: "生产中" } }];
  const reordered = [{ workOrder: { status: "生产中", progress: 20 }, id: "private-a" }];
  assert.deepEqual(taskDifferencePaths(original, reordered), []);
  const changed = [{ id: "private-a", workOrder: { status: "已完成", progress: 20 } }];
  const paths = taskDifferencePaths(original, changed);
  assert.deepEqual(paths, ["tasks[0].workOrder.status"]);
  assert.doesNotMatch(JSON.stringify(paths), /private-a|已完成|生产中/);
});
