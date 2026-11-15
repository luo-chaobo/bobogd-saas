# 代码质量和安全检查

每次完成改动后，Codex 读取仓库 `AGENTS.md`，执行 `pnpm quality:check`，核查报告并修复可确认的问题，然后重新扫描并运行针对性测试。`pnpm quality:repair` 会修改工作树，依次运行 ESLint `--fix`、Semgrep `--autofix` 和重新检查；执行前必须保护已有用户改动。自动修复不保证业务行为正确，不能代替租户隔离、权限、数据库和设备测试。

检查范围包括 `server.js`、`lib`、`public`、`miniprogram`、`scripts`、`tests`，包含其中未跟踪的源文件。排除第三方依赖、`public/vendor`、上传文件、数据、构建产物和 APK；HTML 内嵌脚本、小程序 WXML/WXSS 和独立 `../miniprogram-local-test` 不由 ESLint 单独扫描，小程序改动需要人工核对两个目录一致性。Semgrep 和 ESLint 各自支持的语言和忽略规则也会影响覆盖范围。

ESLint 安全规则的警告需要逐项调查；现有代码存在历史告警，警告不会自动使 ESLint 退出失败。不能将无错误退出等同于没有风险。GitHub Actions 对每次 push、pull request 和手动触发执行扫描，不自动提交修复、不部署。分支保护需在 GitHub 中另行设置。

Semgrep CLI 需要 Linux、macOS、WSL 或 Docker。GitHub Actions 安装固定版本；本机未安装 Semgrep 时 `quality:security` 会返回非零状态，并明确提示安全扫描未运行。规则集 `p/security-audit` 需要访问 Semgrep Registry；`--metrics=off` 关闭指标，不等于完全离线。若私有代码不能发送到第三方，先核查扫描工具与规则服务的数据处理方式并使用经过审查的本地规则。不要把密钥、租户业务数据、上传附件或生产数据库交给扫描工作流。

GitHub CodeQL/Autofix 尚未配置；私有仓库启用需要核对 GitHub Code Security 授权。CodeQL 与 GitHub Actions 的扫描结果不能替代人工审查和隔离环境测试。
