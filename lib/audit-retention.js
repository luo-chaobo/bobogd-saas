"use strict";

function auditRetentionMs(value) {
  const text = String(value ?? "").trim();
  if (!text) return 730 * 24 * 60 * 60 * 1000;
  if (!/^\d+$/.test(text)) throw new Error("SAAS_AUDIT_RETENTION_DAYS 必须是正整数");
  const days = Number(text);
  if (!Number.isSafeInteger(days) || days < 1 || days > 36500) throw new Error("SAAS_AUDIT_RETENTION_DAYS 必须在 1 至 36500 天之间");
  return days * 24 * 60 * 60 * 1000;
}

module.exports = { auditRetentionMs };
