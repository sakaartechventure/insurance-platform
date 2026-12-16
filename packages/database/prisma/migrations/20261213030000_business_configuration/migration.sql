CREATE TYPE "ConfigurationScope" AS ENUM ('PLATFORM', 'ORGANIZATION');
CREATE TYPE "ConfigurationReviewState" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'SUPERSEDED', 'PUBLISHED');

CREATE TABLE "BusinessConfiguration" (
    "id" UUID PRIMARY KEY,
    "scope" "ConfigurationScope" NOT NULL,
    "ownerKey" VARCHAR(36) NOT NULL,
    "organizationId" UUID,
    "family" VARCHAR(80) NOT NULL,
    "subject" VARCHAR(80) NOT NULL,
    CONSTRAINT "BusinessConfiguration_owner_check" CHECK (
      ("scope" = 'PLATFORM' AND "organizationId" IS NULL AND "ownerKey" = 'platform') OR
      ("scope" = 'ORGANIZATION' AND "organizationId" IS NOT NULL AND "ownerKey" = "organizationId"::text)
    )
);

CREATE TABLE "ConfigurationVersion" (
    "id" UUID PRIMARY KEY,
    "configurationId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "schemaVersion" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "makerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveFrom" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "replacesVersionId" UUID,
    "previousVersionId" UUID,
    "rollbackSourceId" UUID,
    "state" "ConfigurationReviewState" NOT NULL DEFAULT 'DRAFT',
    "reviewerId" UUID,
    "approvedDigest" CHAR(64),
    "activatedFrom" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "stopAction" VARCHAR(16),
    CONSTRAINT "ConfigurationVersion_review_check" CHECK (
      ("reviewerId" IS NULL OR "reviewerId" <> "makerId") AND
      ("approvedDigest" IS NULL OR ("reviewerId" IS NOT NULL AND "approvedDigest" = "digest")) AND
      ("state" NOT IN ('APPROVED', 'PUBLISHED') OR "approvedDigest" IS NOT NULL)
    ),
    CONSTRAINT "ConfigurationVersion_window_check" CHECK (
      ("effectiveFrom" IS NULL OR "expiresAt" IS NULL OR "effectiveFrom" < "expiresAt") AND
      (("state" = 'PUBLISHED') = ("activatedFrom" IS NOT NULL)) AND
      ("activatedFrom" IS NULL OR "expiresAt" IS NULL OR "activatedFrom" < "expiresAt") AND
      (("stoppedAt" IS NULL AND "stopAction" IS NULL) OR
        ("stoppedAt" IS NOT NULL AND "stopAction" IS NOT NULL AND
          "stopAction" IN ('replaced', 'retire', 'disable') AND "state" = 'PUBLISHED'))
    )
);

CREATE INDEX "BusinessConfiguration_organizationId_idx" ON "BusinessConfiguration"("organizationId");
CREATE UNIQUE INDEX "BusinessConfiguration_ownerKey_family_subject_key" ON "BusinessConfiguration"("ownerKey", "family", "subject");
CREATE INDEX "ConfigurationVersion_configurationId_state_activatedFrom_idx" ON "ConfigurationVersion"("configurationId", "state", "activatedFrom");
CREATE UNIQUE INDEX "ConfigurationVersion_configurationId_number_key" ON "ConfigurationVersion"("configurationId", "number");

ALTER TABLE "BusinessConfiguration" ADD CONSTRAINT "BusinessConfiguration_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ConfigurationVersion" ADD CONSTRAINT "ConfigurationVersion_configurationId_fkey" FOREIGN KEY ("configurationId") REFERENCES "BusinessConfiguration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION guard_configuration_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['state', 'revision', 'reviewerId', 'approvedDigest', 'activatedFrom', 'stoppedAt', 'stopAction'])
      IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['state', 'revision', 'reviewerId', 'approvedDigest', 'activatedFrom', 'stoppedAt', 'stopAction'])
    OR (OLD."activatedFrom" IS NOT NULL AND (
      NEW."activatedFrom" IS DISTINCT FROM OLD."activatedFrom" OR
      NEW."reviewerId" IS DISTINCT FROM OLD."reviewerId" OR
      NEW."approvedDigest" IS DISTINCT FROM OLD."approvedDigest" OR
      (OLD."stoppedAt" IS NOT NULL AND (NEW."stoppedAt" IS NULL OR NEW."stoppedAt" > OLD."stoppedAt"))
    ))
  THEN
    RAISE EXCEPTION 'Configuration version snapshots are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ConfigurationVersion_immutable_snapshot"
BEFORE UPDATE ON "ConfigurationVersion" FOR EACH ROW EXECUTE FUNCTION guard_configuration_snapshot();

INSERT INTO "Permission" ("code", "requiresMfa")
VALUES ('configuration.read', false), ('configuration.draft', false), ('configuration.govern', true);
