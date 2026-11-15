"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { auditRetentionMs } = require("../lib/audit-retention");

test("audit retention preserves the existing default and permits the main program's 30-day policy", () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(auditRetentionMs(undefined), 730 * day);
  assert.equal(auditRetentionMs("30"), 30 * day);
  for (const invalid of ["0", "-1", "1.5", "36501", "abc"]) assert.throws(() => auditRetentionMs(invalid), /SAAS_AUDIT_RETENTION_DAYS/);
});
