"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizeReferenceIndex, verifyTenantUploads } = require("../scripts/verify-tenant-restored-uploads.cjs");

test("attachment verification is scoped to the selected tenant", async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "bobo-tenant-files-"));
  const tenant = path.join(temporary, "uploads", "tenants", "tenant-a");
  try {
    fs.mkdirSync(path.join(tenant, "drawings"), { recursive: true });
    fs.writeFileSync(path.join(tenant, "drawings", "a.txt"), "sample");
    const other = path.join(temporary, "uploads", "tenants", "tenant-b");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "private.txt"), "other");
    const snapshot = { drawings: [{ url: "/uploads/tenants/tenant-a/drawings/a.txt?fileToken=example" }] };
    const result = await verifyTenantUploads(snapshot, "tenant-a", tenant);
    assert.equal(result.files, 1);
    assert.equal(result.missing, 0);
    assert.equal(result.references, 1);
    const indexed = normalizeReferenceIndex([{ path: "uploads/tenants/tenant-a/drawings/a.txt" }]);
    assert.equal((await verifyTenantUploads(indexed, "tenant-a", tenant)).missing, 0);
    assert.throws(() => normalizeReferenceIndex([{ path: "" }]), /路径无效/);
    await assert.rejects(verifyTenantUploads({ url: "/uploads/tenants/tenant-b/private.txt" }, "tenant-a", tenant), /不属于该租户/);
    const missing = await verifyTenantUploads({ url: "/uploads/tenants/tenant-a/missing.txt" }, "tenant-a", tenant);
    assert.equal(missing.missing, 1);
  } finally {
    if (path.dirname(temporary) !== os.tmpdir() || !path.basename(temporary).startsWith("bobo-tenant-files-")) throw new Error("临时路径无效");
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
