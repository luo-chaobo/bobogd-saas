const assert = require("node:assert/strict");

const appConfig = require("../miniprogram/utils/config");
const localConfig = require("../../miniprogram-local-test/utils/config");

const previewHost = "https://saas-bobo.wljixie.com";

assert.equal(appConfig.apiBaseUrl, previewHost);
assert.equal(appConfig.tvUrl, `${previewHost}/tv.html`);
assert.equal(localConfig.apiBaseUrl, "http://127.0.0.1:3002");
assert.equal(localConfig.tvUrl, "http://127.0.0.1:3002/tv.html");

console.log("miniprogram-saas-preview-config: ok");
