"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const eslint = path.join(path.dirname(require.resolve("eslint/package.json")), "bin", "eslint.js");
const commands = [
  [eslint, "server.js", "lib", "public", "miniprogram", "scripts", "tests", "--no-error-on-unmatched-pattern"],
  [path.join(__dirname, "quality-security.cjs")],
];
let failed = false;
for (const args of commands) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  if (result.error || result.status !== 0) failed = true;
}
if (failed) process.exitCode = 1;
