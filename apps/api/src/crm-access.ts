import { ForbiddenException } from "@nestjs/common";
import { crmPermissions as permission } from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type { Principal } from "./auth/auth.service";
import { activeSession } from "./auth/auth.service";
import {
  AuthorizationService,
  coversScope,
  currentGrant,
  organizationParents,
} from "./auth/authorization";

export type Tx = Prisma.TransactionClient;
export type CrmContext = { org: string; actor: Principal };

export async function crmAccess(
  tx: Tx,
  auth: AuthorizationService,
  { org, actor }: CrmContext,
) {
  const now = new Date();
  const current = currentGrant(now);
  const assured = await auth.hasFreshAssurance(actor, tx);
  const [grants, parents, memberships] = await Promise.all([
    tx.roleGrant.findMany({
      where: {
        organizationId: org,
        userId: actor.userId,
        ...current,
        user: {
          ...current.user,
          sessions: {
            some: {
              id: actor.sessionId,
              tokenDigest: actor.tokenDigest,
              ...activeSession(now),
            },
          },
        },
        role: { active: true, organization: { active: true } },
      },
      select: {
        roleId: true,
        unitId: true,
        descendants: true,
        role: {
          select: {
            permissions: {
              where: {
                permissionCode: { in: Object.values(permission) },
                ...auth.permissionAssurance(assured),
              },
              select: { permissionCode: true },
            },
          },
        },
      },
    }),
    organizationParents(tx, org),
    tx.membership.findMany({
      where: {
        organizationId: org,
        userId: actor.userId,
        effectiveFrom: { lte: now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
        user: { employee: { organizationId: org, status: "ACTIVE" } },
      },
      select: { unitId: true },
    }),
  ]);
  const eligible = new Set(memberships.map(({ unitId }) => unitId));
  const byPermission = (code: string) =>
    grants.filter(({ role }) =>
      role.permissions.some((item) => item.permissionCode === code),
    );
  const has = (code: string, unitId: string | null) =>
    byPermission(code).some((grant) =>
      coversScope(grant, { unitId, descendants: false }, parents),
    );
  const require = (code: string, unitId: string | null) => {
    if (!has(code, unitId))
      throw new ForbiddenException("CRM permission is unavailable");
  };
  const regular = (row: { unitId: string | null; ownerId: string }) =>
    has(permission.records, row.unitId) ||
    (actor.userId === row.ownerId &&
      eligible.has(row.unitId) &&
      has(permission.assigned, row.unitId));
  const base = () => {
    const records: {
      unitId?: string | null | { in: string[] };
      ownerId?: string;
    }[] = [];
    const units = [...parents.keys()].filter((id) =>
      has(permission.records, id),
    );
    if (units.length) records.push({ unitId: { in: units } });
    if (eligible.has(null) && has(permission.assigned, null))
      records.push({ unitId: null, ownerId: actor.userId });
    const own = [...parents.keys()].filter(
      (id) => eligible.has(id) && has(permission.assigned, id),
    );
    if (own.length)
      records.push({ unitId: { in: own }, ownerId: actor.userId });
    return records;
  };
  const regularPartyWhere = {
    organizationId: org,
    ...(has(permission.records, null) ? {} : { OR: base() }),
  } satisfies Prisma.CrmPartyWhereInput;
  const workWhere: Prisma.CrmWorkWhereInput = regularPartyWhere;
  const partyWhere: Prisma.CrmPartyWhereInput = {
    ...regularPartyWhere,
    OR: regularPartyWhere.OR?.slice(),
  };
  const representation: Prisma.CrmRelationshipWhereInput = {
    granteeId: actor.userId,
    kind: "REPRESENTATIVE",
    scope: "PROFILE_READ",
    validFrom: { lte: now },
    validUntil: { gt: now },
    revokedAt: null,
    relatedParty: {
      status: "ACTIVE",
      OR: [
        ...(eligible.has(null) ? [{ unitId: null }] : []),
        {
          unitId: {
            in: [...eligible].filter((id): id is string => id !== null),
          },
        },
      ],
    },
  };
  if (eligible.size) {
    const all = has(permission.representative, null);
    const units = [...parents.keys()].filter((id) =>
      has(permission.representative, id),
    );
    if (all || units.length)
      partyWhere.OR?.push({
        status: "ACTIVE",
        ...(all ? {} : { unitId: { in: units } }),
        relationships: { some: representation },
      });
  }
  return {
    has,
    assured,
    member: (unitId: string | null) => eligible.has(unitId),
    hasRole: (roleId: string, unitId: string | null) =>
      grants.some(
        (grant) =>
          grant.roleId === roleId &&
          coversScope(grant, { unitId, descendants: false }, parents),
      ),
    require,
    regular,
    operationalScope: has(permission.records, null)
      ? {}
      : {
          OR: [
            {
              unitId: {
                in: [...parents.keys()].filter((id) =>
                  has(permission.records, id),
                ),
              },
            },
            ...[...eligible]
              .filter((id) => has(permission.assigned, id))
              .map((unitId) => ({ unitId, ownerId: actor.userId })),
          ],
        },
    partyWhere,
    workWhere,
    regularPartyWhere,
    discoverable: grants.some(({ role }) =>
      role.permissions.some(
        ({ permissionCode }) =>
          permissionCode === permission.records ||
          permissionCode === permission.assigned ||
          (eligible.size > 0 && permissionCode === permission.representative),
      ),
    ),
    canCreate: (unitId: string | null) =>
      eligible.has(unitId) &&
      has(permission.write, unitId) &&
      (has(permission.records, unitId) || has(permission.assigned, unitId)),
    writable: (row: { unitId: string | null; ownerId: string }) =>
      regular(row) && has(permission.write, row.unitId),
  };
}

export type CrmAccess = Awaited<ReturnType<typeof crmAccess>>;
export type CrmView = { tx: Tx; ctx: CrmContext; access: CrmAccess };
