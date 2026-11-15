"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createPlatformWebhookSender } = require("../lib/platform-webhook-sender");

test("行队列回传使用签名并拒绝重定向", async () => {
  let request;
  const send = createPlatformWebhookSender({
    url: "https://example.test/webhook", secret: "test-secret", now: () => 123,
    nonce: () => "test-nonce", fetchImpl: async (url, options) => { request = { url, options }; return { ok: true }; },
  });
  await send({ eventId: "event-1" });
  assert.equal(request.url, "https://example.test/webhook");
  assert.equal(request.options.redirect, "error");
  const signature = crypto.createHmac("sha256", "test-secret").update(`123.test-nonce.${request.options.body}`).digest("hex");
  assert.equal(request.options.headers["x-integration-signature"], signature);
  assert.throws(() => createPlatformWebhookSender({ url: "http://example.test", secret: "test-secret" }), /HTTPS/);
});
