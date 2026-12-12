const crypto = require("node:crypto");

function createDeviceSecret() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashDeviceSecret(secret) {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}

function matchesDeviceSecret(secret, expectedHash) {
  const actualHash = hashDeviceSecret(secret);
  if (!actualHash || typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedHash)) return false;
  return crypto.timingSafeEqual(Buffer.from(actualHash, "hex"), Buffer.from(expectedHash, "hex"));
}

module.exports = { createDeviceSecret, hashDeviceSecret, matchesDeviceSecret };
