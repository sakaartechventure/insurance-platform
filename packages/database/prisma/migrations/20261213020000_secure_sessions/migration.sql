-- CreateEnum
CREATE TYPE "MfaPurpose" AS ENUM ('ENROLL', 'VERIFY');

ALTER TABLE "User" ADD COLUMN "mfaRevokedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "browser" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "idleExpiresAt" TIMESTAMP(3),
ADD COLUMN     "mfaFactorId" UUID,
ADD COLUMN     "mfaVerifiedAt" TIMESTAMP(3);

ALTER TABLE "Session" ADD CONSTRAINT "Session_assurance_pair"
CHECK (("mfaFactorId" IS NULL) = ("mfaVerifiedAt" IS NULL));

-- CreateTable
CREATE TABLE "Authenticator" (
    "userId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "lastCounter" INTEGER NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Authenticator_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "MfaChallenge" (
    "sessionId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "purpose" "MfaPurpose" NOT NULL,
    "encryptedSecret" TEXT,
    "factorId" UUID,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MfaChallenge_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "digest" CHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "factorId" UUID NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "RecoveryAuthority" (
    "userId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryAuthority_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccountRecovery" (
    "sessionId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "factorId" UUID NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedById" UUID,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AccountRecovery_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Authenticator_id_key" ON "Authenticator"("id");

-- CreateIndex
CREATE UNIQUE INDEX "MfaChallenge_id_key" ON "MfaChallenge"("id");

-- CreateIndex
CREATE INDEX "RecoveryCode_userId_idx" ON "RecoveryCode"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountRecovery_id_key" ON "AccountRecovery"("id");

-- CreateIndex
CREATE INDEX "AccountRecovery_organizationId_expiresAt_idx" ON "AccountRecovery"("organizationId", "expiresAt");

-- AddForeignKey
ALTER TABLE "Authenticator" ADD CONSTRAINT "Authenticator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MfaChallenge" ADD CONSTRAINT "MfaChallenge_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryAuthority" ADD CONSTRAINT "RecoveryAuthority_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryAuthority" ADD CONSTRAINT "RecoveryAuthority_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRecovery" ADD CONSTRAINT "AccountRecovery_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRecovery" ADD CONSTRAINT "AccountRecovery_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountRecovery" ADD CONSTRAINT "AccountRecovery_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

