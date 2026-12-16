-- Restore the assurance requirement established by the insurance-company migration.
UPDATE "Permission"
SET "requiresMfa" = true
WHERE "code" = 'insurance.partnerships.write' AND "requiresMfa" = false;
