CREATE TABLE IF NOT EXISTS saas_tv_devices (
  device_id VARCHAR(80) PRIMARY KEY,
  secret_hash CHAR(64) NOT NULL,
  pairing_code_hash CHAR(64) NULL UNIQUE,
  pairing_expires_at DATETIME NULL,
  tenant_id VARCHAR(80) NULL,
  label VARCHAR(120) NOT NULL DEFAULT '',
  status ENUM('pending', 'bound', 'revoked') NOT NULL DEFAULT 'pending',
  created_at DATETIME NOT NULL,
  bound_at DATETIME NULL,
  last_seen_at DATETIME NULL,
  INDEX idx_saas_tv_devices_tenant (tenant_id, status),
  CONSTRAINT fk_saas_tv_devices_tenant FOREIGN KEY (tenant_id) REFERENCES saas_tenants (tenant_id) ON DELETE CASCADE
);
