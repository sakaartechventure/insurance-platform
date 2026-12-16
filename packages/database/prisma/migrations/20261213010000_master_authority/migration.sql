DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "InsurancePlan" child JOIN "InsurancePlan" parent ON parent.id = child."parentId"
    WHERE child."productId" <> parent."productId" OR parent."parentId" IS NOT NULL OR child.id = parent.id
  ) OR EXISTS (
    SELECT 1 FROM "InsuranceCategory" child JOIN "InsuranceCategory" parent ON parent.id = child."parentId"
    WHERE parent."parentId" IS NOT NULL OR child.id = parent.id
  ) OR EXISTS (
    SELECT 1 FROM "ProductAvailability" a
    JOIN "InsuranceProduct" p ON p.id = a."productId"
    JOIN "InsurerPartnership" s ON s.id = a."partnershipId"
    WHERE p."insurerId" <> s."insurerId"
  ) THEN
    RAISE EXCEPTION 'Invalid catalog associations exist. Review and resolve explicitly before migrating.';
  END IF;
END $$;

ALTER TABLE "InsuranceCompany" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "InsurerPartnership" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "InsuranceCategory" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ProductAvailability" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "insurerId" UUID;

UPDATE "ProductAvailability" AS a SET "insurerId" = p."insurerId"
FROM "InsuranceProduct" p WHERE p.id = a."productId";
ALTER TABLE "ProductAvailability" ALTER COLUMN "insurerId" SET NOT NULL;

CREATE UNIQUE INDEX "InsuranceProduct_id_insurerId_key" ON "InsuranceProduct"("id", "insurerId");
CREATE UNIQUE INDEX "InsurerPartnership_id_insurerId_key" ON "InsurerPartnership"("id", "insurerId");
CREATE UNIQUE INDEX "InsurancePlan_id_productId_key" ON "InsurancePlan"("id", "productId");

ALTER TABLE "InsurancePlan" DROP CONSTRAINT "InsurancePlan_parentId_fkey",
  ADD CONSTRAINT "InsurancePlan_parentId_productId_fkey" FOREIGN KEY ("parentId", "productId")
    REFERENCES "InsurancePlan"("id", "productId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InsurancePlan_not_own_parent" CHECK (id <> "parentId");
ALTER TABLE "InsuranceCategory" ADD CONSTRAINT "InsuranceCategory_not_own_parent" CHECK (id <> "parentId");

ALTER TABLE "ProductAvailability" DROP CONSTRAINT "ProductAvailability_productId_fkey",
  DROP CONSTRAINT "ProductAvailability_partnershipId_fkey",
  ADD CONSTRAINT "ProductAvailability_productId_insurerId_fkey" FOREIGN KEY ("productId", "insurerId")
    REFERENCES "InsuranceProduct"("id", "insurerId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductAvailability_partnershipId_insurerId_fkey" FOREIGN KEY ("partnershipId", "insurerId")
    REFERENCES "InsurerPartnership"("id", "insurerId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MasterStewardGrant" (
  "userId" UUID NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "MasterStewardGrant_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "MasterStewardGrant_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
