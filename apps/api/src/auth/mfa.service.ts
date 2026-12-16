import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type { Prisma } from "@insurance/database";
import { generateSecret, verifySync } from "otplib";
import { Database, ENVIRONMENT } from "../infrastructure";
import {
  activeSession,
  assuranceUntil,
  auditSecurity,
  AuthService,
  revokeUserSessions,
  type SessionPrincipal,
} from "./auth.service";
import {
  createSessionToken,
  sessionDigest,
  verifyPassword,
} from "./credentials";
import { currentGrant, productionStepUpPermissions } from "./authorization";

type Session = Awaited<ReturnType<AuthService["current"]>>;
const challengeLifetime = 5 * 60_000;
const recoveryLifetime = 10 * 60_000;

function fresh(session: Session, env: Environment) {
  const until = assuranceUntil(env, session.mfaVerifiedAt);
  return !!(
    session.user.authenticator?.id === session.mfaFactorId &&
    until &&
    until > new Date()
  );
}

function requireFresh(session: Session, env: Environment) {
  if (!fresh(session, env))
    throw new ForbiddenException("Verify your authenticator to continue");
}

@Injectable()
export class MfaService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private key() {
    if (!this.env.MFA_ENCRYPTION_KEY)
      throw new ServiceUnavailableException(
        "Authenticator management is unavailable",
      );
    return Buffer.from(this.env.MFA_ENCRYPTION_KEY, "hex");
  }

  private encrypt(secret: string, userId: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(), nonce);
    cipher.setAAD(Buffer.from(userId));
    const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString(
      "base64url",
    );
  }

  private counter(encrypted: string, userId: string, token: string) {
    const key = this.key();
    try {
      const data = Buffer.from(encrypted, "base64url");
      const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      cipher.setAAD(Buffer.from(userId));
      cipher.setAuthTag(data.subarray(12, 28));
      const secret = Buffer.concat([
        cipher.update(data.subarray(28)),
        cipher.final(),
      ]).toString("utf8");
      const result = verifySync({ secret, token, epochTolerance: [30, 0] });
      return result.valid &&
        "timeStep" in result &&
        typeof result.timeStep === "number"
        ? result.timeStep
        : null;
    } catch {
      throw new ServiceUnavailableException(
        "Authenticator verification is unavailable",
      );
    }
  }

  async status(principal: SessionPrincipal) {
    const session = await this.auth.current(principal);
    const factor = session.user.authenticator;
    const recovery = session.recovery;
    const activeRecovery =
      recovery && !recovery.completedAt && recovery.expiresAt > new Date();
    const authority =
      fresh(session, this.env) &&
      (await this.authority(this.db, session.userId));
    return {
      userId: session.userId,
      email: session.user.email,
      expiresAt: session.expiresAt,
      enrolledAt: factor?.enrolledAt ?? null,
      factorRevoked: session.user.mfaRevokedAt !== null,
      assuranceUntil: fresh(session, this.env)
        ? assuranceUntil(this.env, session.mfaVerifiedAt)
        : null,
      mfaRequired: !!factor && factor.id !== session.mfaFactorId,
      managementAvailable: !!this.env.MFA_ENCRYPTION_KEY,
      recovery: activeRecovery
        ? recovery.approvedById
          ? "approved"
          : "pending"
        : null,
      recoveryId: activeRecovery ? recovery.id : null,
      canApproveRecovery: !!authority,
    };
  }

  private async requirePassword(
    db: Prisma.TransactionClient,
    userId: string,
    password: string,
  ) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (
      !user.passwordHash ||
      !(await verifyPassword(user.passwordHash, password))
    )
      throw new ForbiddenException("Password verification failed");
  }

  private async recoveryOrganization(
    db: Prisma.TransactionClient,
    userId: string,
  ) {
    const now = new Date();
    const [grants, memberships, steward] = await Promise.all([
      db.roleGrant.findMany({
        where: {
          userId,
          ...currentGrant(now),
          role: { active: true, organization: { active: true } },
        },
        select: { organizationId: true },
        distinct: ["organizationId"],
        take: 2,
      }),
      db.membership.findMany({
        where: {
          userId,
          effectiveFrom: { lte: now },
          OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
          organization: { active: true },
        },
        select: { organizationId: true },
        distinct: ["organizationId"],
        take: 2,
      }),
      db.masterStewardGrant.findFirst({
        where: { userId, revokedAt: null, expiresAt: { gt: now } },
        select: { userId: true },
      }),
    ]);
    const organizations = new Set(
      [...grants, ...memberships].map((row) => row.organizationId),
    );
    return !steward && organizations.size === 1
      ? [...organizations][0]
      : undefined;
  }

  private async authority(db: Prisma.TransactionClient, userId: string) {
    const scope = await db.recoveryAuthority.findFirst({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        organization: { active: true },
        user: {
          status: "ACTIVE",
          authenticator: { isNot: null },
          OR: [{ employee: null }, { employee: { status: { not: "LEFT" } } }],
        },
      },
      select: { organizationId: true },
    });
    return scope &&
      scope.organizationId === (await this.recoveryOrganization(db, userId))
      ? scope
      : null;
  }

  private async enrollmentAllowed(
    db: Prisma.TransactionClient,
    session: Session,
  ) {
    const factor = session.user.authenticator;
    if (!factor) {
      if (session.user.mfaRevokedAt)
        throw new ForbiddenException(
          "Contact authorized support to restore authenticator enrollment",
        );
      if (
        this.env.NODE_ENV === "production" &&
        (await db.roleGrant.findFirst({
          where: {
            userId: session.userId,
            ...currentGrant(new Date()),
            role: {
              active: true,
              OR: [
                { protected: true },
                {
                  permissions: {
                    some: {
                      permission: {
                        OR: [
                          { requiresMfa: true },
                          { code: { in: productionStepUpPermissions } },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
          select: { id: true },
        }))
      )
        throw new ForbiddenException(
          "Privileged authenticator enrollment requires authorized provisioning",
        );
      return;
    }
    if (fresh(session, this.env)) return;
    const request = session.recovery;
    if (
      request?.approvedById &&
      !request.completedAt &&
      request.expiresAt > new Date() &&
      request.factorId === factor.id &&
      request.approvedById !== session.userId &&
      (await this.recoveryOrganization(db, session.userId)) ===
        request.organizationId &&
      (await this.authority(db, request.approvedById))?.organizationId ===
        request.organizationId
    )
      return;

    throw new ForbiddenException(
      "Verify your authenticator or obtain independent recovery approval",
    );
  }

  async beginEnrollment(principal: SessionPrincipal, password: string) {
    return this.auth.inSession(principal, async (db, session) => {
      await this.enrollmentAllowed(db, session);
      await this.requirePassword(db, session.userId, password);
      const secret = generateSecret();
      const challenge = await this.challenge(
        db,
        session.id,
        "ENROLL",
        session.user.authenticator?.id ?? null,
        this.encrypt(secret, session.userId),
      );
      await auditSecurity(db, session.userId, "mfa.enrollment-started");
      return { ...challenge, secret };
    });
  }

  async beginVerification(principal: SessionPrincipal) {
    return this.auth.inSession(principal, async (db, session) => {
      this.key();
      if (
        !session.user.authenticator ||
        (session.recovery && !session.recovery.completedAt)
      )
        throw new ForbiddenException(
          "Authenticator verification is unavailable for this session",
        );
      return this.challenge(
        db,
        session.id,
        "VERIFY",
        session.user.authenticator.id,
        null,
      );
    });
  }

  private challenge(
    db: Prisma.TransactionClient,
    sessionId: string,
    purpose: "ENROLL" | "VERIFY",
    factorId: string | null,
    encryptedSecret: string | null,
  ) {
    const values = {
      purpose,
      factorId,
      encryptedSecret,
      id: randomUUID(),
      expiresAt: new Date(Date.now() + challengeLifetime),
    };
    return db.mfaChallenge.upsert({
      where: { sessionId },
      create: { sessionId, ...values },
      update: values,
      select: { id: true, expiresAt: true },
    });
  }

  async complete(
    principal: SessionPrincipal,
    purpose: "ENROLL" | "VERIFY",
    id: string,
    token: string,
  ) {
    const result = await this.auth.inSession(principal, async (db, session) => {
      const challenge = await db.mfaChallenge.findFirst({
        where: { sessionId: session.id, purpose, id },
      });
      if (!challenge) {
        await auditSecurity(db, session.userId, "mfa.verification-rejected");
        return;
      }
      await db.mfaChallenge.delete({ where: { id } });
      const factor = await db.authenticator.findUnique({
        where: { userId: session.userId },
      });
      const encrypted =
        purpose === "ENROLL"
          ? challenge.encryptedSecret
          : factor?.encryptedSecret;
      const counter =
        challenge.expiresAt > new Date() &&
        encrypted &&
        challenge.factorId === (factor?.id ?? null)
          ? this.counter(encrypted, session.userId, token)
          : null;
      if (
        counter === null ||
        (purpose === "VERIFY" && (!factor || counter <= factor.lastCounter))
      ) {
        await auditSecurity(db, session.userId, "mfa.verification-rejected");
        return;
      }

      let factorId = factor?.id;
      let recoveryCodes: string[] | undefined;
      if (purpose === "ENROLL" && challenge.encryptedSecret) {
        await this.enrollmentAllowed(db, session);
        factorId = randomUUID();
        const values = {
          id: factorId,
          encryptedSecret: challenge.encryptedSecret,
          lastCounter: counter,
          enrolledAt: new Date(),
        };
        await db.authenticator.upsert({
          where: { userId: session.userId },
          create: { userId: session.userId, ...values },
          update: values,
        });
        recoveryCodes = await this.issueCodes(db, session.userId, factorId);
        await revokeUserSessions(db, session.userId, session.id);
        if (session.recovery && !session.recovery.completedAt)
          await db.accountRecovery.update({
            where: { sessionId: session.id },
            data: { completedAt: new Date() },
          });
      } else {
        await db.authenticator.update({
          where: { userId: session.userId },
          data: { lastCounter: counter },
        });
      }
      await auditSecurity(
        db,
        session.userId,
        purpose === "VERIFY"
          ? "mfa.verified"
          : session.recovery?.approvedById && !session.recovery.completedAt
            ? "mfa.recovery-completed"
            : factor
              ? "mfa.replaced"
              : "mfa.enrolled",
      );
      return {
        ...(await this.rotate(db, session, factorId ?? null)),
        recoveryCodes,
      };
    });
    if (!result)
      throw new BadRequestException(
        "Invalid or expired verification. Start a new attempt.",
      );
    return result;
  }

  private async rotate(
    db: Prisma.TransactionClient,
    session: Session,
    mfaFactorId: string | null,
  ) {
    const accessToken = createSessionToken();
    await db.session.update({
      where: { id: session.id },
      data: {
        tokenDigest: sessionDigest(accessToken),
        mfaFactorId,
        mfaVerifiedAt: mfaFactorId ? new Date() : null,
      },
    });
    return { accessToken, expiresAt: session.expiresAt.toISOString() };
  }

  private async issueCodes(
    db: Prisma.TransactionClient,
    userId: string,
    factorId: string,
  ) {
    const codes = Array.from({ length: 8 }, () =>
      randomBytes(16).toString("hex"),
    );
    await db.recoveryCode.deleteMany({ where: { userId } });
    await db.recoveryCode.createMany({
      data: codes.map((code) => ({
        userId,
        factorId,
        digest: sessionDigest(code),
      })),
    });
    return codes;
  }

  async regenerate(principal: SessionPrincipal) {
    return this.auth.inSession(principal, async (db, session) => {
      requireFresh(session, this.env);
      const factor = session.user.authenticator;
      if (!factor) throw new ForbiddenException();
      const recoveryCodes = await this.issueCodes(
        db,
        session.userId,
        factor.id,
      );
      await auditSecurity(db, session.userId, "mfa.recovery-codes-regenerated");
      return { recoveryCodes };
    });
  }

  async revokeFactor(principal: SessionPrincipal, password: string) {
    await this.auth.inSession(principal, async (db, session) => {
      requireFresh(session, this.env);
      await this.requirePassword(db, session.userId, password);
      await db.authenticator.delete({ where: { userId: session.userId } });
      await db.user.update({
        where: { id: session.userId },
        data: { mfaRevokedAt: new Date() },
      });
      await db.recoveryCode.deleteMany({ where: { userId: session.userId } });
      await db.mfaChallenge.deleteMany({
        where: { session: { userId: session.userId } },
      });
      await revokeUserSessions(db, session.userId);
      await auditSecurity(db, session.userId, "mfa.revoked");
    });
  }

  async recover(principal: SessionPrincipal, code: string) {
    return this.auth
      .inSession(principal, async (db, session) => {
        const factor = session.user.authenticator;
        const now = new Date();
        const organizationId = await this.recoveryOrganization(
          db,
          session.userId,
        );
        if (
          !factor ||
          session.mfaFactorId ||
          session.recovery ||
          !organizationId
        )
          throw new ForbiddenException(
            "Account recovery is unavailable. Contact authorized support.",
          );
        const authorities = await db.recoveryAuthority.findMany({
          where: {
            organizationId,
            userId: { not: session.userId },
            revokedAt: null,
            expiresAt: { gt: now },
          },
          select: { userId: true },
        });
        let available = false;
        for (const { userId } of authorities) {
          if (await this.authority(db, userId)) {
            available = true;
            break;
          }
        }
        if (!available)
          throw new ForbiddenException(
            "Account recovery is unavailable. Contact authorized support.",
          );
        const consumed = await db.recoveryCode.updateMany({
          where: {
            digest: sessionDigest(code.toLowerCase()),
            factorId: factor.id,
            userId: session.userId,
            consumedAt: null,
          },
          data: { consumedAt: now },
        });
        if (!consumed.count) {
          await auditSecurity(db, session.userId, "mfa.recovery-rejected");
          return null;
        }
        await revokeUserSessions(db, session.userId, session.id);
        await db.mfaChallenge.deleteMany({ where: { sessionId: session.id } });
        await db.accountRecovery.create({
          data: {
            organizationId,
            sessionId: session.id,
            factorId: factor.id,
            expiresAt: new Date(
              Math.min(
                now.getTime() + recoveryLifetime,
                session.expiresAt.getTime(),
              ),
            ),
          },
        });
        await auditSecurity(db, session.userId, "mfa.recovery-requested");
        return this.rotate(db, session, null);
      })
      .then((result) => {
        if (!result)
          throw new ForbiddenException(
            "Account recovery is unavailable. Contact authorized support.",
          );
        return result;
      });
  }

  async pending(principal: SessionPrincipal) {
    const session = await this.auth.current(principal);
    requireFresh(session, this.env);
    const authority = await this.authority(this.db, session.userId);
    if (!authority) throw new ForbiddenException();
    return this.db.accountRecovery.findMany({
      where: {
        organizationId: authority.organizationId,
        expiresAt: { gt: new Date() },
        approvedById: null,
        completedAt: null,
        session: {
          userId: { not: session.userId },
          ...activeSession(new Date()),
        },
      },
      select: { id: true, expiresAt: true },
      orderBy: { expiresAt: "asc" },
      take: 50,
    });
  }

  async approve(principal: SessionPrincipal, id: string) {
    await this.auth.inSession(principal, async (db, session) => {
      requireFresh(session, this.env);
      const authority = await this.authority(db, session.userId);
      if (!authority) throw new ForbiddenException();
      const now = new Date();
      const request = await db.accountRecovery.findFirst({
        where: {
          id,
          organizationId: authority.organizationId,
          expiresAt: { gt: now },
          approvedById: null,
          completedAt: null,
          session: activeSession(now),
        },
        select: {
          session: {
            select: {
              userId: true,
              user: { select: { authenticator: { select: { id: true } } } },
            },
          },
          factorId: true,
        },
      });
      const subject = request?.session.userId;
      if (
        !subject ||
        subject === session.userId ||
        request.session.user.authenticator?.id !== request.factorId ||
        (await this.recoveryOrganization(db, subject)) !==
          authority.organizationId
      )
        throw new ForbiddenException();

      const changed = await db.accountRecovery.updateMany({
        where: {
          id,
          approvedById: null,
          completedAt: null,
          expiresAt: { gt: new Date() },
          session: activeSession(new Date()),
        },
        data: { approvedById: session.userId },
      });
      if (!changed.count) throw new ForbiddenException();
      await auditSecurity(db, session.userId, "mfa.recovery-approved", subject);
    });
  }
}
