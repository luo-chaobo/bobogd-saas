const test = require("node:test");
const assert = require("node:assert/strict");
const { createDeviceSecret, hashDeviceSecret, matchesDeviceSecret } = require("../lib/tv-device-credentials");

test("device secrets are random and verified using their hash", () => {
  const secret = createDeviceSecret();
  const otherSecret = createDeviceSecret();
  const hash = hashDeviceSecret(secret);
  assert.notEqual(secret, otherSecret);
  assert.notEqual(hash, secret);
  assert.equal(matchesDeviceSecret(secret, hash), true);
  assert.equal(matchesDeviceSecret(otherSecret, hash), false);
});

test("malformed credentials are rejected", () => {
  assert.equal(hashDeviceSecret("short"), null);
  assert.equal(matchesDeviceSecret(null, "0".repeat(64)), false);
  assert.equal(matchesDeviceSecret(createDeviceSecret(), "invalid"), false);
});
