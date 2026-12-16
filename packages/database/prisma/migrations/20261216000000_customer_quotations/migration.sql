ALTER TABLE "CustomerDraft" ADD COLUMN "simulatorVersionId" UUID;
ALTER TABLE "CustomerDraft" ADD CONSTRAINT "CustomerDraft_simulatorVersionId_fkey"
    FOREIGN KEY ("simulatorVersionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "CustomerDraft_organizationId_customerId_id_key"
    ON "CustomerDraft"("organizationId", "customerId", "id");

CREATE TABLE "CustomerQuotation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "revision" INTEGER NOT NULL CHECK ("revision" > 0),
    "line" VARCHAR(6) NOT NULL CHECK ("line" IN ('motor', 'health')),
    "configuration" JSONB NOT NULL,
    "outcomes" JSONB,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerQuotation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerQuotation_organizationId_customerId_draftId_fkey"
        FOREIGN KEY ("organizationId", "customerId", "draftId")
        REFERENCES "CustomerDraft"("organizationId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "CustomerQuotation_organizationId_customerId_draftId_revisio_idx"
    ON "CustomerQuotation"("organizationId", "customerId", "draftId", "revision", "createdAt");
