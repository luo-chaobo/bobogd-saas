"use strict";

const { createHash } = require("node:crypto");
const { customerPortalSourceState } = require("./upstream-customer-portal");

function createTenantScheduleEvents(limit = 200) {
  const subscribers = new Map();
  const sourceSubscribers = new Map();
  const snapshots = new WeakMap();
  const cleanupByResponse = new WeakMap();
  function subscribe(tenantId, response, expiresAt, source = null) {
    let count = 0;
    for (const group of subscribers.values()) count += group.size;
    if (count >= limit) return false;
    if (!subscribers.has(tenantId)) subscribers.set(tenantId, new Set());
    const group = subscribers.get(tenantId);
    group.add(response);
    let sourceGroups;
    let sourceGroup;
    if (source?.tenantId && source?.customerId) {
      if (!sourceSubscribers.has(source.tenantId)) sourceSubscribers.set(source.tenantId, new Map());
      sourceGroups = sourceSubscribers.get(source.tenantId);
      if (!sourceGroups.has(source.customerId)) sourceGroups.set(source.customerId, new Set());
      sourceGroup = sourceGroups.get(source.customerId);
      sourceGroup.add(response);
    }
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    response.write("retry: 3000\nevent: ready\ndata: {}\n\n");
    const heartbeat = setInterval(() => {
      if (Date.now() >= expiresAt) return response.end();
      try { response.write(": heartbeat\n\n"); } catch { response.end(); }
    }, 15000);
    const cleanup = () => {
      clearInterval(heartbeat);
      group.delete(response);
      if (!group.size && subscribers.get(tenantId) === group) subscribers.delete(tenantId);
      if (sourceGroup) {
        sourceGroup.delete(response);
        if (!sourceGroup.size && sourceGroups.get(source.customerId) === sourceGroup) sourceGroups.delete(source.customerId);
        if (!sourceGroups.size && sourceSubscribers.get(source.tenantId) === sourceGroups) sourceSubscribers.delete(source.tenantId);
      }
      cleanupByResponse.delete(response);
    };
    cleanupByResponse.set(response, cleanup);
    response.on("close", cleanup);
    return true;
  }
  function emit(group) {
    for (const response of group || []) {
      try {
        if (!response.destroyed && !response.write("event: schedule\ndata: {}\n\n")) response.end();
      } catch {
        response.destroy();
      }
    }
  }
  function publish(tenantId) { emit(subscribers.get(tenantId)); }
  function closeTenant(tenantId) {
    for (const response of [...(subscribers.get(tenantId) || [])]) {
      cleanupByResponse.get(response)?.();
      try { response.end(); } catch { response.destroy(); }
    }
  }
  function fingerprint(state, customerId) {
    return createHash("sha256").update(JSON.stringify(customerPortalSourceState(state, customerId))).digest("hex");
  }
  function trackSource(tenantId, state) {
    const groups = sourceSubscribers.get(tenantId);
    if (!groups?.size) return;
    try {
      const hashes = new Map();
      for (const customerId of groups.keys()) hashes.set(customerId, fingerprint(state, customerId));
      snapshots.set(state, { tenantId, hashes });
    } catch {
      console.warn("客户看板更新快照创建失败");
    }
  }
  function publishSourceChanges(tenantId, state) {
    const snapshot = snapshots.get(state);
    if (!snapshot || snapshot.tenantId !== tenantId) return;
    try {
      for (const [customerId, previous] of snapshot.hashes) {
        const current = fingerprint(state, customerId);
        if (current !== previous) emit(sourceSubscribers.get(tenantId)?.get(customerId));
        snapshot.hashes.set(customerId, current);
      }
    } catch {
      console.warn("客户看板更新通知失败");
    }
  }
  return { subscribe, publish, closeTenant, trackSource, publishSourceChanges };
}

module.exports = { createTenantScheduleEvents };
