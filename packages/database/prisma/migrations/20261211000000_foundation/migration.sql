BEGIN;

CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'DISABLED');

CREATE TABLE "User" (
    "id" UUID PRIMARY KEY,
    "email" VARCHAR(254) NOT NULL,
    "passwordHash" TEXT,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Session" (
    "id" UUID PRIMARY KEY,
    "userId" UUID NOT NULL,
    "tokenDigest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3)
);

CREATE TABLE "Organization" (
    "id" UUID PRIMARY KEY,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL
);

CREATE TABLE "OrgUnit" (
    "id" UUID PRIMARY KEY,
    "organizationId" UUID NOT NULL,
    "parentId" UUID,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "kind" VARCHAR(64) NOT NULL
);

CREATE TABLE "Membership" (
    "id" UUID PRIMARY KEY,
    "organizationId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "managerId" UUID,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveUntil" TIMESTAMP(3)
);

CREATE TABLE "Role" (
    "id" UUID PRIMARY KEY,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL
);

CREATE TABLE "Permission" (
    "code" VARCHAR(96) PRIMARY KEY,
    "requiresMfa" BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE "RolePermission" (
    "roleId" UUID NOT NULL,
    "permissionCode" VARCHAR(96) NOT NULL,
    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId", "permissionCode")
);

CREATE TABLE "RoleGrant" (
    "id" UUID PRIMARY KEY,
    "organizationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "unitId" UUID,
    "userId" UUID NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveUntil" TIMESTAMP(3)
);

CREATE TABLE "AuditEvent" (
    "id" UUID PRIMARY KEY,
    "actorId" UUID,
    "organizationId" UUID,
    "action" VARCHAR(96) NOT NULL,
    "targetId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "User_email_key" ON "User" ("email");
CREATE UNIQUE INDEX "Session_tokenDigest_key" ON "Session" ("tokenDigest");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session" ("userId", "expiresAt");
CREATE UNIQUE INDEX "Organization_code_key" ON "Organization" ("code");
CREATE UNIQUE INDEX "OrgUnit_organizationId_id_key" ON "OrgUnit" ("organizationId", "id");
CREATE UNIQUE INDEX "OrgUnit_organizationId_code_key" ON "OrgUnit" ("organizationId", "code");
CREATE INDEX "OrgUnit_organizationId_parentId_idx" ON "OrgUnit" ("organizationId", "parentId");
CREATE INDEX "Membership_organizationId_unitId_effectiveUntil_idx" ON "Membership" ("organizationId", "unitId", "effectiveUntil");
CREATE INDEX "Membership_userId_effectiveUntil_idx" ON "Membership" ("userId", "effectiveUntil");
CREATE UNIQUE INDEX "Role_organizationId_id_key" ON "Role" ("organizationId", "id");
CREATE UNIQUE INDEX "Role_organizationId_code_key" ON "Role" ("organizationId", "code");
CREATE INDEX "RolePermission_permissionCode_idx" ON "RolePermission" ("permissionCode");
CREATE INDEX "RoleGrant_userId_organizationId_effectiveUntil_idx" ON "RoleGrant" ("userId", "organizationId", "effectiveUntil");
CREATE INDEX "RoleGrant_organizationId_unitId_idx" ON "RoleGrant" ("organizationId", "unitId");
CREATE INDEX "RoleGrant_organizationId_roleId_idx" ON "RoleGrant" ("organizationId", "roleId");
CREATE INDEX "AuditEvent_organizationId_createdAt_idx" ON "AuditEvent" ("organizationId", "createdAt");
CREATE INDEX "AuditEvent_actorId_createdAt_idx" ON "AuditEvent" ("actorId", "createdAt");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrgUnit" ADD CONSTRAINT "OrgUnit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrgUnit" ADD CONSTRAINT "OrgUnit_organizationId_parentId_fkey" FOREIGN KEY ("organizationId", "parentId") REFERENCES "OrgUnit" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_organizationId_unitId_fkey" FOREIGN KEY ("organizationId", "unitId") REFERENCES "OrgUnit" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Role" ADD CONSTRAINT "Role_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionCode_fkey" FOREIGN KEY ("permissionCode") REFERENCES "Permission" ("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RoleGrant" ADD CONSTRAINT "RoleGrant_organizationId_roleId_fkey" FOREIGN KEY ("organizationId", "roleId") REFERENCES "Role" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RoleGrant" ADD CONSTRAINT "RoleGrant_organizationId_unitId_fkey" FOREIGN KEY ("organizationId", "unitId") REFERENCES "OrgUnit" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RoleGrant" ADD CONSTRAINT "RoleGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
