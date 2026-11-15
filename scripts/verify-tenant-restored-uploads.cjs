"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { collectReferences, verifyUploads } = require("./verify-restored-uploads.cjs");

async function verifyTenantUploads(snapshot, tenantId, uploads) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(tenantId || "")) throw new Error("租户 ID 无效");
  const root = path.resolve(uploads);
  if (path.basename(root) !== tenantId || path.basename(path.dirname(root)) !== "tenants") {
    throw new Error("附件目录必须是 uploads/tenants/租户ID 对应的租户目录");
  }
  const references = collectReferences(snapshot);
  const prefix = `tenants/${tenantId}/`;
  const normalized = [];
  for (const reference of references.paths) {
    if (!reference.startsWith(prefix)) throw new Error("数据包含不属于该租户目录的附件引用，需先核对");
    const relative = reference.slice(prefix.length);
    if (!relative) throw new Error("附件引用无效");
    normalized.push(`/uploads/${relative.split("/").map(encodeURIComponent).join("/")}`);
  }
  const result = await verifyUploads(normalized, root);
  return { ...result, references: references.references };
}

async function main() {
  const { values } = parseArgs({ options: {
    "snapshot-json": { type: "string" }, "reference-index": { type: "string" }, "tenant-id": { type: "string" },
    uploads: { type: "string" }, "expect-sha256": { type: "string" },
  } });
  if (Boolean(values["snapshot-json"]) === Boolean(values["reference-index"]) || !values["tenant-id"] || !values.uploads ||
      (values["expect-sha256"] !== undefined && !/^[a-f0-9]{64}$/.test(values["expect-sha256"]))) {
    throw new Error("需要提供租户状态 JSON、租户 ID 和租户附件目录");
  }
  let snapshot = JSON.parse(fs.readFileSync(values["snapshot-json"] || values["reference-index"], "utf8").replace(/^\uFEFF/, ""));
  if (values["reference-index"]) snapshot = normalizeReferenceIndex(snapshot);
  else if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("租户状态 JSON 格式无效");
  const result = await verifyTenantUploads(snapshot, values["tenant-id"], values.uploads);
  console.log(JSON.stringify(result, null, 2));
  if (result.missing || (values["expect-sha256"] && values["expect-sha256"] !== result.uploadsSha256)) process.exitCode = 1;
}

function normalizeReferenceIndex(index) {
  if (!Array.isArray(index)) throw new Error("附件引用索引必须为数组");
  return index.map((entry) => {
    if (typeof entry?.path !== "string" || !entry.path) throw new Error("附件引用索引路径无效");
    const relative = entry.path.replace(/^\/?uploads\//, "");
    return `/uploads/${relative.split("/").map(encodeURIComponent).join("/")}`;
  });
}

if (require.main === module) main().catch((error) => { console.error(error.code || error.message); process.exitCode = 1; });

module.exports = { normalizeReferenceIndex, verifyTenantUploads };
