"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("board loads account and dashboard without downloading full bootstrap", async () => {
  const calls = [];
  let page;
  const api = {
    getUser: () => ({ tenantType: "upstream_customer" }),
    refreshUser: async () => ({ tenantType: "upstream_customer", companyName: "海天光机" }),
    request: async (url) => { calls.push(url); return { workOrders: [], active: 0, finished: 0, overdue: 0, openExceptions: 0 }; },
  };
  const source = fs.readFileSync(path.join(__dirname, "../miniprogram/pages/board/board.js"), "utf8");
  vm.runInNewContext(source, { Page: (value) => { page = value; }, require: (name) => name.endsWith("/api") ? api : {}, wx: {}, console });
  page.setData = (data) => Object.assign(page.data, data);
  await page.refreshAccountAndLoad();
  assert.equal(page.data.customerCompanyTitle, "海天光机公司订单进度");
  assert.deepEqual(calls, ["/api/customer-portal/dashboard?completionPeriod=today"]);
});
