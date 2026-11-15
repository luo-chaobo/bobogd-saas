"use strict";

const { SECTIONS } = require("./state-sql-rehearsal");

function prepareTenantRowState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("租户数据格式无效");
  const sections = new Set(SECTIONS.map(([name]) => name));
  const unknown = Object.keys(state).filter((name) => !sections.has(name));
  if (unknown.length) throw new Error(`租户数据存在未映射字段: ${unknown.join(", ")}`);
  const result = { ...state };
  for (const [name, , kind] of SECTIONS) {
    if (!Object.hasOwn(result, name)) result[name] = kind === "array" ? [] : {};
  }
  return result;
}

module.exports = { prepareTenantRowState };
