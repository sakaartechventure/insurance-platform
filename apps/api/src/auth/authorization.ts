import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { Database, ENVIRONMENT } from "../infrastructure";
import type { Prisma } from "@insurance/database";
import type { Environment } from "@insurance/config";
import {
  employeePermissions,
  insurerPermissions,
  platformMasterWrite,
  rolePermissions,
} from "@insurance/contracts";
import type { Principal } from "./auth.service";
import { activeSession, sessionAssurance } from "./auth.service";
import type { ResourceScope } from "./resource-scope";

export type GrantScope = { unitId: string | null; descendants: boolean };
type Scope = { organizationId: string; unitId?: string };

export const productionStepUpPermissions = [
  employeePermissions.accounts,
  rolePermissions.write,
  rolePermissions.grants,
  insurerPermissions.partnershipWrite,
];

export function coversScope(
  source: GrantScope,
  target: GrantScope,
  parents: ReadonlyMap<string, string | null>,
) {
  if (source.unitId === null) return true;
  if (target.unitId === null) return false;
  if (!source.descendants)
    return !target.descendants && source.unitId === target.unitId;
  const visited = new Set<string>();
  for (
    let unit: string | null = target.unitId;
    unit && !visited.has(unit);
    unit = parents.get(unit) ?? null
  ) {
    if (unit === source.unitId) return true;
    visited.add(unit);
  }
  return false;
}

export async function organizationParents(
  db: Prisma.TransactionClient,
  organizationId: string,
) {
  const units = await db.orgUnit.findMany({
    where: { organizationId },
    select: { id: true, parentId: true },
  });
  return new Map(units.map(({ id, parentId }) => [id, parentId]));
}

export const currentGrant = (now: Date) => ({
  effectiveFrom: { lte: now },
  OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
  user: {
    status: "ACTIVE" as const,
    OR: [
      { employee: null },
      { employee: { status: { not: "LEFT" as const } } },
    ],
  },
});

@Injectable()
export class AuthorizationService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {}

  async canStewardMasters(
    principal: Principal,
    db: Prisma.TransactionClient = this.db,
  ) {
    const url = new URL(this.env.DATABASE_URL);
    if (
      this.env.PROVIDER_ENVIRONMENT !== "MOCK" ||
      !["development", "test"].includes(this.env.NODE_ENV) ||
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !["/insurance_dev", "/insurance_test"].includes(url.pathname)
    )
      return false;
    const now = new Date();
    if (!(await sessionAssurance(db, this.env, principal))) return false;
    return !!(await db.masterStewardGrant.findFirst({
      where: {
        userId: principal.userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: {
          email: { endsWith: "@example.invalid" },
          status: "ACTIVE",
          sessions: {
            some: {
              id: principal.sessionId,
              tokenDigest: principal.tokenDigest,
              ...activeSession(now),
            },
          },
        },
      },
      select: { userId: true },
    }));
  }

  async requireMasterSteward(
    principal: Principal,
    db: Prisma.TransactionClient,
  ) {
    if (!(await this.canStewardMasters(principal, db)))
      throw new ForbiddenException(
        "Shared insurance masters require an active platform stewardship grant",
      );
  }

  async requireResourcePermission(
    principal: Principal,
    permission: string,
    resource: ResourceScope,
    db: Prisma.TransactionClient = this.db,
  ) {
    // H1 uses one operating organization per provisional tenant.
    switch (resource.kind) {
      case "tenant":
        return this.requirePermission(
          principal,
          permission,
          { organizationId: resource.tenantId },
          db,
        );
      case "organization":
        return this.requirePermission(principal, permission, resource, db);
      case "unit":
        await this.requirePermission(principal, permission, resource, db);
        if (
          !(await db.orgUnit.findUnique({
            where: {
              organizationId_id: {
                organizationId: resource.organizationId,
                id: resource.unitId,
              },
            },
            select: { id: true },
          }))
        )
          throw new ForbiddenException(
            "Unit is outside the authorized organization",
          );
        return;
      default:
        throw new ForbiddenException("Resource policy is unavailable");
    }
  }

  async requirePermission(
    principal: Principal,
    permissionCode: string,
    scope: Scope,
    db: Prisma.TransactionClient = this.db,
  ) {
    if (
      [platformMasterWrite, insurerPermissions.masterWrite].includes(
        permissionCode,
      )
    )
      throw new ForbiddenException(
        "Platform authority cannot be granted by an organization role",
      );
    const assured = await this.hasFreshAssurance(principal, db);
    const now = new Date();
    const current = currentGrant(now);
    const grants = await db.roleGrant.findMany({
      where: {
        userId: principal.userId,
        organizationId: scope.organizationId,
        ...current,
        user: principal.tokenDigest
          ? {
              ...current.user,
              sessions: {
                some: {
                  id: principal.sessionId,
                  tokenDigest: principal.tokenDigest,
                  ...activeSession(now),
                },
              },
            }
          : current.user,
        AND: [
          {
            OR: scope.unitId
              ? [
                  { unitId: null },
                  { unitId: scope.unitId },
                  { descendants: true },
                ]
              : [{ unitId: null }],
          },
        ],
        role: {
          active: true,
          permissions: {
            some: {
              permissionCode,
              ...this.permissionAssurance(assured),
            },
          },
        },
      },
      select: { unitId: true, descendants: true },
    });
    const target = { unitId: scope.unitId ?? null, descendants: false };
    const noParents = new Map<string, string | null>();
    if (grants.some((grant) => coversScope(grant, target, noParents))) return;
    if (scope.unitId && grants.some((grant) => grant.descendants)) {
      const parents = await organizationParents(db, scope.organizationId);
      if (grants.some((grant) => coversScope(grant, target, parents))) return;
    }
    throw new ForbiddenException();
  }

  hasFreshAssurance(
    principal: Principal,
    db: Prisma.TransactionClient = this.db,
  ) {
    return sessionAssurance(db, this.env, principal);
  }

  permissionAssurance(assured: boolean): Prisma.RolePermissionWhereInput {
    return assured
      ? {}
      : {
          permission: {
            requiresMfa: false,
            ...(this.env?.NODE_ENV === "production"
              ? { code: { notIn: productionStepUpPermissions } }
              : {}),
          },
        };
  }
}
