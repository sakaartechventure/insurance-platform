CREATE TABLE "SyntheticFormResponse" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "formKey" VARCHAR(40) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "answers" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    CONSTRAINT "SyntheticFormResponse_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SyntheticFormResponse_revision_positive" CHECK ("revision" > 0),
    CONSTRAINT "SyntheticFormResponse_structured_answers" CHECK (jsonb_typeof("answers") = 'object')
);
CREATE INDEX "SyntheticFormResponse_organizationId_ownerId_createdAt_idx"
    ON "SyntheticFormResponse"("organizationId", "ownerId", "createdAt");
ALTER TABLE "SyntheticFormResponse" ADD CONSTRAINT "SyntheticFormResponse_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SyntheticFormResponse" ADD CONSTRAINT "SyntheticFormResponse_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SyntheticFormResponse" ADD CONSTRAINT "SyntheticFormResponse_versionId_fkey"
    FOREIGN KEY ("versionId") REFERENCES "ConfigurationVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
