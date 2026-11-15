"use strict";

const { spawnSync } = require("node:child_process");
const command = process.platform === "win32" ? "semgrep.exe" : "semgrep";
const args = ["scan", "--config", "p/security-audit", "--metrics=off", "--error", "--no-git-ignore", "--exclude", "node_modules", "--exclude", "public/vendor", "--exclude", "public/uploads", "--exclude", "data", "--exclude", "tv-apk", "server.js", "lib", "public", "miniprogram", "scripts", "tests"];
if (process.argv.includes("--fix")) args.push("--autofix");
const result = spawnSync(command, args, { cwd: require("node:path").resolve(__dirname, ".."), stdio: "inherit" });
if (result.error) {
  console.error("Semgrep 不可用：请在 Linux、WSL 或 GitHub Actions 中安装并运行；安全扫描未通过。");
  process.exitCode = 2;
} else {
  process.exitCode = result.status === null ? 2 : result.status;
}
