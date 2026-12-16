BEGIN;
ALTER TABLE "Role" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "protected" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RoleGrant" ADD COLUMN "descendants" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "RoleGrant" ADD CONSTRAINT "RoleGrant_descendants_require_unit" CHECK (NOT "descendants" OR "unitId" IS NOT NULL);
ALTER TABLE "AuditEvent" ADD COLUMN "details" JSONB;
COMMIT;
