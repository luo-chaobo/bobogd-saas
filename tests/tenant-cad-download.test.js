"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("CAD 下载只接受本站租户图纸和旧图纸路径", () => {
  const file = path.join(__dirname, "../miniprogram/pages/file-download/file-download.js");
  const context = { require: () => ({ apiBaseUrl: "https://example.test" }), Page: () => {} };
  vm.runInNewContext(`${fs.readFileSync(file, "utf8")}\nthis.validate = validDrawingUrl;`, context);
  assert.equal(context.validate("https://example.test/uploads/tenants/tenant-a/drawings/a.dxf?fileToken=test"), true);
  assert.equal(context.validate("https://example.test/uploads/drawings/a.dwg"), true);
  assert.equal(context.validate("https://evil.test/uploads/drawings/a.dwg"), false);
  assert.equal(context.validate("https://example.test/uploads/tenants/tenant-a/drawings/../secret.dwg"), false);
});
