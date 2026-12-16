-- CreateTable
CREATE TABLE "CrmAutomationEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "eventKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "correlationId" TEXT NOT NULL,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "recoveryCount" INTEGER NOT NULL DEFAULT 0,
    "failureCode" TEXT,
    "exceptionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "CrmAutomationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmRoutingCursor" (
    "organizationId" UUID NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "lastAssigneeId" UUID NOT NULL,

    CONSTRAINT "CrmRoutingCursor_pkey" PRIMARY KEY ("organizationId","ruleKey","scopeKey")
);

-- CreateTable
CREATE TABLE "CrmRoutingDecision" (
    "organizationId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "workId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "previousOwner" UUID NOT NULL,
    "assigneeId" UUID,
    "queueKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmRoutingDecision_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "CrmSla" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "workId" UUID,
    "targetId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "originalDueAt" TIMESTAMP(3) NOT NULL,
    "nextAt" TIMESTAMP(3),
    "breachAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "pauseReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "delivered" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmSla_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmNotification" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "effectKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "CrmNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmAutomationEvent_status_nextAttemptAt_id_idx" ON "CrmAutomationEvent"("status", "nextAttemptAt", "id");

-- CreateIndex
CREATE INDEX "CrmAutomationEvent_organizationId_createdAt_idx" ON "CrmAutomationEvent"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmAutomationEvent_organizationId_eventKey_key" ON "CrmAutomationEvent"("organizationId", "eventKey");

-- CreateIndex
CREATE INDEX "CrmRoutingDecision_organizationId_workId_createdAt_idx" ON "CrmRoutingDecision"("organizationId", "workId", "createdAt");

-- CreateIndex
CREATE INDEX "CrmSla_nextAt_id_idx" ON "CrmSla"("nextAt", "id");

-- CreateIndex
CREATE INDEX "CrmSla_organizationId_workId_idx" ON "CrmSla"("organizationId", "workId");

-- CreateIndex
CREATE UNIQUE INDEX "CrmSla_organizationId_kind_targetId_key" ON "CrmSla"("organizationId", "kind", "targetId");

-- CreateIndex
CREATE INDEX "CrmNotification_organizationId_recipientId_createdAt_idx" ON "CrmNotification"("organizationId", "recipientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmNotification_organizationId_effectKey_recipientId_key" ON "CrmNotification"("organizationId", "effectKey", "recipientId");
