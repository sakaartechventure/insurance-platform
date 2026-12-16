-- CreateEnum
CREATE TYPE "CrmPartyType" AS ENUM ('INDIVIDUAL', 'CORPORATE');

-- CreateEnum
CREATE TYPE "CrmPartyStatus" AS ENUM ('PROSPECT', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "CrmWorkKind" AS ENUM ('ENQUIRY', 'LEAD');

-- CreateEnum
CREATE TYPE "CrmEnquiryState" AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "CrmSource" AS ENUM ('WEBSITE', 'POSP', 'EMPLOYEE', 'REFERRAL', 'OFFLINE');

-- CreateTable
CREATE TABLE "CrmParty" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID,
    "ownerId" UUID NOT NULL,
    "type" "CrmPartyType" NOT NULL,
    "status" "CrmPartyStatus" NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "addresses" JSONB NOT NULL DEFAULT '[]',
    "formKey" VARCHAR(40),
    "formVersionId" UUID,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "groupAnswers" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmParty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmReference" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "value" VARCHAR(120) NOT NULL,
    "normalized" VARCHAR(120) NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CrmReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmRelationship" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "relatedPartyId" UUID NOT NULL,
    "granteeId" UUID,
    "kind" VARCHAR(24) NOT NULL,
    "scope" VARCHAR(24),
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "CrmRelationship_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmDuplicate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "leftId" UUID NOT NULL,
    "rightId" UUID NOT NULL,
    "decision" VARCHAR(16) NOT NULL,
    "decidedBy" UUID NOT NULL,
    "reason" VARCHAR(32) NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correctedAt" TIMESTAMP(3),
    "correctedBy" UUID,
    "correctionReason" VARCHAR(32),

    CONSTRAINT "CrmDuplicate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmWork" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "unitId" UUID,
    "ownerId" UUID NOT NULL,
    "customerId" UUID,
    "categoryId" UUID,
    "requirement" VARCHAR(100),
    "kind" "CrmWorkKind" NOT NULL,
    "enquiryState" "CrmEnquiryState",
    "enquiryId" UUID,
    "stage" VARCHAR(40),
    "stageVersionId" UUID,
    "lostReason" VARCHAR(40),
    "source" "CrmSource" NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "campaignRef" VARCHAR(32),
    "referralRef" VARCHAR(32),
    "priority" VARCHAR(12) NOT NULL,
    "formKey" VARCHAR(40),
    "formVersionId" UUID,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "groupAnswers" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmActivity" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "partyId" UUID,
    "workId" UUID,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "content" VARCHAR(100),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "workId" UUID,
    "noticeVersionId" UUID,
    "actorId" UUID NOT NULL,
    "decision" "FoundationConsentDecision" NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrmTask" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workId" UUID NOT NULL,
    "createdBy" UUID NOT NULL,
    "completedBy" UUID,
    "label" VARCHAR(100) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmParty_organizationId_unitId_updatedAt_idx" ON "CrmParty"("organizationId", "unitId", "updatedAt");

-- CreateIndex
CREATE INDEX "CrmParty_organizationId_ownerId_updatedAt_idx" ON "CrmParty"("organizationId", "ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrmParty_organizationId_id_key" ON "CrmParty"("organizationId", "id");

-- CreateIndex
CREATE INDEX "CrmReference_organizationId_kind_normalized_idx" ON "CrmReference"("organizationId", "kind", "normalized");

-- CreateIndex
CREATE UNIQUE INDEX "CrmReference_organizationId_partyId_kind_normalized_key" ON "CrmReference"("organizationId", "partyId", "kind", "normalized");

-- CreateIndex
CREATE INDEX "CrmRelationship_organizationId_partyId_granteeId_revokedAt_idx" ON "CrmRelationship"("organizationId", "partyId", "granteeId", "revokedAt");

-- CreateIndex
CREATE INDEX "CrmRelationship_organizationId_relatedPartyId_idx" ON "CrmRelationship"("organizationId", "relatedPartyId");

-- CreateIndex
CREATE INDEX "CrmDuplicate_organizationId_leftId_rightId_idx" ON "CrmDuplicate"("organizationId", "leftId", "rightId");

-- CreateIndex
CREATE INDEX "CrmDuplicate_organizationId_rightId_idx" ON "CrmDuplicate"("organizationId", "rightId");

-- CreateIndex
CREATE INDEX "CrmWork_organizationId_kind_unitId_updatedAt_idx" ON "CrmWork"("organizationId", "kind", "unitId", "updatedAt");

-- CreateIndex
CREATE INDEX "CrmWork_organizationId_kind_ownerId_updatedAt_idx" ON "CrmWork"("organizationId", "kind", "ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "CrmWork_organizationId_customerId_kind_idx" ON "CrmWork"("organizationId", "customerId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "CrmWork_organizationId_id_key" ON "CrmWork"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CrmWork_organizationId_enquiryId_key" ON "CrmWork"("organizationId", "enquiryId");

-- CreateIndex
CREATE INDEX "CrmActivity_organizationId_partyId_createdAt_idx" ON "CrmActivity"("organizationId", "partyId", "createdAt");

-- CreateIndex
CREATE INDEX "CrmActivity_organizationId_workId_createdAt_idx" ON "CrmActivity"("organizationId", "workId", "createdAt");

-- CreateIndex
CREATE INDEX "CrmConsent_organizationId_partyId_recordedAt_idx" ON "CrmConsent"("organizationId", "partyId", "recordedAt");

-- CreateIndex
CREATE INDEX "CrmConsent_organizationId_workId_recordedAt_idx" ON "CrmConsent"("organizationId", "workId", "recordedAt");

-- CreateIndex
CREATE INDEX "CrmTask_organizationId_workId_completedAt_dueAt_idx" ON "CrmTask"("organizationId", "workId", "completedAt", "dueAt");

-- AddForeignKey
ALTER TABLE "CrmParty" ADD CONSTRAINT "CrmParty_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmParty" ADD CONSTRAINT "CrmParty_organizationId_unitId_fkey" FOREIGN KEY ("organizationId", "unitId") REFERENCES "OrgUnit"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmParty" ADD CONSTRAINT "CrmParty_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmParty" ADD CONSTRAINT "CrmParty_formVersionId_fkey" FOREIGN KEY ("formVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmReference" ADD CONSTRAINT "CrmReference_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmRelationship" ADD CONSTRAINT "CrmRelationship_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmRelationship" ADD CONSTRAINT "CrmRelationship_organizationId_relatedPartyId_fkey" FOREIGN KEY ("organizationId", "relatedPartyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmRelationship" ADD CONSTRAINT "CrmRelationship_granteeId_fkey" FOREIGN KEY ("granteeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmDuplicate" ADD CONSTRAINT "CrmDuplicate_organizationId_leftId_fkey" FOREIGN KEY ("organizationId", "leftId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmDuplicate" ADD CONSTRAINT "CrmDuplicate_organizationId_rightId_fkey" FOREIGN KEY ("organizationId", "rightId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_organizationId_unitId_fkey" FOREIGN KEY ("organizationId", "unitId") REFERENCES "OrgUnit"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "InsuranceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_organizationId_enquiryId_fkey" FOREIGN KEY ("organizationId", "enquiryId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_formVersionId_fkey" FOREIGN KEY ("formVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_stageVersionId_fkey" FOREIGN KEY ("stageVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmActivity" ADD CONSTRAINT "CrmActivity_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmActivity" ADD CONSTRAINT "CrmActivity_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmConsent" ADD CONSTRAINT "CrmConsent_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmConsent" ADD CONSTRAINT "CrmConsent_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmConsent" ADD CONSTRAINT "CrmConsent_noticeVersionId_fkey" FOREIGN KEY ("noticeVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrmTask" ADD CONSTRAINT "CrmTask_organizationId_workId_fkey" FOREIGN KEY ("organizationId", "workId") REFERENCES "CrmWork"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Session" ADD COLUMN "crmBrowser" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Session" ADD CONSTRAINT "Session_crm_requires_browser" CHECK (NOT "crmBrowser" OR "browser");

ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_kind_fields" CHECK (
  ("kind" = 'ENQUIRY' AND "enquiryState" IS NOT NULL AND "enquiryId" IS NULL AND "stage" IS NULL AND "stageVersionId" IS NULL AND "lostReason" IS NULL)
  OR ("kind" = 'LEAD' AND "enquiryState" IS NULL AND "enquiryId" IS NOT NULL AND "stage" IS NOT NULL AND "stageVersionId" IS NOT NULL)
);
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_no_self_conversion" CHECK ("enquiryId" IS DISTINCT FROM "id");
ALTER TABLE "CrmWork" ADD CONSTRAINT "CrmWork_form_pair" CHECK (("formKey" IS NULL) = ("formVersionId" IS NULL));
ALTER TABLE "CrmParty" ADD CONSTRAINT "CrmParty_form_pair" CHECK (("formKey" IS NULL) = ("formVersionId" IS NULL));
ALTER TABLE "CrmActivity" ADD CONSTRAINT "CrmActivity_one_target" CHECK (num_nonnulls("partyId", "workId") = 1);
ALTER TABLE "CrmRelationship" ADD CONSTRAINT "CrmRelationship_valid" CHECK (
  "partyId" <> "relatedPartyId" AND ("validUntil" IS NULL OR "validFrom" < "validUntil")
  AND (("kind" = 'HOUSEHOLD' AND "scope" IS NULL AND "granteeId" IS NULL)
    OR ("kind" = 'REPRESENTATIVE' AND "scope" IS NOT NULL AND "scope" = 'PROFILE_READ' AND "validUntil" IS NOT NULL))
);
ALTER TABLE "CrmDuplicate" ADD CONSTRAINT "CrmDuplicate_ordered_pair" CHECK ("leftId" < "rightId");
CREATE UNIQUE INDEX "CrmDuplicate_active_pair" ON "CrmDuplicate" ("organizationId", "leftId", "rightId") WHERE "correctedAt" IS NULL;

INSERT INTO "Permission" ("code", "requiresMfa") VALUES
 ('crm.records', false), ('crm.assigned', false), ('crm.representative', false),
 ('crm.write', false), ('crm.assign', true), ('crm.duplicates.review', true),
 ('crm.contact.read', true), ('crm.contact.write', true), ('crm.consent', true);
