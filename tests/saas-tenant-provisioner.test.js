"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTenantDatabaseProvisioner } = require("../lib/saas-tenant-provisioner");

const credentials = {
  host: "127.0.0.1",
  port: 3306,
  user: "provisioner",
  password: "local-test-only",
  accountHost: "127.0.0.1",
  credentialSecret: "local-test-secret-that-is-at-least-32-bytes-long",
};

test("provision grants only CRUD to the new child account before returning", async () => {
  const statements = [];
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => { statements.push(sql); },
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });

  const config = await provisioner.provision({ tenantId: "ten_0123456789abcdef01234567", slug: "example" });

  assert.equal(config.database, "bobo_child_0123456789abcdef01234567");
  assert.deepEqual(statements.map((sql) => sql.split(" ")[0]), ["CREATE", "CREATE", "CREATE", "GRANT"]);
  assert.match(statements[3], /^GRANT SELECT, INSERT, UPDATE, DELETE ON `bobo\\_child\\_0123456789abcdef01234567`\.\* TO 'bobo_t_0123456789abcdef0123'@'127\.0\.0\.1'$/);
  assert.doesNotMatch(statements[3], /GRANT OPTION|CREATE|DROP/);
});

test("failed child grant removes only the attempted database account", async () => {
  const statements = [];
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => {
        statements.push(sql);
        if (sql.startsWith("GRANT ")) throw new Error("grant denied");
      },
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      provisioner.provision({ tenantId: "ten_0123456789abcdef01234567", slug: "example" }),
      /grant denied/,
    );
  } finally {
    console.error = originalError;
  }
  assert.equal(statements.at(-2), "DROP USER IF EXISTS 'bobo_t_0123456789abcdef0123'@'127.0.0.1'");
  assert.equal(statements.at(-1), "DROP DATABASE IF EXISTS `bobo_child_0123456789abcdef01234567`");
});

test("retry grant only accepts registered child database identities", async () => {
  const statements = [];
  let connectionCount = 0;
  const mysql = {
    createConnection: async () => {
      connectionCount += 1;
      return { execute: async (sql) => { statements.push(sql); }, end: async () => {} };
    },
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });
  const config = {
    database: "bobo_child_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    accountHost: "127.0.0.1",
  };

  await provisioner.grant(config);
  await assert.rejects(provisioner.grant({ ...config, database: "bobo_tenant_future_machinery" }), /授权目标无效/);
  assert.equal(connectionCount, 1);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /^GRANT SELECT, INSERT, UPDATE, DELETE ON `bobo\\_child\\_[a-f0-9]{24}`\.\* TO 'bobo_t_[a-f0-9]{20}'@'127\.0\.0\.1'$/);
});

test("remove drops only the database and account derived from the tenant identity", async () => {
  const statements = [];
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => { statements.push(sql); },
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });
  const config = {
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_child_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    accountHost: "127.0.0.1",
    identityVersion: 2,
  };

  await provisioner.remove(config);

  assert.deepEqual(statements, [
    "DROP DATABASE IF EXISTS `bobo_child_0123456789abcdef01234567`",
    "DROP USER IF EXISTS 'bobo_t_0123456789abcdef0123'@'127.0.0.1'",
  ]);
  await assert.rejects(provisioner.remove({ ...config, database: "bobo_tenant_future_machinery" }), /拒绝删除/);
});

test("remove supports an exact legacy tenant database identity", async () => {
  const statements = [];
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => { statements.push(sql); },
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });

  await provisioner.remove({
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_tenant_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    accountHost: "127.0.0.1",
    identityVersion: 1,
  });

  assert.deepEqual(statements, [
    "DROP DATABASE IF EXISTS `bobo_tenant_0123456789abcdef01234567`",
    "DROP USER IF EXISTS 'bobo_t_0123456789abcdef0123'@'127.0.0.1'",
  ]);
});

test("database deletion requires DROP only on the child database namespace", async () => {
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => sql.startsWith("SELECT @@partial_revokes")
        ? [[{ partial_revokes: 0 }]]
        : [[
          { grants: "GRANT CREATE USER ON *.* TO 'provisioner'@'127.0.0.1'" },
          { grants: "GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP ON `bobo\\_child\\_%`.* TO 'provisioner'@'127.0.0.1' WITH GRANT OPTION" },
        ]],
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });
  const config = {
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_child_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    identityVersion: 2,
  };

  await provisioner.assertCanRemove(config);
});

test("legacy database deletion accepts only the fixed-length tenant database scope", async () => {
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => sql.startsWith("SELECT @@partial_revokes")
        ? [[{ partial_revokes: 0 }]]
        : [[
          { grants: "GRANT CREATE USER ON *.* TO 'provisioner'@'127.0.0.1'" },
          { grants: `GRANT DROP ON \`bobo\\_tenant\\_${"_".repeat(24)}\`.* TO 'provisioner'@'127.0.0.1'` },
        ]],
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });

  await provisioner.assertCanRemove({
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_tenant_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    identityVersion: 1,
  });
});

test("legacy database deletion refuses partial revokes and global DROP grants", async () => {
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => sql.startsWith("SELECT @@partial_revokes")
        ? [[{ partial_revokes: 1 }]]
        : [[{ grants: "GRANT CREATE, DROP, CREATE USER ON *.* TO 'provisioner'@'127.0.0.1'" }]],
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });

  await assert.rejects(provisioner.assertCanRemove({
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_tenant_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    identityVersion: 1,
  }), /partial_revokes/);
});

test("database deletion rejects a global DROP grant", async () => {
  const mysql = {
    createConnection: async () => ({
      execute: async (sql) => sql.startsWith("SELECT @@partial_revokes")
        ? [[{ partial_revokes: 0 }]]
        : [[{ grants: "GRANT CREATE, DROP, CREATE USER ON *.* TO 'provisioner'@'127.0.0.1'" }]],
      end: async () => {},
    }),
  };
  const provisioner = createTenantDatabaseProvisioner({ mysql, ...credentials });

  await assert.rejects(provisioner.assertCanRemove({
    tenantId: "ten_0123456789abcdef01234567",
    database: "bobo_child_0123456789abcdef01234567",
    user: "bobo_t_0123456789abcdef0123",
    identityVersion: 2,
  }), /仅在 bobo_child_% 范围内/);
});
