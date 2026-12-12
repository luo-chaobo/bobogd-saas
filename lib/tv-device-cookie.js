"use strict";

const COOKIE_NAME = "bobo_tv_device";

function readDeviceCookie(header) {
  const entries = String(header || "").split(";");
  for (const entry of entries) {
    const item = entry.trim();
    if (!item.startsWith(`${COOKIE_NAME}=`)) continue;
    const value = item.slice(COOKIE_NAME.length + 1);
    const match = /^(tv_[a-f0-9]{32})\.([A-Za-z0-9_-]{43})$/.exec(value);
    if (!match) return null;
    return { deviceId: match[1], secret: match[2] };
  }
  return null;
}

function deviceCookie(deviceId, secret) {
  if (!/^tv_[a-f0-9]{32}$/.test(deviceId) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) {
    throw new Error("Invalid TV device credential");
  }
  return `${COOKIE_NAME}=${deviceId}.${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=189216000`;
}

module.exports = { readDeviceCookie, deviceCookie };
