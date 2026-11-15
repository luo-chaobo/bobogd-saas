"use strict";

const { readRowState, withConsistentRowRead } = require("./row-state-reader");
const { isDeepStrictEqual } = require("node:util");

function ids(column, values) {
  return { where: `${column} IN (SELECT id FROM JSON_TABLE(?, '$[*]' COLUMNS (id VARCHAR(191) PATH '$')) AS selected)`, params: [JSON.stringify([...new Set(values)])] };
}

async function readTenantTaskSnapshot(pool, userId, canOperate) {
  return withConsistentRowRead(pool, async (connection) => {
    const users = await readRowState(connection, { sections: { users: { where: "record_id = ?", params: [userId] } }, trackChanges: false });
    const user = users.users.find((item) => item.id === userId && item.active);
    if (!user) return null;
    const candidates = await readRowState(connection, {
      sections: { routes: { where: "task_completed = 0 AND task_assignee IN ('', LEFT(?, 191))", params: [userId] } },
      trackChanges: false,
    });
    const workIds = candidates.routes.filter((route) => route.status !== "已完成" && canOperate(user, route).ok)
      .map((route) => route.workOrderId).filter(Boolean);
    const workOrderSelection = ids("id", workIds);
    const workOrderState = await readRowState(connection, { sections: { workOrders: workOrderSelection }, trackChanges: false });
    const orderIds = workOrderState.workOrders.map((workOrder) => workOrder.orderId).filter(Boolean);
    const orderSelection = ids("id", orderIds);
    const orderState = await readRowState(connection, { sections: { orders: orderSelection }, trackChanges: false });
    const customerIds = orderState.orders.map((order) => order.customerId).filter(Boolean);
    const workSelection = ids("work_order_id", workIds);
    const drawingWorkSelection = ids("JSON_UNQUOTE(JSON_EXTRACT(payload, '$.workOrderId'))", workIds);
    const drawingOrderSelection = ids("JSON_UNQUOTE(JSON_EXTRACT(payload, '$.orderId'))", orderIds);
    const state = await readRowState(connection, { sections: {
      users: { where: "record_id = ?", params: [userId] },
      workOrders: workOrderSelection,
      orders: orderSelection,
      customers: ids("record_id", customerIds),
      routes: workSelection,
      reports: workSelection,
      exceptions: workSelection,
      drawings: { where: `${drawingWorkSelection.where} OR ${drawingOrderSelection.where}`, params: [...drawingWorkSelection.params, ...drawingOrderSelection.params] },
    }, trackChanges: false });
    return { state, user };
  });
}

function taskDifferencePaths(expected, actual) {
  const differences = [];
  function visit(left, right, location) {
    if (differences.length >= 10 || isDeepStrictEqual(left, right)) return;
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) differences.push(`${location}.length`);
      for (let index = 0; index < Math.min(left.length, right.length); index += 1) visit(left[index], right[index], `${location}[${index}]`);
      return;
    }
    if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        const safeKey = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(key) ? key : "field";
        visit(left[key], right[key], `${location}.${safeKey}`);
      }
      return;
    }
    differences.push(location);
  }
  visit(expected, actual, "tasks");
  return differences;
}

module.exports = { readTenantTaskSnapshot, taskDifferencePaths };
