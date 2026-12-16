-- CreateEnum
CREATE TYPE "CrmApprovalState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CORRECTION_REQUIRED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CrmQueueTaskState" AS ENUM ('PENDING', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CrmQueuePriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "CrmExceptionState" AS ENUM ('OPEN', 'MANUAL_REVIEW', 'RESOLVED');

-- CreateTable
CREATE TABLE "CrmApproval" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "operation" TEXT NOT NULL,
    "makerId" UUID NOT NULL,
    "ruleUnitId" UUID,
    "unitId" UUID,
    "partyId" UUID,
    "workId" UUID,
    "targetRevision" INTEGER NOT NULL,
    "peerRevision" INTEGER,
    "command" JSONB NOT NULL,
    "digest" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "state" "CrmApprovalState" NOT NULL DEFAULT 'PENDING',
    "step" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmApprovalEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "approvalId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "step" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmApprovalEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmQueueTask" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "queueKey" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "unitId" UUID,
    "ownerId" UUID,
    "partyId" UUID,
    "workId" UUID,
    "originKey" TEXT,
    "priority" "CrmQueuePriority" NOT NULL,
    "state" "CrmQueueTaskState" NOT NULL DEFAULT 'PENDING',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "nextAction" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmQueueTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmQueueTaskEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmQueueTaskEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmException" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "queueKey" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "unitId" UUID,
    "ownerId" UUID,
    "partyId" UUID,
    "workId" UUID,
    "state" "CrmExceptionState" NOT NULL DEFAULT 'OPEN',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmExceptionEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "exceptionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "outcome" TEXT,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmExceptionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmApproval_organizationId_unitId_state_expiresAt_idx" ON "CrmApproval"("organizationId", "unitId", "state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmApproval_organizationId_id_key" ON "CrmApproval"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CrmApprovalEvent_organizationId_approvalId_revision_key" ON "CrmApprovalEvent"("organizationId", "approvalId", "revision");

-- CreateIndex
CREATE INDEX "CrmQueueTask_organizationId_unitId_queueKey_dueAt_idx" ON "CrmQueueTask"("organizationId", "unitId", "queueKey", "dueAt");

-- CreateIndex
CREATE INDEX "CrmQueueTask_organizationId_ownerId_state_dueAt_idx" ON "CrmQueueTask"("organizationId", "ownerId", "state", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmQueueTask_organizationId_id_key" ON "CrmQueueTask"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CrmQueueTask_organizationId_originKey_key" ON "CrmQueueTask"("organizationId", "originKey");

-- CreateIndex
CREATE UNIQUE INDEX "CrmQueueTaskEvent_organizationId_taskId_revision_key" ON "CrmQueueTaskEvent"("organizationId", "taskId", "revision");

-- CreateIndex
CREATE INDEX "CrmException_organizationId_unitId_state_updatedAt_idx" ON "CrmException"("organizationId", "unitId", "state", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmException_organizationId_id_key" ON "CrmException"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CrmExceptionEvent_organizationId_exceptionId_revision_key" ON "CrmExceptionEvent"("organizationId", "exceptionId", "revision");

-- AddForeignKey
ALTER TABLE "CrmApproval" ADD CONSTRAINT "CrmApproval_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmApproval" ADD CONSTRAINT "CrmApproval_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmApproval" ADD CONSTRAINT "CrmApproval_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmApprovalEvent" ADD CONSTRAINT "CrmApprovalEvent_organizationId_approvalId_fkey" FOREIGN KEY ("organizationId", "approvalId") REFERENCES "CrmApproval"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmQueueTask" ADD CONSTRAINT "CrmQueueTask_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmQueueTask" ADD CONSTRAINT "CrmQueueTask_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmQueueTask" ADD CONSTRAINT "CrmQueueTask_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmQueueTaskEvent" ADD CONSTRAINT "CrmQueueTaskEvent_organizationId_taskId_fkey" FOREIGN KEY ("organizationId", "taskId") REFERENCES "CrmQueueTask"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmException" ADD CONSTRAINT "CrmException_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmException" ADD CONSTRAINT "CrmException_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmException" ADD CONSTRAINT "CrmException_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmExceptionEvent" ADD CONSTRAINT "CrmExceptionEvent_organizationId_exceptionId_fkey" FOREIGN KEY ("organizationId", "exceptionId") REFERENCES "CrmException"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Each work item targets exactly one CRM record. Keep the pending slot until
-- a transaction records a terminal state, including expiry.
ALTER TABLE "CrmApproval" ADD CONSTRAINT "CrmApproval_one_target" CHECK (num_nonnulls("partyId", "workId") = 1);
ALTER TABLE "CrmQueueTask" ADD CONSTRAINT "CrmQueueTask_one_target" CHECK (num_nonnulls("partyId", "workId") = 1);
ALTER TABLE "CrmException" ADD CONSTRAINT "CrmException_one_target" CHECK (num_nonnulls("partyId", "workId") = 1);
CREATE UNIQUE INDEX "CrmApproval_open_party_operation" ON "CrmApproval" ("organizationId", "partyId", "operation")
  WHERE "partyId" IS NOT NULL AND "state" IN ('PENDING', 'CORRECTION_REQUIRED');
CREATE UNIQUE INDEX "CrmApproval_open_work_operation" ON "CrmApproval" ("organizationId", "workId", "operation")
  WHERE "workId" IS NOT NULL AND "state" IN ('PENDING', 'CORRECTION_REQUIRED');
