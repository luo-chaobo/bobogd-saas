# SaaS 租户预配权限收窄

本变更保留 ECS 上现有 MySQL 实例、目录库、未来机械业务库和应用账号。新子租户改用 `bobo_child_<24位租户后缀>` 数据库；租户账号只获该库的 SELECT、INSERT、UPDATE、DELETE。预配账号在 `bobo_child_%` 范围内具有建库、初始化和转授权能力，因此开户时平台会自动授权新租户账号并启用租户，不需要管理员逐户执行 SQL。

旧预配记录的 `database_identity_version` 和 `credential_version` 默认为 1，维持原数据库名与密码推导。新记录使用版本 2。不要手工修改未来机械已有库、账号、密码或平台目录记录。

## 先决检查

在应用仍运行、但暂停新租户开户时，以 MySQL 管理员账号查看并保存当前授权：

```sql
SHOW GRANTS FOR 'bobo_saas_provisioner'@'127.0.0.1';
SHOW GRANTS FOR 'bobo_tenant_future_machinery_app'@'127.0.0.1';
SHOW DATABASES LIKE 'bobo_tenant_future_machinery';
```

确认预配账号名称和来源主机与命令一致。若不一致，先按 `SHOW GRANTS` 实际结果调整下方账号部分；不要猜测或修改未来机械账号。

## 收窄预配账号

以下 SQL 撤掉预配账号的全局 `CREATE`/`DROP`，移除旧 `bobo_tenant_%` 数据库授权，再仅允许其在新 `bobo_child_%` 命名空间内建库、初始化、转授权限和删除新租户库。旧租户数据库只额外开放固定 24 位后缀范围的 `DROP`，用于删除旧版租户；该范围不匹配 `bobo_tenant_future_machinery`。保留全局 `CREATE USER`，用于创建及移除租户账号。`GRANT OPTION` 仅限新子租户库，所有 `DROP` 均不带 `GRANT OPTION`。

```sql
REVOKE SELECT, INSERT, UPDATE, DELETE, CREATE, GRANT OPTION ON `bobo\_tenant\_%`.* FROM 'bobo_saas_provisioner'@'127.0.0.1';
REVOKE CREATE, DROP ON *.* FROM 'bobo_saas_provisioner'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE ON `bobo\_child\_%`.* TO 'bobo_saas_provisioner'@'127.0.0.1' WITH GRANT OPTION;
GRANT DROP ON `bobo\_child\_%`.* TO 'bobo_saas_provisioner'@'127.0.0.1';
GRANT DROP ON `bobo\_tenant\_________________________`.* TO 'bobo_saas_provisioner'@'127.0.0.1';
SHOW GRANTS FOR 'bobo_saas_provisioner'@'127.0.0.1';
```

先确认 `SELECT @@partial_revokes` 返回 `0`，否则不要执行迁移。核对结果应只保留全局 `CREATE USER`、新 `bobo_child_%` 上的 `SELECT`、`INSERT`、`UPDATE`、`DELETE`、`CREATE` 和 `GRANT OPTION`，以及新旧两个固定数据库范围内不带 `GRANT OPTION` 的 `DROP`；不得出现全局 `DROP`、全局 `CREATE` 或宽泛旧 `bobo_tenant_%` 授权。具体 `SHOW GRANTS` 会显示已转义的下划线和百分号。

若任一 `REVOKE` 返回错误，停止后续语句，重新执行 `SHOW GRANTS` 并检查实际 grant scope。不要直接编辑 `mysql` 系统表。

## 新租户开户

1. 管理员完成一次上面的预配账号权限调整，并重启/重新加载应用服务以使用新代码和配置。
2. 此后在平台管理工作台正常创建租户。平台自动创建独立库和账号、只向新账号授予该库的 SELECT、INSERT、UPDATE、DELETE 权限，然后初始化数据并启用租户。
3. 若此前已有 `pending_grant` 租户，在工作台点击“重试数据库配置”。平台会自动重新执行精确授权并检查数据库连接；无需手工复制或执行逐户 SQL。
4. 若自动授权失败，租户保持待配置状态。先检查服务日志和预配账号的 `SHOW GRANTS`，确认它拥有 `bobo_child_%` 范围的授权能力；不要扩大到全局权限。

## 租户删除

平台工作台可永久删除普通下游租户或上游客户租户。删除前二次确认；服务端会再次保护平台主租户，并拒绝删除仍有关联外协委派、任务或返还结算记录的租户。确认删除后会暂停租户、关闭数据库连接池，再删除其登记的独立数据库、数据库账号、租户授权/成员/会话和套餐记录；删除审计记录保留。未来机械主租户不能删除。

删除新租户需要 `bobo_child_%` 范围的数据库 `DROP`；旧租户需要固定 24 位后缀范围的数据库 `DROP`。若预配账号权限不符合 `SHOW GRANTS` 预期，删除会在暂停租户前失败；不要恢复全局 `DROP`。已绑定非标准数据库名或没有独立数据库登记的租户会被拒绝删除。

## 失败资源处理

预配账号不再持有全局 `DROP`。如果开户在写入平台目录登记前失败，代码会尝试清理已创建的租户数据库及账号；若清理失败，会在服务日志中记录待核查的数据库名。管理员应先确认该库不在 `saas_tenant_database_provisions` 中且无业务数据，再用 MySQL 管理员账号单独清理；切勿按通配符批量删除。

## 回滚

回滚前先暂停新租户开户并确认代码版本。权限恢复必须基于迁移前保存的 `SHOW GRANTS` 输出逐条恢复，不要把全局 `GRANT OPTION` 或全局 `DROP` 加回。代码回滚后也不能自动把已创建的 `bobo_child_...` 租户转回 `bobo_tenant_...`；先保留数据并逐条核对租户登记及账号。
