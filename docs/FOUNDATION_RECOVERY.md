# PostgreSQL and private document recovery

## Local rehearsal

Build the API, apply migrations to the isolated `insurance_test` database and provision the private bucket with `pnpm --filter @insurance/api dev:document-storage`. Run the required PostgreSQL-backed H4 tests using `insurance_test` and stop its clients. Keep Docker Compose running and confirm adequate disk space on the volumes holding Docker data and the workspace.

Run `node scripts/rehearse-foundation-recovery.mjs` from the repository root with the Docker CLI available. The script checks local MOCK, that the source has only synthetic users, its size and active clients. It captures the PostgreSQL logical dump and a checksum-verified copy of the referenced private objects during a quiet window. It restores to a fresh `insurance_h4_restore_*` database and a dedicated `insurance-h4-restore-*` bucket. It compares the restored metadata and checksums and verifies anonymous retrieval is denied. The source is always `insurance_test`. Objects marked missing stay missing. The rehearsal retains the synthetic dump inside the PostgreSQL container, the copied bytes and report under `test-results/h4-recovery`, and the isolated restore targets for inspection. Keep these resources out of application configuration.

## Deployment backup procedure to approve

1. Name the backup operator, independent restore approver and incident owner. Approve RPO/RTO, retention and hold rules for backup copies, storage region and encryption key recovery. Test scoped database and storage credentials.
2. Capture the release revision, applied migration ledger, database backup or point-in-time marker and private-object inventory. Record each tenant and object version, expected byte count and checksum. Pause related writes and scanner updates for a consistent snapshot, or approve and exercise a reconciliation protocol for objects written around the recovery point.
3. Back up PostgreSQL using a consistent logical dump or a physical base backup with continuous WAL archiving, according to measured recovery goals. Back up private objects and material metadata to an independently protected destination. Encrypt both copies and protect manifests and backup keys separately. Verify integrity, restrict access and monitor backup freshness.
4. Restore into a new database and a private isolated bucket with egress, scanners and notifications disabled during verification. Check the migration ledger and schema, tenant and row counts, object inventory and checksums, holds, retention, consent withdrawal, audit continuity, denied public reads and scoped retrieval. Reconcile missing or unexpected objects without releasing quarantine. Preserve evidence under holds.
5. Before separately authorized cutover, revoke restored sessions, download proofs and outstanding enrollment and recovery material. Reconcile changes after the restore point, review approval history, verify readiness and compare elapsed time and data loss to approved limits. Resume integrations only after owners reconcile external state. Retain evidence with the manifest, measured recovery time, discrepancies and approval. Never restore over the active development database.

The local exercise measures logical restore and object reconciliation. Production WAL/PITR, backup-key recovery, independent retention and cross-environment failover require separate evidence.
