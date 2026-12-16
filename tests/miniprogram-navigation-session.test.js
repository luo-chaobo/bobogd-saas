"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { issueUserToken, verifyToken } = require("../lib/saas-auth");
const { FEATURE_MODULES } = require("../lib/saas-features");
const { requiredFeatureForPath } = require("../miniprogram/utils/feature-contract");

test("小程序令牌在 30 天后到期", () => {
  const secret = "test-secret";
  const ttlMs = 30 * 24 * 60 * 60 * 1000;
  const token = issueUserToken({ tenantId: "t", userId: "u", sessionId: "s", secret, ttlMs, now: 1000 });
  assert.ok(verifyToken(token, secret, "tenant-user", 1000 + ttlMs - 1));
  assert.equal(verifyToken(token, secret, "tenant-user", 1000 + ttlMs), null);
});

test("异常历史使用质检套餐授权", () => {
  assert.equal(requiredFeatureForPath(FEATURE_MODULES, "/api/history/exceptions").key, "quality");
});

test("普通岗位看板高亮且隐藏配送委派", () => {
  let component;
  const storage = { work_user: { role: "worker" }, work_company_slug: "future-machinery", work_feature_modules: ["dispatch", "dashboard", "quality", "orders", "outsourcing"] };
  const source = fs.readFileSync(path.join(__dirname, "../miniprogram/custom-tab-bar/index.js"), "utf8");
  vm.runInNewContext(source, { Component: (value) => { component = value; }, wx: { getStorageSync: (key) => storage[key] }, getCurrentPages: () => [{ route: "pages/board/board" }] });
  const instance = { data: component.data, setData(value) { Object.assign(this.data, value); } };
  component.methods.syncUser.call(instance);
  assert.equal(instance.data.selected, 1);
  assert.deepEqual(Array.from(instance.data.visibleItems, (item) => item.text), ["任务", "看板", "异常"]);
});
