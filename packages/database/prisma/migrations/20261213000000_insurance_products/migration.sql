-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'INACTIVE', 'DISCONTINUED');

-- CreateTable
CREATE TABLE "InsuranceCategory" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "parentId" UUID,

    CONSTRAINT "InsuranceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsuranceProduct" (
    "id" UUID NOT NULL,
    "insurerId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "externalCode" VARCHAR(100),
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "classification" VARCHAR(100),
    "status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "effectiveDate" DATE NOT NULL,
    "expiryDate" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "InsuranceProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InsurancePlan" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "parentId" UUID,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "InsurancePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductVersion" (
    "productId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductVersion_pkey" PRIMARY KEY ("productId","version")
);

-- CreateTable
CREATE TABLE "ProductAvailability" (
    "productId" UUID NOT NULL,
    "partnershipId" UUID NOT NULL,
    "channels" JSONB NOT NULL,
    "newSalesEnabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ProductAvailability_pkey" PRIMARY KEY ("productId","partnershipId")
);

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceCategory_code_key" ON "InsuranceCategory"("code");

-- CreateIndex
CREATE INDEX "InsuranceCategory_parentId_idx" ON "InsuranceCategory"("parentId");

-- CreateIndex
CREATE INDEX "InsuranceProduct_categoryId_idx" ON "InsuranceProduct"("categoryId");

-- CreateIndex
CREATE INDEX "InsuranceProduct_name_id_idx" ON "InsuranceProduct"("name", "id");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceProduct_insurerId_code_key" ON "InsuranceProduct"("insurerId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "InsuranceProduct_insurerId_externalCode_key" ON "InsuranceProduct"("insurerId", "externalCode");

-- CreateIndex
CREATE INDEX "InsurancePlan_parentId_idx" ON "InsurancePlan"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "InsurancePlan_productId_code_key" ON "InsurancePlan"("productId", "code");

-- CreateIndex
CREATE INDEX "ProductAvailability_partnershipId_idx" ON "ProductAvailability"("partnershipId");

-- AddForeignKey
ALTER TABLE "InsuranceCategory" ADD CONSTRAINT "InsuranceCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "InsuranceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceProduct" ADD CONSTRAINT "InsuranceProduct_insurerId_fkey" FOREIGN KEY ("insurerId") REFERENCES "InsuranceCompany"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsuranceProduct" ADD CONSTRAINT "InsuranceProduct_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "InsuranceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsurancePlan" ADD CONSTRAINT "InsurancePlan_productId_fkey" FOREIGN KEY ("productId") REFERENCES "InsuranceProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InsurancePlan" ADD CONSTRAINT "InsurancePlan_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "InsurancePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductVersion" ADD CONSTRAINT "ProductVersion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "InsuranceProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductAvailability" ADD CONSTRAINT "ProductAvailability_productId_fkey" FOREIGN KEY ("productId") REFERENCES "InsuranceProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductAvailability" ADD CONSTRAINT "ProductAvailability_partnershipId_fkey" FOREIGN KEY ("partnershipId") REFERENCES "InsurerPartnership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "InsuranceProduct" ADD CONSTRAINT "InsuranceProduct_date_order_check"
  CHECK ("expiryDate" IS NULL OR "expiryDate" >= "effectiveDate");
