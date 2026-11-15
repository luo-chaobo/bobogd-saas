# SaaS 租户行存储

新建租户初始化时创建行存储表，并保留初始化时的 `app_state`。已有租户继续使用 `app_state`，直到针对该租户完成迁移。应用通过 `bobo_state_write_lock` 中的记录识别已启用的行存储；迁移未完成时不会切换读取。

完成所有租户迁移和验收后，可配置 `SAAS_REQUIRE_ROW_STORAGE=1` 并重启服务。该选项拒绝尚未完成拆表的租户使用旧存储；默认关闭以免现有租户中断。它不执行迁移，启用前须逐个核对租户数据库和备份。

迁移脚本在原租户数据库建立行存储表，不删除或覆盖 `app_state`。执行前必须准备该租户数据库的可恢复备份，并停止不使用 SaaS 租户锁的写入程序。脚本校验平台目录中的租户和数据库对应关系、MySQL 服务器 UUID、源数据结构、记录关系及迁移前后数据；未知字段或不符合约束的记录会阻止迁移。主租户通过环境变量映射数据库时，脚本使用相同的 `SAAS_TENANT_DATABASES_JSON` 验证映射。

使用具备平台目录查询权限及租户库建表、读写权限的维护账号，设置 `MYSQL_HOST`、`MYSQL_PORT`、`MYSQL_USER`、`MYSQL_PASSWORD`，先预览：

```powershell
node scripts/migrate-tenant-to-rows.cjs --database 租户数据库名 --catalog-database 平台目录数据库名 --tenant-id 租户ID --server-uuid MySQL服务器UUID
```

核对输出的各项记录数后，使用预览输出的 `sha256` 再次执行，并追加 `--apply-sha256 指纹`。脚本重新读取源数据，数据发生变化时拒绝执行。每次只迁移一个租户。迁移中断时，原 `app_state` 仍保留；如果已创建部分表，脚本会拒绝重试，需要检查这些表后再处理。

报工上下文已支持按当前用户和工单范围读取，`/api/me` 支持只读取当前用户；租户首次完整数据规范化前，以及工序需要恢复状态时，仍回退完整读取。其他业务接口的范围读取和写入优化尚未全部移植。运行中的历史数据尚需使用真实 MySQL 副本验证迁移、业务读写和恢复后再安排切换。

员工任务可通过服务端环境变量 `SAAS_SCOPED_TASK_SHADOW=1` 开启范围读取影子核对：正式接口仍返回原结果，服务端日志记录核对是否一致。默认不启用；关闭变量即可停止额外查询。

平台回传可通过 `SAAS_ROW_OUTBOX_ENABLED=1` 启用行表队列，仅对已经迁移到行存储的租户生效；未启用时沿用原有回传方式。行表队列按订单顺序发送，失败后重试，并使用租约避免并发领取。启用该选项的回传地址必须为不含账号密码的 HTTPS 地址。隔离 MySQL 已验证事件顺序和重试；真实平台的回调联调尚未验证。

操作日志默认保留 730 天。需要采用主程序 30 天策略时，可设置服务端环境变量 `SAAS_AUDIT_RETENTION_DAYS=30`；服务重启后，下一次新增操作日志会清理超过该天数的日志。设置前应按业务需要备份历史日志。

## 恢复当前行数据

迁移后原 `app_state` 不再更新。需要恢复时，应先准备一个名称以 `bobo_restore_` 开头、未登记给任何租户且仅含空 `app_state` 表的独立目标数据库，配置与 SaaS 一致的 `SAAS_TENANT_DATABASES_JSON`，并保持上述 MySQL 连接环境变量。脚本不会切换平台目录中的租户数据库配置。

```powershell
node scripts/restore-tenant-from-rows.cjs --source 行存储租户库 --target 未登记的空目标库 --catalog-database 平台目录数据库名 --tenant-id 租户ID --server-uuid MySQL服务器UUID
```

预览核对记录数后，可再次执行并追加 `--apply-sha256 指纹`。脚本持有源租户写锁，从当前行表重建完整状态（包括当前操作日志），写入空目标库后逐项核对。附件文件需要从该租户的文件备份另行恢复；恢复数据库不会自动复制上传文件。

恢复附件后，将恢复库 `app_state.main` 导出为 JSON 文件，用以下命令核对当前租户引用的文件：

```powershell
node scripts/verify-tenant-restored-uploads.cjs --snapshot-json 租户状态.json --tenant-id 租户ID --uploads 备份目录/uploads/tenants/租户ID
```

也可使用 `--reference-index 附件引用索引.json` 代替 `--snapshot-json`，索引格式为包含 `path` 的对象数组。命令只扫描指定租户目录，报告缺失文件、未引用文件及文件内容指纹；如果状态中有其他租户目录的附件引用，会拒绝通过。可使用 `--expect-sha256 指纹` 对照以前的文件备份。
