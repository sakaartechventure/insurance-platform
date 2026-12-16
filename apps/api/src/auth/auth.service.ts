import { Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type { Prisma } from "@insurance/database";
import { Database, ENVIRONMENT } from "../infrastructure";
import {
  createSessionToken,
  hashPassword,
  sessionDigest,
  verifyPassword,
} from "./credentials";

export type Principal = {
  sessionId: string;
  userId: string;
  tokenDigest?: string;
  correlationId?: string;
};
export type SessionPrincipal = Principal & { tokenDigest: string };

const accountIsActive = {
  status: "ACTIVE",
  OR: [{ employee: null }, { employee: { status: { not: "LEFT" } } }],
} satisfies Prisma.UserWhereInput;

export const activeSession = (
  now: Date,
  customerAccountId: string | null = null,
) =>
  ({
    customerAccountId,
    revokedAt: null,
    expiresAt: { gt: now },
    OR: [{ idleExpiresAt: null }, { idleExpiresAt: { gt: now } }],
    user: accountIsActive,
  }) satisfies Prisma.SessionWhereInput;

const sessionUser = {
  select: {
    email: true,
    mfaRevokedAt: true,
    authenticator: { select: { id: true, enrolledAt: true } },
  },
} as const;

export function auditSecurity(
  db: Prisma.TransactionClient,
  userId: string,
  action: string,
  targetId?: string,
  correlationId?: string,
) {
  return db.auditEvent.create({
    data: { actorId: userId, action, targetId, correlationId },
  });
}

export function revokeUserSessions(
  db: Prisma.TransactionClient,
  userId: string,
  except?: string,
) {
  return db.session.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(except ? { id: { not: except } } : {}),
    },
    data: { revokedAt: new Date() },
  });
}

export function lockUser(db: Prisma.TransactionClient, userId: string) {
  return db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
}

export function assuranceUntil(env: Environment, verifiedAt: Date | null) {
  return (
    verifiedAt &&
    new Date(verifiedAt.getTime() + env.MFA_FRESH_MINUTES * 60_000)
  );
}

export async function sessionAssurance(
  db: Prisma.TransactionClient,
  env: Environment,
  principal: Principal,
) {
  if (!principal.tokenDigest) return false;
  const now = new Date();
  const session = await db.session.findFirst({
    where: {
      id: principal.sessionId,
      userId: principal.userId,
      tokenDigest: principal.tokenDigest,
      ...activeSession(now),
    },
    include: { user: sessionUser },
  });
  const factor = session?.user.authenticator;
  const until = session && assuranceUntil(env, session.mfaVerifiedAt);
  return !!(
    factor &&
    session.mfaFactorId === factor.id &&
    until &&
    until > now
  );
}

@Injectable()
export class AuthService {
  private readonly dummyHash = hashPassword(createSessionToken());

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {}

  async login(
    email: string,
    password: string,
    browser = false,
    previousToken?: string,
    crmBrowser = false,
    customerOrganizationId?: string,
  ) {
    const user = await this.db.user.findUnique({ where: { email } });
    const matches = await verifyPassword(
      user?.passwordHash ?? (await this.dummyHash),
      password,
    );
    if (!matches || !user?.passwordHash) {
      await this.recordLoginFailure();
      throw new UnauthorizedException("Invalid credentials");
    }

    const accessToken = createSessionToken();
    const credentials = await this.db.$transaction(async (db) => {
      await lockUser(db, user.id);
      const current = await db.user.findFirst({
        where: {
          id: user.id,
          passwordHash: user.passwordHash,
          ...accountIsActive,
        },
        include: { authenticator: { select: { id: true } } },
      });
      if (!current) return null;
      const customer = await db.customerAccount.findUnique({
        where: { userId: user.id },
        select: { id: true, active: true, organizationId: true },
      });
      if (customerOrganizationId) {
        if (
          !customer?.active ||
          customer.organizationId !== customerOrganizationId ||
          !email.endsWith("@example.invalid") ||
          current.authenticator
        )
          return null;
      } else if (customer) return null;
      const customerAccountId = customer?.id ?? null;
      const now = Date.now();
      const expiresAt = new Date(now + this.env.SESSION_TTL_MINUTES * 60_000);
      if (browser && previousToken?.match(/^[A-Za-z0-9_-]{43}$/)) {
        await db.session.updateMany({
          where: {
            browser,
            crmBrowser,
            customerAccountId,
            tokenDigest: sessionDigest(previousToken),
            userId: user.id,
            revokedAt: null,
          },
          data: { revokedAt: new Date(now) },
        });
      }
      const session = await db.session.create({
        data: {
          userId: user.id,
          tokenDigest: sessionDigest(accessToken),
          expiresAt,
          idleExpiresAt: new Date(
            Math.min(
              expiresAt.getTime(),
              now + this.env.SESSION_IDLE_MINUTES * 60_000,
            ),
          ),
          browser,
          crmBrowser,
          customerAccountId,
        },
      });
      await auditSecurity(
        db,
        user.id,
        customerAccountId ? "customer.session.created" : "session.created",
        session.id,
      );
      return {
        accessToken,
        expiresAt: expiresAt.toISOString(),
        mfaRequired: !!current.authenticator,
      };
    });
    if (!credentials) {
      await this.recordLoginFailure();
      throw new UnauthorizedException("Invalid credentials");
    }
    return credentials;
  }

  private recordLoginFailure() {
    return this.db.auditEvent.create({
      data: { action: "session.login-rejected" },
    });
  }

  async authenticate(
    authorization: string | undefined,
    browser = false,
    crmBrowser = false,
    customerAccountId: string | null = null,
  ) {
    const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
    if (!token) throw new UnauthorizedException();
    const tokenDigest = sessionDigest(token);
    const now = new Date();
    const session = await this.db.session.findFirst({
      where: {
        tokenDigest,
        browser,
        crmBrowser,
        ...activeSession(now, customerAccountId),
      },
      include: { user: sessionUser },
    });
    if (!session) throw new UnauthorizedException();

    const nextIdleExpiry = Math.min(
      session.expiresAt.getTime(),
      now.getTime() + this.env.SESSION_IDLE_MINUTES * 60_000,
    );
    // At most one activity write per minute. Legacy bearer rows retain their
    // original absolute expiry and acquire an idle deadline on first use.
    if (
      !session.idleExpiresAt ||
      session.idleExpiresAt.getTime() + 60_000 <= nextIdleExpiry
    ) {
      const { count } = await this.db.session.updateMany({
        where: {
          id: session.id,
          tokenDigest,
          ...activeSession(now, customerAccountId),
          idleExpiresAt: session.idleExpiresAt,
        },
        data: { idleExpiresAt: new Date(nextIdleExpiry) },
      });
      if (
        !count &&
        !(await this.db.session.findFirst({
          where: {
            id: session.id,
            tokenDigest,
            ...activeSession(new Date(), customerAccountId),
          },
          select: { id: true },
        }))
      )
        throw new UnauthorizedException();
    }
    return {
      userId: session.userId,
      sessionId: session.id,
      tokenDigest,
      mfaRequired:
        !!session.user.authenticator &&
        session.user.authenticator.id !== session.mfaFactorId,
    };
  }

  async current(
    principal: SessionPrincipal,
    db: Prisma.TransactionClient = this.db,
  ) {
    const session = await db.session.findFirst({
      where: {
        id: principal.sessionId,
        userId: principal.userId,
        tokenDigest: principal.tokenDigest,
        ...activeSession(new Date()),
      },
      include: { user: sessionUser, recovery: true },
    });
    if (!session) throw new UnauthorizedException();
    return session;
  }

  async inSession<T>(
    principal: SessionPrincipal,
    run: (
      db: Prisma.TransactionClient,
      session: Awaited<ReturnType<AuthService["current"]>>,
    ) => Promise<T>,
  ) {
    return this.db.$transaction(async (db) => {
      await lockUser(db, principal.userId);
      return run(db, await this.current(principal, db));
    });
  }

  async sessions(principal: SessionPrincipal) {
    const rows = await this.db.session.findMany({
      where: { userId: principal.userId, ...activeSession(new Date()) },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        idleExpiresAt: true,
        browser: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(({ browser, ...row }) => ({
      ...row,
      current: row.id === principal.sessionId,
      type: browser ? "Browser" : "API",
    }));
  }

  async logout(
    principal: SessionPrincipal,
    target: string | "all" = principal.sessionId,
  ) {
    await this.inSession(principal, async (db) => {
      if (target === "all") {
        await revokeUserSessions(db, principal.userId);
        await auditSecurity(db, principal.userId, "session.revoked-all");
        return;
      }
      const changed = await db.session.updateMany({
        where: {
          id: target,
          userId: principal.userId,
          customerAccountId: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      if (changed.count)
        await auditSecurity(db, principal.userId, "session.revoked", target);
    });
  }
}
