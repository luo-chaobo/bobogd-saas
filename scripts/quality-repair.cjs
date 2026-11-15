"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const eslint = path.join(path.dirname(require.resolve("eslint/package.json")), "bin", "eslint.js");
const semgrep = spawnSync(process.platform === "win32" ? "semgrep.exe" : "semgrep", ["--version"], { cwd: root, stdio: "ignore" });
if (semgrep.error || semgrep.status !== 0) {
  console.error("Semgrep 不可用，未执行自动修改。");
  process.exit(2);
}
const checks = [
  [eslint, "server.js", "lib", "public", "miniprogram", "scripts", "tests", "--no-error-on-unmatched-pattern", "--fix"],
  [path.join(__dirname, "quality-security.cjs"), "--fix"],
  [path.join(__dirname, "quality-check.cjs")],
];
let failed = false;
for (const args of checks) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  if (result.error || result.status !== 0) failed = true;
}
if (failed) process.exitCode = 1;
