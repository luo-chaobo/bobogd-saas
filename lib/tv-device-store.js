"use strict";

const crypto = require("node:crypto");
const { matchesDeviceSecret } = require("./tv-device-credentials");

function pairingCodeHash(code) {
  if (typeof code !== "string" || !/^[0-9]{8}$/.test(code)) return null;
  return crypto.createHash("sha256").update(code).digest("hex");
}

function createTvDeviceStore(pool) {
  async function register(deviceId, secretHash, code, expiresAt) {
    await pool.execute("DELETE FROM saas_tv_devices WHERE status = 'pending' AND pairing_expires_at <= NOW()");
    await pool.execute(
      `INSERT INTO saas_tv_devices (device_id, secret_hash, pairing_code_hash, pairing_expires_at, created_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [deviceId, secretHash, pairingCodeHash(code), expiresAt]
    );
  }

  async function bind(code, tenantId, label) {
    const hash = pairingCodeHash(code);
    if (!hash) return false;
    const [result] = await pool.execute(
      `UPDATE saas_tv_devices SET tenant_id = ?, label = ?, status = 'bound', bound_at = NOW(),
       pairing_code_hash = NULL, pairing_expires_at = NULL
       WHERE pairing_code_hash = ? AND status = 'pending' AND pairing_expires_at > NOW()`,
      [tenantId, label, hash]
    );
    return result.affectedRows === 1;
  }

  async function authenticate(deviceId, secret) {
    const [rows] = await pool.execute(
      `SELECT device_id, secret_hash, tenant_id, status FROM saas_tv_devices WHERE device_id = ? LIMIT 1`,
      [deviceId]
    );
    const row = rows[0];
    if (!row || !matchesDeviceSecret(secret, row.secret_hash)) return null;
    return { deviceId: row.device_id, tenantId: row.tenant_id, status: row.status };
  }

  async function list(tenantId) {
    const [rows] = await pool.execute(
      `SELECT device_id, label, status, created_at, bound_at, last_seen_at,
       CASE WHEN last_seen_at >= DATE_SUB(NOW(), INTERVAL 2 MINUTE) THEN 1 ELSE 0 END AS online
       FROM saas_tv_devices WHERE tenant_id = ? ORDER BY created_at DESC`, [tenantId]
    );
    return rows;
  }

  async function revoke(deviceId, tenantId) {
    const [result] = await pool.execute(
      `UPDATE saas_tv_devices SET status = 'revoked' WHERE device_id = ? AND tenant_id = ? AND status = 'bound'`,
      [deviceId, tenantId]
    );
    return result.affectedRows === 1;
  }

  async function touch(deviceId) {
    await pool.execute("UPDATE saas_tv_devices SET last_seen_at = NOW() WHERE device_id = ? AND status = 'bound'", [deviceId]);
  }

  return { register, bind, authenticate, list, revoke, touch };
}

module.exports = { createTvDeviceStore, pairingCodeHash };
