# Tenant Database Provisioning Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the existing Future Machinery database on the current ECS MySQL instance while ensuring SaaS tenant provisioning cannot access or drop it.

**Architecture:** Retain one MySQL daemon and the current catalog and Future Machinery databases. Give newly created child tenants a database namespace distinct from the existing main-tenant namespace. A one-time DBA grant gives the provisioner create, CRUD and `GRANT OPTION` only on `bobo_child_%`; the app then grants each child account exact CRUD permissions and initializes that tenant without a per-tenant DBA step. Preserve legacy database identities when loading already registered tenants. Defer RDS migration.

**Tech Stack:** Node.js, mysql2, MySQL 8.4, SQL migration scripts.

**Spec:** This plan records the user-approved architecture in the conversation dated 2026-11-20.

## Global Constraints

- Keep the existing ECS MySQL service and Future Machinery database in place.
- New tenant databases and accounts remain separate per tenant.
- Do not grant application tenant accounts privileges over a wildcard covering other tenants.
- Do not reset or disclose existing database passwords.
- Do not change production data, deploy, commit, or push as part of local implementation.
- Preserve all pre-existing uncommitted work in the repository.

## Review Focus

- Existing provision records must continue to load using their exact current database and account identities.
- New database names must never match the Future Machinery database namespace.
- Generated grant SQL must reject identifiers outside the generated child-tenant naming format.
- Provisioning failure must clean up only resources belonging to the attempted tenant.
- Generated application passwords must meet the configured MySQL password policy without changing passwords for existing tenants.

---

### Task 1: Select and define the safe tenant grant workflow

**Files:**
- Create: `docs/saas-provisioner-migration.md`

- [x] Selected automatic exact per-tenant grants under a namespace-scoped provisioner grant option; no manual grant for each new tenant.
- [x] Documented pre-change privilege snapshots, main-tenant preservation, rollback, and recovery for interrupted onboarding.
- [ ] Do not change production grants until the selected workflow has been implemented and validated against an isolated MySQL 8.4 instance.

### Task 2: Preserve existing tenant mappings and route new tenants to a separate namespace

**Files:**
- Modify: `lib/saas-tenant-provisioner.js`
- Modify: `lib/saas-store.js`
- Modify: `server.js`
- Modify: `db/saas-schema.sql`

- [x] Add versioned database identities so new tenants use the child namespace while existing rows keep their stored identities.
- [x] Update startup loading to validate stored identities against the recorded identity and credential versions.
- [x] Change onboarding to create the child database/account, automatically grant only exact CRUD to that account, initialize it, and activate it.
- [x] Keep an automatic retry action for tenants left `pending_grant` by the prior local workflow.
- [x] Remove global database-drop cleanup; failed attempts remove the generated account where possible and log any child database left for administrator review.

### Task 3: Make new tenant passwords compatible without rotating existing credentials

**Files:**
- Modify: `lib/saas-tenant-provisioner.js`
- Modify: `lib/saas-store.js`
- Modify: `db/saas-schema.sql`

- [x] Store a credential derivation version for each new provision record.
- [x] Keep the legacy derivation for existing records and use a mixed-character derivation only for new tenant accounts.
- [x] Keep generated passwords out of logs and catalog tables; generated characters exclude SQL quote delimiters.

### Task 4: Verify in isolation and prepare the ECS change set

**Files:**
- Modify: `tests/saas-tenant-provisioner.test.js` (or the existing focused provisioner test)
- Modify: `docs/saas-provisioner-migration.md`

- [ ] Cover successful create/grant/initialize/remove flow on an isolated MySQL instance.
- [ ] Cover rejection of main-tenant database names and malformed routine parameters.
- [ ] Cover startup compatibility for existing legacy provision records.
- [ ] Record commands to compare the Future Machinery grants and schema before and after migration.
- [ ] Do not run against production tenant databases; do not deploy until isolated verification and a backup/rollback review are complete.
