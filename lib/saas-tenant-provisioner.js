"use strict";

const crypto = require("crypto");
const { validateForwardState, writeForwardSnapshot } = require("./forward-row-migration");
const { prepareTenantRowState } = require("./saas-row-migration");

function quoteDatabase(name) {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) throw new Error("租户数据库名称无效");
  return `\`${name}\``;
}

function deriveTenantDatabaseIdentity(tenantId, version = 2) {
  const match = String(tenantId || "").match(/^ten_([a-f0-9]{24})$/);
  if (!match) throw new Error("新租户编号无效，无法分配数据库");
  const suffix = match[1];
  if (![1, 2].includes(Number(version))) throw new Error("租户数据库标识版本无效");
  return {
    database: `${Number(version) === 1 ? "bobo_tenant" : "bobo_child"}_${suffix}`,
    user: `bobo_t_${suffix.slice(0, 20)}`,
  };
}

function deriveTenantDatabasePassword(tenantId, secret, version = 2) {
  const key = String(secret || "");
  if (Buffer.byteLength(key, "utf8") < 32) throw new Error("SAAS_TENANT_CREDENTIAL_SECRET 至少需要 32 字节");
  const digest = crypto.createHmac("sha256", key).update(`tenant-mysql:${tenantId}`).digest("hex");
  if (Number(version) === 1) return digest;
  if (Number(version) !== 2) throw new Error("租户数据库密码版本无效");
  const symbols = "!@#$%^&*()-_=+[]{}:";
  const digit = String(parseInt(digest[1], 16) % 10);
  const symbol = symbols[parseInt(digest[2], 16) % symbols.length];
  return `A${digest.slice(3, 18)}${digit}${symbol}${digest.slice(18)}`;
}

function createTenantDatabaseConfig({ tenant, host, port, accountHost, secret, identityVersion = 2, credentialVersion = 2 }) {
  const identity = deriveTenantDatabaseIdentity(tenant.tenantId, identityVersion);
  const password = deriveTenantDatabasePassword(tenant.tenantId, secret, credentialVersion);
  const normalizedPort = Number(port || 3306);
  if (!host || !accountHost || !Number.isInteger(normalizedPort) || normalizedPort < 1 || normalizedPort > 65535) {
    throw new Error("租户数据库连接配置无效");
  }
  if (!/^[A-Za-z0-9._%-]+$/.test(accountHost)) throw new Error("租户数据库账号来源地址格式无效");
  if (Number(identityVersion) === 2 && accountHost !== "127.0.0.1") {
    throw new Error("新租户数据库账号只能允许本机连接");
  }
  return {
    slug: tenant.slug,
    tenantId: tenant.tenantId,
    host,
    port: normalizedPort,
    accountHost,
    database: identity.database,
    user: identity.user,
    password,
    identityVersion: Number(identityVersion),
    credentialVersion: Number(credentialVersion),
  };
}

function createTenantDatabaseProvisioner({ mysql, host, port, user, password, accountHost, credentialSecret }) {
  if (!mysql || typeof mysql.createConnection !== "function") throw new Error("租户数据库预配需要 MySQL 驱动");
  if (!host || !user || !password) throw new Error("尚未配置租户数据库预配账号");
  const options = { host, port: Number(port || 3306), user, password, charset: "utf8mb4" };

  function tenantGrantSql(config) {
    if (!/^bobo_child_[a-f0-9]{24}$/.test(String(config.database || ""))
        || !/^bobo_t_[a-f0-9]{20}$/.test(String(config.user || ""))
        || config.accountHost !== "127.0.0.1") {
      throw new Error("租户数据库授权目标无效");
    }
    return `GRANT SELECT, INSERT, UPDATE, DELETE ON ${quoteDatabase(config.database).replaceAll("_", "\\_")}.* TO '${config.user}'@'${config.accountHost}'`;
  }

  async function provision(tenant) {
    const config = createTenantDatabaseConfig({
      tenant,
      host,
      port,
      accountHost,
      secret: credentialSecret,
      identityVersion: 2,
      credentialVersion: 2,
    });
    const database = quoteDatabase(config.database);
    const account = `'${config.user}'@'${config.accountHost}'`;
    const connection = await mysql.createConnection(options);
    let userCreated = false;
    let databaseCreated = false;
    try {
      await connection.execute(`CREATE DATABASE ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
      databaseCreated = true;
      await connection.execute(
        `CREATE TABLE ${database}.app_state (name VARCHAR(80) PRIMARY KEY, value_json JSON NOT NULL, updated_at DATETIME NOT NULL)`
      );
      await connection.execute(`CREATE USER ${account} IDENTIFIED BY '${config.password}'`);
      userCreated = true;
      await connection.execute(tenantGrantSql(config));
      return config;
    } catch (error) {
      if (userCreated) await connection.execute(`DROP USER IF EXISTS ${account}`).catch(() => {});
      if (databaseCreated) {
        await connection.execute(`DROP DATABASE IF EXISTS ${database}`).catch((cleanupError) => {
          console.error(`租户预配失败，数据库 ${config.database} 自动清理失败：${cleanupError.message}`);
        });
      }
      throw error;
    } finally {
      await connection.end().catch(() => {});
    }
  }

  async function grant(config) {
    const sql = tenantGrantSql(config);
    const connection = await mysql.createConnection(options);
    try {
      await connection.execute(sql);
    } finally {
      await connection.end().catch(() => {});
    }
  }

  async function remove(config) {
    if (![1, 2].includes(Number(config.identityVersion))) throw new Error("租户数据库版本不支持自动删除");
    const identity = deriveTenantDatabaseIdentity(config.tenantId, config.identityVersion);
    const accountHostValue = String(config.accountHost || "");
    if (config.database !== identity.database
        || !/^[A-Za-z0-9._%-]+$/.test(accountHostValue)
        || config.user !== identity.user) {
      throw new Error("拒绝删除格式无效的租户数据库资源");
    }
    const database = quoteDatabase(config.database);
    const account = `'${config.user}'@'${accountHostValue}'`;
    const connection = await mysql.createConnection(options);
    try {
      await connection.execute(`DROP DATABASE IF EXISTS ${database}`);
      await connection.execute(`DROP USER IF EXISTS ${account}`);
    } finally {
      await connection.end().catch(() => {});
    }
  }

  async function assertCanRemove(config) {
    const identityVersion = Number(config.identityVersion);
    if (![1, 2].includes(identityVersion)) throw new Error("租户数据库版本不支持自动删除");
    const identity = deriveTenantDatabaseIdentity(config.tenantId, identityVersion);
    if (config.database !== identity.database || config.user !== identity.user) {
      throw new Error("拒绝删除与租户编号不匹配的数据库资源");
    }
    const connection = await mysql.createConnection(options);
    try {
      const [variableRows] = await connection.execute("SELECT @@partial_revokes AS partial_revokes");
      if (Number(variableRows[0]?.partial_revokes) !== 0) {
        const error = new Error("partial_revokes 必须为 0，预配账号授权范围无法安全核验");
        error.statusCode = 409;
        throw error;
      }
      const [rows] = await connection.execute("SHOW GRANTS FOR CURRENT_USER()");
      const grants = rows.map((row) => String(Object.values(row)[0] || ""));
      const parsed = grants.map((grant) => {
        const match = grant.match(/^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+/i);
        return match ? {
          privileges: match[1].split(/,\s*/).map((item) => item.toUpperCase()),
          scope: match[2].replace(/`/g, ""),
          grantOption: /\bWITH GRANT OPTION\b/i.test(grant),
        } : null;
      }).filter(Boolean);
      const globalDrop = parsed.some((grant) => grant.scope === "*.*"
        && grant.privileges.some((privilege) => ["DROP", "ALL", "ALL PRIVILEGES"].includes(privilege)));
      const allowedScope = identityVersion === 2
        ? "bobo\\_child\\_%.*"
        : `bobo\\_tenant\\_${"_".repeat(24)}.*`;
      const scopedDrop = parsed.some((grant) => grant.scope === allowedScope
        && grant.privileges.includes("DROP") && (identityVersion === 2 || !grant.grantOption));
      const unsafeDrop = parsed.some(({ privileges, scope, grantOption }) =>
        privileges.some((p) => ["DROP", "ALL", "ALL PRIVILEGES"].includes(p)) &&
        scope !== "bobo\\_child\\_%.*" && (scope !== `bobo\\_tenant\\_${"_".repeat(24)}.*` || grantOption));
      if (globalDrop || unsafeDrop || !scopedDrop) {
        const requiredScope = identityVersion === 2 ? "bobo_child_%" : "固定 24 位租户后缀的 bobo_tenant_ 数据库";
        const error = new Error(`请仅在 ${requiredScope} 范围内配置所需 DROP 权限，并收窄越界授权`);
        error.statusCode = 409;
        throw error;
      }
    } finally {
      await connection.end().catch(() => {});
    }
  }

  async function initializeRows(config, state) {
    quoteDatabase(config.database);
    if (typeof mysql.createPool !== "function") throw new Error("租户行存储初始化需要 MySQL 连接池");
    const normalized = prepareTenantRowState(state);
    validateForwardState(normalized);
    const pool = mysql.createPool({ ...options, database: config.database, connectionLimit: 2 });
    try {
      await writeForwardSnapshot(pool, { state: normalized, legacyAudit: [] }, 0, { allowLegacy: true });
    } finally {
      await pool.end();
    }
  }

  return { provision, initializeRows, remove, grant, assertCanRemove };
}

module.exports = {
  createTenantDatabaseConfig,
  createTenantDatabaseProvisioner,
  deriveTenantDatabaseIdentity,
  deriveTenantDatabasePassword,
};
