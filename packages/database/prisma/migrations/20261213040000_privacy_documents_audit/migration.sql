-- CreateEnum
CREATE TYPE "FoundationConsentDecision" AS ENUM ('GRANTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "FoundationScanStatus" AS ENUM ('UPLOAD_PENDING', 'UPLOAD_MISSING', 'QUARANTINED', 'REJECTED', 'CLEAN');

-- AlterTable
ALTER TABLE "AuditEvent" ADD COLUMN     "correlationId" UUID,
ADD COLUMN     "reasonCode" VARCHAR(50);

-- CreateTable
CREATE TABLE "FoundationConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "noticeVersionId" UUID,
    "actorId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "decision" "FoundationConsentDecision" NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FoundationConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FoundationDocument" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "policyVersionId" UUID NOT NULL,
    "retainedUntil" TIMESTAMP(3),
    "held" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FoundationDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FoundationDocumentVersion" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "uploaderId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "checksum" CHAR(64) NOT NULL,
    "status" "FoundationScanStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
    "scanReference" VARCHAR(100),
    "scannedChecksum" CHAR(64),
    "scannedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FoundationDocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FoundationDownload" (
    "digest" CHAR(64) NOT NULL,
    "organizationId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "FoundationDownload_pkey" PRIMARY KEY ("digest")
);

-- CreateIndex
CREATE UNIQUE INDEX "FoundationConsent_organizationId_sequence_key" ON "FoundationConsent"("organizationId", "sequence");

-- CreateIndex
CREATE INDEX "FoundationDocument_organizationId_createdAt_idx" ON "FoundationDocument"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FoundationDocument_organizationId_id_key" ON "FoundationDocument"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FoundationDocumentVersion_organizationId_id_key" ON "FoundationDocumentVersion"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FoundationDocumentVersion_documentId_number_key" ON "FoundationDocumentVersion"("documentId", "number");

-- CreateIndex
CREATE INDEX "FoundationDownload_expiresAt_idx" ON "FoundationDownload"("expiresAt");

-- AddForeignKey
ALTER TABLE "FoundationConsent" ADD CONSTRAINT "FoundationConsent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationConsent" ADD CONSTRAINT "FoundationConsent_noticeVersionId_fkey" FOREIGN KEY ("noticeVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationDocument" ADD CONSTRAINT "FoundationDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationDocument" ADD CONSTRAINT "FoundationDocument_policyVersionId_fkey" FOREIGN KEY ("policyVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationDocumentVersion" ADD CONSTRAINT "FoundationDocumentVersion_organizationId_documentId_fkey" FOREIGN KEY ("organizationId", "documentId") REFERENCES "FoundationDocument"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FoundationDownload" ADD CONSTRAINT "FoundationDownload_organizationId_versionId_fkey" FOREIGN KEY ("organizationId", "versionId") REFERENCES "FoundationDocumentVersion"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep test and production policy outcomes fail-closed until independent scan evidence exists.
ALTER TABLE "FoundationDocumentVersion" ADD CONSTRAINT "FoundationDocumentVersion_scan_evidence_check"
  CHECK ("status" <> 'CLEAN' OR (
    "scannedAt" IS NOT NULL AND "scanReference" IS NOT NULL
    AND "scannedChecksum" IS NOT NULL AND "scannedChecksum" = "checksum"
  ));
ALTER TABLE "FoundationDocumentVersion" ADD CONSTRAINT "FoundationDocumentVersion_size_check"
  CHECK ("size" BETWEEN 1 AND 16384 AND "number" > 0);
ALTER TABLE "FoundationConsent" ADD CONSTRAINT "FoundationConsent_grant_notice_check"
  CHECK ("decision" <> 'GRANTED' OR "noticeVersionId" IS NOT NULL);

INSERT INTO "Permission" ("code", "requiresMfa") VALUES
  ('privacy.example.read', false),
  ('privacy.example.write', false),
  ('documents.read', false),
  ('documents.write', false),
  ('documents.download', false),
  ('documents.hold', true),
  ('audit.review', true)
ON CONFLICT ("code") DO NOTHING;
