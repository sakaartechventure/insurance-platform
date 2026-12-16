import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  employeePermissions,
  organizationPermissions,
  organizationReadPermission,
  rolePermissions,
  configurationPermissions,
  foundationPermissions,
  crmPermissions,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type {
  grantInput,
  grantList,
  roleInput,
  roleList,
} from "@insurance/validation";
import { Database } from "./infrastructure";
import { OrganizationManagement } from "./organization-management";
import {
  AuthorizationService,
  coversScope,
  currentGrant,
  organizationParents,
  type GrantScope,
} from "./auth/authorization";
import type { Principal } from "./auth/auth.service";
import { revokeUserSessions } from "./auth/auth.service";

type Input<T> = T extends { _output: infer U } ? U : never;
const groups = [
  {
    name: "Organization",
    codes: [
      organizationReadPermission,
      ...Object.values(organizationPermissions),
    ],
  },
  { name: "Employees", codes: Object.values(employeePermissions) },
  { name: "Access administration", codes: Object.values(rolePermissions) },
  {
    name: "Business configuration",
    codes: Object.values(configurationPermissions),
  },
  {
    name: "Privacy, documents and audit",
    codes: Object.values(foundationPermissions),
  },
  { name: "Employee CRM", codes: Object.values(crmPermissions) },
];
const installed = new Set<string>(groups.flatMap(({ codes }) => codes));
const privileged = new Set<string>([
  ...Object.values(rolePermissions),
  configurationPermissions.govern,
  foundationPermissions.auditReview,
  foundationPermissions.documentHold,
]);
const unitAware = new Set<string>([
  organizationPermissions.unitsRead,
  organizationPermissions.unitsWrite,
  ...Object.values(crmPermissions),
]);
const companyScope: GrantScope = { unitId: null, descendants: false };
const liveOrScheduled = (): Prisma.RoleGrantWhereInput => ({
  OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date() } }],
});
const permissions = {
  permissions: { select: { permissionCode: true } },
} as const;
const personFields = { id: true, email: true, status: true } as const;

@Injectable()
export class Roles {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
    @Inject(OrganizationManagement)
    private readonly organization: OrganizationManagement,
  ) {}

  private async audit(
    tx: Prisma.TransactionClient,
    actor: Principal,
    organizationId: string,
    targetId: string,
    action: string,
    details: Prisma.InputJsonObject,
  ) {
    await tx.auditEvent.create({
      data: {
        actorId: actor.userId,
        organizationId,
        targetId,
        action: "roles." + action,
        details,
      },
    });
  }

  private async loadRole(
    tx: Prisma.TransactionClient,
    organizationId: string,
    roleId: string,
  ) {
    const role = await tx.role.findUnique({
      where: { organizationId_id: { organizationId, id: roleId } },
      include: permissions,
    });
    if (!role) throw new NotFoundException("Role not found");
    return role;
  }

  private editable(role: {
    protected: boolean;
    permissions: { permissionCode: string }[];
  }) {
    if (
      role.protected ||
      role.permissions.some(({ permissionCode }) =>
        privileged.has(permissionCode),
      )
    )
      throw new ForbiddenException(
        "Protected access requires separate administrative review",
      );
  }

  private async validateDelegation(
    tx: Prisma.TransactionClient,
    actor: Principal,
    organizationId: string,
    codes: string[],
    target: GrantScope,
  ) {
    if (codes.some((code) => !installed.has(code) || privileged.has(code)))
      throw new ForbiddenException(
        "The role contains permissions that cannot be delegated",
      );
    if (target.unitId && codes.some((code) => !unitAware.has(code)))
      throw new BadRequestException(
        "This role contains company-wide permissions",
      );
    if (!codes.length) return;
    const parents = target.unitId
      ? await organizationParents(tx, organizationId)
      : new Map<string, string | null>();
    const grants = await tx.roleGrant.findMany({
      where: {
        organizationId,
        userId: actor.userId,
        ...currentGrant(new Date()),
        role: { active: true },
      },
      select: {
        unitId: true,
        descendants: true,
        role: {
          select: {
            permissions: {
              where: { permission: { requiresMfa: false } },
              select: { permissionCode: true },
            },
          },
        },
      },
    });
    const transferable = new Set(
      grants
        .filter((grant) => coversScope(grant, target, parents))
        .flatMap((grant) =>
          grant.role.permissions.map(({ permissionCode }) => permissionCode),
        ),
    );
    if (codes.some((code) => !transferable.has(code)))
      throw new ForbiddenException(
        "Your effective permissions do not cover this delegation",
      );
  }

  async catalog(actor: Principal, organizationId: string) {
    await this.auth.requirePermission(actor, rolePermissions.read, {
      organizationId,
    });
    const rows = await this.db.permission.findMany({
      where: { code: { in: [...installed] } },
    });
    const assurance = new Map(rows.map((row) => [row.code, row.requiresMfa]));
    const allowed = await this.db.roleGrant.findMany({
      where: {
        organizationId,
        userId: actor.userId,
        unitId: null,
        ...currentGrant(new Date()),
        role: { active: true },
      },
      select: {
        role: { select: { permissions: { select: { permissionCode: true } } } },
      },
    });
    const companyPermissions = new Set(
      allowed.flatMap((grant) =>
        grant.role.permissions.map((row) => row.permissionCode),
      ),
    );
    return groups.map(({ name, codes }) => ({
      name,
      permissions: codes.map((code) => ({
        code,
        configured: assurance.has(code),
        requiresMfa: assurance.get(code) ?? true,
        selectable:
          !privileged.has(code) &&
          assurance.get(code) === false &&
          companyPermissions.has(code),
        unitAware: unitAware.has(code),
      })),
    }));
  }

  async list(
    actor: Principal,
    organizationId: string,
    query: Input<typeof roleList>,
  ) {
    await this.auth.requirePermission(actor, rolePermissions.read, {
      organizationId,
    });
    const { page, size, status, search } = query;
    const where: Prisma.RoleWhereInput = {
      organizationId,
      active: status ? status === "active" : undefined,
      OR: search
        ? [
            { name: { contains: search, mode: "insensitive" } },
            { code: { contains: search, mode: "insensitive" } },
          ]
        : undefined,
    };
    const [items, total] = await this.db.$transaction([
      this.db.role.findMany({
        where,
        include: permissions,
        skip: (page - 1) * size,
        take: size,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.db.role.count({ where }),
    ]);
    return { items, total, page, size };
  }

  async role(actor: Principal, organizationId: string, id: string) {
    await this.auth.requirePermission(actor, rolePermissions.read, {
      organizationId,
    });
    return this.loadRole(this.db, organizationId, id);
  }

  async save(
    actor: Principal,
    organizationId: string,
    input: Input<typeof roleInput>,
    id?: string,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        rolePermissions.write,
        { organizationId },
        tx,
      );
      const old = id ? await this.loadRole(tx, organizationId, id) : undefined;
      if (old) {
        this.editable(old);
        await this.assertNotOwnRole(tx, actor, organizationId, old.id);
      }
      const previous = old?.permissions.map((row) => row.permissionCode) ?? [];
      await this.validateDelegation(
        tx,
        actor,
        organizationId,
        [...new Set([...input.permissions, ...previous])],
        companyScope,
      );
      if (
        old &&
        input.permissions.some((code) => !unitAware.has(code)) &&
        (await tx.roleGrant.findFirst({
          where: {
            organizationId,
            roleId: old.id,
            unitId: { not: null },
            ...liveOrScheduled(),
          },
          select: { id: true },
        }))
      )
        throw new ConflictException(
          "End scoped assignments before adding company-wide permissions",
        );
      const data = { name: input.name, code: input.code };
      const role = old
        ? await tx.role.update({
            where: { id: old.id },
            data: {
              ...data,
              permissions: {
                deleteMany: {},
                create: input.permissions.map((permissionCode) => ({
                  permissionCode,
                })),
              },
            },
          })
        : await tx.role.create({
            data: {
              ...data,
              organizationId,
              permissions: {
                create: input.permissions.map((permissionCode) => ({
                  permissionCode,
                })),
              },
            },
          });
      if (
        old &&
        (input.permissions.length !== previous.length ||
          input.permissions.some((code) => !previous.includes(code)))
      ) {
        await tx.session.updateMany({
          where: {
            revokedAt: null,
            user: {
              grants: {
                some: {
                  organizationId,
                  roleId: old.id,
                  ...liveOrScheduled(),
                },
              },
            },
          },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit(
        tx,
        actor,
        organizationId,
        role.id,
        old ? "updated" : "created",
        {
          previous,
          permissions: input.permissions,
          code: input.code,
          name: input.name,
          previousName: old?.name ?? null,
          previousCode: old?.code ?? null,
        },
      );
      return { id: role.id };
    });
  }

  private async assertNotOwnRole(
    tx: Prisma.TransactionClient,
    actor: Principal,
    organizationId: string,
    roleId: string,
  ) {
    if (
      await tx.roleGrant.findFirst({
        where: {
          organizationId,
          roleId,
          userId: actor.userId,
          ...liveOrScheduled(),
        },
        select: { id: true },
      })
    )
      throw new ForbiddenException(
        "You cannot change a role assigned to your account",
      );
  }

  async status(
    actor: Principal,
    organizationId: string,
    id: string,
    active: boolean,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        rolePermissions.write,
        { organizationId },
        tx,
      );
      const role = await this.loadRole(tx, organizationId, id);
      this.editable(role);
      await this.assertNotOwnRole(tx, actor, organizationId, id);
      await this.validateDelegation(
        tx,
        actor,
        organizationId,
        role.permissions.map((row) => row.permissionCode),
        companyScope,
      );
      if (
        !active &&
        (await tx.roleGrant.findFirst({
          where: { organizationId, roleId: id, ...liveOrScheduled() },
          select: { id: true },
        }))
      )
        throw new ConflictException(
          "Revoke current or scheduled grants before deactivating the role",
        );
      if (role.active === active) return { id };
      await tx.role.update({ where: { id }, data: { active } });
      await this.audit(
        tx,
        actor,
        organizationId,
        id,
        active ? "activated" : "deactivated",
        { active },
      );
      return { id };
    });
  }

  private affiliation(organizationId: string): Prisma.UserWhereInput {
    return {
      OR: [
        { employee: { organizationId } },
        { memberships: { some: { organizationId } } },
        { grants: { some: { organizationId } } },
      ],
    };
  }

  async options(actor: Principal, organizationId: string, search: string) {
    await this.auth.requirePermission(actor, rolePermissions.read, {
      organizationId,
    });
    const [users, units] = await Promise.all([
      this.db.user.findMany({
        where: {
          ...this.affiliation(organizationId),
          email: search ? { contains: search, mode: "insensitive" } : undefined,
        },
        select: personFields,
        take: 30,
        orderBy: [{ email: "asc" }, { id: "asc" }],
      }),
      this.db.orgUnit.findMany({
        where: { organizationId, active: true },
        select: { id: true, code: true, name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    ]);
    return { users, units };
  }

  async grants(
    actor: Principal,
    organizationId: string,
    query: Input<typeof grantList>,
  ) {
    await this.auth.requirePermission(actor, rolePermissions.read, {
      organizationId,
    });
    const { page, size, search, state, userId } = query;
    const now = new Date();
    const where: Prisma.RoleGrantWhereInput = {
      organizationId,
      userId,
      effectiveUntil: state === "history" ? { lte: now } : undefined,
      AND: [
        state === "active"
          ? { OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }
          : {},
        search
          ? {
              OR: [
                { user: { email: { contains: search, mode: "insensitive" } } },
                { role: { name: { contains: search, mode: "insensitive" } } },
              ],
            }
          : {},
      ],
    };
    const [items, total] = await this.db.$transaction([
      this.db.roleGrant.findMany({
        where,
        skip: (page - 1) * size,
        take: size,
        orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
        include: {
          user: { select: personFields },
          role: {
            select: {
              name: true,
              protected: true,
              active: true,
              ...permissions,
            },
          },
          unit: { select: { id: true, name: true, code: true } },
        },
      }),
      this.db.roleGrant.count({ where }),
    ]);
    return {
      items: items.map(({ role, ...item }) => ({
        ...item,
        role: {
          name: role.name,
          active: role.active,
          protected:
            role.protected ||
            role.permissions.some((row) => privileged.has(row.permissionCode)),
        },
      })),
      total,
      page,
      size,
    };
  }

  async grant(
    actor: Principal,
    organizationId: string,
    input: Input<typeof grantInput>,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        rolePermissions.grants,
        { organizationId },
        tx,
      );
      if (actor.userId === input.userId)
        throw new ForbiddenException("You cannot assign access to yourself");
      const role = await this.loadRole(tx, organizationId, input.roleId);
      this.editable(role);
      if (!role.active)
        throw new ConflictException("Activate the role before assigning it");
      const target = {
        unitId: input.unitId,
        descendants: input.scope === "descendants",
      };
      const now = new Date();
      const current = {
        effectiveFrom: { lte: now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
      };
      if (
        !(await tx.user.findFirst({
          where: {
            id: input.userId,
            status: "ACTIVE",
            OR: [
              { employee: { organizationId, status: { not: "LEFT" } } },
              { memberships: { some: { organizationId, ...current } } },
              {
                grants: {
                  some: { organizationId, ...current, role: { active: true } },
                },
              },
            ],
          },
          select: { id: true },
        }))
      )
        throw new BadRequestException(
          "Select an active user affiliated with this organization",
        );
      if (
        target.unitId &&
        !(await tx.orgUnit.findFirst({
          where: { organizationId, id: target.unitId, active: true },
          select: { id: true },
        }))
      )
        throw new BadRequestException(
          "Select an active unit in this organization",
        );
      const codes = role.permissions.map((row) => row.permissionCode);
      if (!codes.length)
        throw new ConflictException(
          "Add permissions before assigning the role",
        );
      await this.validateDelegation(tx, actor, organizationId, codes, target);
      const where = {
        organizationId,
        roleId: role.id,
        userId: input.userId,
        ...target,
      };
      if (
        await tx.roleGrant.findFirst({
          where: { ...where, ...liveOrScheduled() },
          select: { id: true },
        })
      )
        throw new ConflictException("That assignment already exists");
      const grant = await tx.roleGrant.create({
        data: where,
        select: { id: true },
      });
      await revokeUserSessions(tx, input.userId);
      await this.audit(tx, actor, organizationId, grant.id, "grant.created", {
        ...where,
        permissions: codes,
      });
      return grant;
    });
  }

  async revoke(actor: Principal, organizationId: string, id: string) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        rolePermissions.grants,
        { organizationId },
        tx,
      );
      const grant = await tx.roleGrant.findFirst({
        where: { id, organizationId },
        include: { role: { include: permissions } },
      });
      if (!grant) throw new NotFoundException("Assignment not found");
      this.editable(grant.role);
      if (actor.userId === grant.userId)
        throw new ForbiddenException("You cannot change your own access");
      const codes = grant.role.permissions.map((row) => row.permissionCode);
      await this.validateDelegation(tx, actor, organizationId, codes, grant);
      const now = new Date();
      if (grant.effectiveUntil && grant.effectiveUntil <= now) return { id };
      await tx.roleGrant.update({
        where: { id },
        data: { effectiveUntil: now },
      });
      await revokeUserSessions(tx, grant.userId);
      await this.audit(tx, actor, organizationId, id, "grant.revoked", {
        userId: grant.userId,
        roleId: grant.roleId,
        unitId: grant.unitId,
        descendants: grant.descendants,
        permissions: codes,
      });
      return { id };
    });
  }

  async inspect(
    actor: Principal,
    organizationId: string,
    userId: string,
    unitId?: string,
  ) {
    await this.auth.requirePermission(actor, rolePermissions.inspect, {
      organizationId,
    });
    const subject = await this.db.user.findFirst({
      where: { id: userId, ...this.affiliation(organizationId) },
      select: personFields,
    });
    if (!subject)
      throw new NotFoundException("User not found in this organization");
    const parents = unitId
      ? await organizationParents(this.db, organizationId)
      : new Map<string, string | null>();
    if (unitId && !parents.has(unitId))
      throw new NotFoundException("Unit not found");
    const grants = await this.db.roleGrant.findMany({
      where: {
        organizationId,
        userId,
        ...currentGrant(new Date()),
        role: { active: true },
      },
      select: {
        id: true,
        unitId: true,
        descendants: true,
        role: {
          select: {
            name: true,
            permissions: {
              select: {
                permission: { select: { code: true, requiresMfa: true } },
              },
            },
          },
        },
      },
    });
    return {
      subject,
      unitId: unitId ?? null,
      grants: grants
        .filter((grant) =>
          coversScope(
            grant,
            { unitId: unitId ?? null, descendants: false },
            parents,
          ),
        )
        .map((grant) => ({
          ...grant,
          role: {
            name: grant.role.name,
            permissions: grant.role.permissions
              .map((row) => row.permission)
              .filter(
                (item) =>
                  installed.has(item.code) &&
                  (!grant.unitId || unitAware.has(item.code)),
              ),
          },
        })),
    };
  }

  async history(
    actor: Principal,
    organizationId: string,
    page: number,
    size: number,
  ) {
    await this.auth.requirePermission(actor, rolePermissions.inspect, {
      organizationId,
    });
    const where = { organizationId, action: { startsWith: "roles." } };
    const [items, total] = await this.db.$transaction([
      this.db.auditEvent.findMany({
        where,
        skip: (page - 1) * size,
        take: size,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { actor: { select: { email: true } } },
      }),
      this.db.auditEvent.count({ where }),
    ]);
    return { items, total, page, size };
  }
}
