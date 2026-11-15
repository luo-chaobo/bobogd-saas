"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("mini-program retries the same report with its original submission and uploaded image", async () => {
  const file = path.join(__dirname, "../miniprogram/pages/report/report.js");
  const requests = [];
  let page;
  const api = {
    getUser: () => ({ id: "worker", tenantId: "tenant" }),
    request: async (url, options) => {
      requests.push({ url, data: options.data });
      if (requests.length === 1) throw new Error("连接中断");
      return { ok: true };
    },
  };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), {
    require: () => api, Page: (definition) => { page = definition; },
    wx: { showToast: () => {} }, setTimeout: () => {}, console,
  });
  let uploads = 0;
  page.data = { exceptionSubmitting: false, task: { status: "进行中" }, isQuality: false, routeId: "route", form: { completedQty: 2 }, imagePath: "local-image" };
  page.uploadSelectedImage = async () => { uploads += 1; return ["uploaded-image"]; };
  await page.submit();
  await page.submit();
  await page.submit();
  assert.equal(requests.length, 2);
  assert.equal(requests[0].data.submissionId, requests[1].data.submissionId);
  assert.equal(requests[0].data.images[0], "uploaded-image");
  assert.equal(uploads, 1);
});
