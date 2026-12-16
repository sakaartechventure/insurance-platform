-- CreateEnum
CREATE TYPE "InsurerClassification" AS ENUM ('GENERAL', 'LIFE', 'STANDALONE_HEALTH', 'REINSURANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "InsurerStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "InsurerPartnershipStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "InsuranceCompany" (
    "id" UUID NOT NULL,
    "identifier" VARCHAR(64) NOT NULL,
    "shortCode" VARCHAR(24) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "legalName" VARCHAR(200) NOT NULL,
    "classification" "InsurerClassification" NOT NULL,
    "registrationReference" VARCHAR(100),
    "website" VARCHAR(500),
    "logoReference" VARCHAR(500),
    "status" "InsurerStatus" NOT NULL DEFAULT 'INACTIVE',

    CONSTRAINT "InsuranceCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsurerPartnership" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "insurerId" UUID NOT NULL,
    "status" "InsurerPartnershipStatus" NOT NULL DEFAULT 'DRAFT',
    "effectiveDate" DATE NOT NULL,
    "expiryDate" DATE,
    "internalReference" VARCHAR(100),
    "agreementReference" VARCHAR(100),
    "contacts" JSONB NOT NULL,
    "channels" JSONB NOT NULL,
    "capabilities" JSONB NOT NULL,
    "newSalesEnabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "InsurerPartnership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceCompany_identifier_key" ON "InsuranceCompany"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceCompany_shortCode_key" ON "InsuranceCompany"("shortCode");

-- CreateIndex
CREATE INDEX "InsuranceCompany_name_id_idx" ON "InsuranceCompany"("name", "id");

-- CreateIndex
CREATE INDEX "InsurerPartnership_insurerId_idx" ON "InsurerPartnership"("insurerId");

-- CreateIndex
CREATE UNIQUE INDEX "InsurerPartnership_organizationId_insurerId_key" ON "InsurerPartnership"("organizationId", "insurerId");

-- AddForeignKey
ALTER TABLE "InsurerPartnership" ADD CONSTRAINT "InsurerPartnership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsurerPartnership" ADD CONSTRAINT "InsurerPartnership_insurerId_fkey" FOREIGN KEY ("insurerId") REFERENCES "InsuranceCompany"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "InsurerPartnership"
  ADD CONSTRAINT "InsurerPartnership_date_order_check"
  CHECK ("expiryDate" IS NULL OR "expiryDate" >= "effectiveDate");

INSERT INTO "Permission" ("code", "requiresMfa") VALUES
  ('insurance.companies.read', false),
  ('insurance.companies.write', true),
  ('insurance.partnerships.write', true);
