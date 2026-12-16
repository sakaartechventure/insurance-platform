-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "customerAccountId" UUID;

-- CreateTable
CREATE TABLE "CustomerAccount" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "partyId" UUID,
    "displayName" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "optionalUpdates" BOOLEAN NOT NULL DEFAULT false,
    "emailVerifiedAt" TIMESTAMP(3),
    "mobileVerifiedAt" TIMESTAMP(3),

    CONSTRAINT "CustomerAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "noticeVersionId" UUID NOT NULL,
    "purpose" VARCHAR(40) NOT NULL,
    "decision" "FoundationConsentDecision" NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerDraft" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "productVersion" INTEGER NOT NULL,
    "planId" UUID NOT NULL,
    "productLabel" VARCHAR(160) NOT NULL,
    "planLabel" VARCHAR(160) NOT NULL,
    "formVersionId" UUID NOT NULL,
    "formKey" VARCHAR(40) NOT NULL,
    "noticeVersionId" UUID NOT NULL,
    "pinnedAt" TIMESTAMP(3) NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "step" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccount_userId_key" ON "CustomerAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccount_organizationId_id_key" ON "CustomerAccount"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccount_organizationId_partyId_key" ON "CustomerAccount"("organizationId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerAccount_userId_id_key" ON "CustomerAccount"("userId", "id");

-- CreateIndex
CREATE INDEX "CustomerConsent_organizationId_customerId_recordedAt_idx" ON "CustomerConsent"("organizationId", "customerId", "recordedAt");

-- CreateIndex
CREATE INDEX "CustomerDraft_organizationId_customerId_cancelledAt_updated_idx" ON "CustomerDraft"("organizationId", "customerId", "cancelledAt", "updatedAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_customerAccountId_fkey" FOREIGN KEY ("userId", "customerAccountId") REFERENCES "CustomerAccount"("userId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAccount" ADD CONSTRAINT "CustomerAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAccount" ADD CONSTRAINT "CustomerAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAccount" ADD CONSTRAINT "CustomerAccount_organizationId_partyId_fkey" FOREIGN KEY ("organizationId", "partyId") REFERENCES "CrmParty"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerConsent" ADD CONSTRAINT "CustomerConsent_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "CustomerAccount"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerConsent" ADD CONSTRAINT "CustomerConsent_noticeVersionId_fkey" FOREIGN KEY ("noticeVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "CustomerAccount"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "InsuranceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_productId_productVersion_fkey" FOREIGN KEY ("productId", "productVersion") REFERENCES "ProductVersion"("productId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_planId_productId_fkey" FOREIGN KEY ("planId", "productId") REFERENCES "InsurancePlan"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_formVersionId_fkey" FOREIGN KEY ("formVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_noticeVersionId_fkey" FOREIGN KEY ("noticeVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
