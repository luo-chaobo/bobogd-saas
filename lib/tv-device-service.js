"use strict";

function createTvDeviceService({ devices, tenants }) {
  async function authorize(deviceId, secret) {
    const device = await devices.authenticate(deviceId, secret);
    if (!device || device.status === "revoked") return { status: "unbound" };
    if (device.status === "pending") return { status: "pending" };
    if (device.status !== "bound" || !device.tenantId) return { status: "unbound" };
    const tenant = await tenants.findTenantById(device.tenantId);
    if (!tenant || tenant.status !== "active") return { status: "tenant_suspended" };
    const entitlement = await tenants.findActiveEntitlement(device.tenantId);
    if (!entitlement) return { status: "license_expired" };
    await devices.touch(deviceId);
    return { status: "active", tenant };
  }

  async function bind(code, tenantId, label) {
    if (typeof label !== "string" || label.length > 120) throw new Error("设备名称不能超过 120 个字符");
    const tenant = await tenants.findTenantById(tenantId);
    if (!tenant || tenant.status !== "active") return false;
    if (!await tenants.findActiveEntitlement(tenantId)) return false;
    return devices.bind(code, tenantId, label.trim());
  }

  return { authorize, bind };
}

module.exports = { createTvDeviceService };
