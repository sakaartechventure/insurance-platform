import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  organizationPermissions as permissions,
  employeePermissions,
  rolePermissions,
  insurerPermissions,
  platformMasterWrite,
  organizationReadPermission,
  configurationPermissions,
  foundationPermissions,
} from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import type {
  assignmentInput,
  assignmentListInput,
  listInput,
  profileInput,
  unitInput,
} from "@insurance/validation";
import {
  AuthorizationService,
  coversScope,
  organizationParents,
} from "./auth/authorization";
import type { Principal } from "./auth/auth.service";
import { Database } from "./infrastructure";

type Output<T> = T extends { _output: infer U } ? U : never;
const activeAt = (now: Date) => ({
  effectiveFrom: { lte: now },
  OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
});

@Injectable()
export class OrganizationManagement {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
  ) {}

  private grants(userId: string, codes: string[], assured: boolean) {
    return {
      userId,
      user: { status: "ACTIVE" as const },
      ...activeAt(new Date()),
      role: {
        active: true,
        permissions: {
          some: {
            permissionCode: { in: codes },
            ...this.auth.permissionAssurance(assured),
          },
        },
      },
    };
  }

  async organizations(user: Principal) {
    const assured = await this.auth.hasFreshAssurance(user);
    const grants = await this.db.roleGrant.findMany({
      where: this.grants(
        user.userId,
        [
          organizationReadPermission,
          ...Object.values(permissions),
          ...Object.values(employeePermissions),
          ...Object.values(rolePermissions),
          insurerPermissions.read,
          insurerPermissions.partnershipWrite,
          ...Object.values(configurationPermissions),
          ...Object.values(foundationPermissions),
        ],
        assured,
      ),
      select: { organizationId: true },
      distinct: ["organizationId"],
    });
    return this.db.organization.findMany({
      where: { id: { in: grants.map((grant) => grant.organizationId) } },
      select: { id: true, code: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  async capabilities(user: Principal, organizationId: string) {
    const assured = await this.auth.hasFreshAssurance(user);
    const codes = [
      organizationReadPermission,
      ...Object.values(permissions),
      ...Object.values(employeePermissions),
      ...Object.values(rolePermissions),
      insurerPermissions.read,
      insurerPermissions.partnershipWrite,
      ...Object.values(configurationPermissions),
      ...Object.values(foundationPermissions),
    ];
    const grants = await this.db.roleGrant.findMany({
      where: { organizationId, ...this.grants(user.userId, codes, assured) },
      select: {
        unitId: true,
        descendants: true,
        role: {
          select: {
            permissions: {
              where: {
                permissionCode: { in: codes },
                ...this.auth.permissionAssurance(assured),
              },
              select: { permissionCode: true },
            },
          },
        },
      },
    });
    if (!grants.length) throw new ForbiddenException();
    const parents = grants.some((grant) => grant.descendants)
      ? await organizationParents(this.db, organizationId)
      : new Map<string, string | null>();
    const effective = grants.flatMap((grant) =>
      (grant.descendants
        ? [...parents.keys()].filter((unitId) =>
            coversScope(grant, { unitId, descendants: false }, parents),
          )
        : [grant.unitId]
      ).flatMap((unitId) =>
        grant.role.permissions.map(({ permissionCode }) => ({
          permissionCode,
          unitId,
        })),
      ),
    );
    if (
      effective.some(
        (grant) =>
          !grant.unitId && grant.permissionCode === insurerPermissions.read,
      ) &&
      (await this.auth.canStewardMasters(user))
    )
      effective.push({ permissionCode: platformMasterWrite, unitId: null });
    return effective;
  }

  private async access(user: Principal, organizationId: string) {
    const assured = await this.auth.hasFreshAssurance(user);
    const grants = await this.db.roleGrant.findMany({
      where: {
        organizationId,
        ...this.grants(user.userId, [permissions.unitsRead], assured),
      },
      select: { unitId: true, descendants: true },
    });
    if (!grants.length) throw new ForbiddenException();
    if (grants.some((grant) => grant.unitId === null)) return undefined;
    if (!grants.some((grant) => grant.descendants))
      return grants.flatMap(({ unitId }) => (unitId ? [unitId] : []));
    const parents = await organizationParents(this.db, organizationId);
    return [...parents.keys()].filter((unitId) =>
      grants.some((grant) =>
        coversScope(grant, { unitId, descendants: false }, parents),
      ),
    );
  }

  async write<T>(
    organizationId: string,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    try {
      return await this.db.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
        if (!rows.length) throw new ForbiddenException();
        return action(tx);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new ConflictException(
          Array.isArray(error.meta?.target) &&
            error.meta.target.includes("email")
            ? "That email already belongs to an account"
            : "That code is already in use in this organization",
        );
      throw error;
    }
  }

  profile(user: Principal, organizationId: string) {
    return this.auth
      .requirePermission(user, permissions.profileRead, { organizationId })
      .then(() =>
        this.db.organization.findUniqueOrThrow({
          where: { id: organizationId },
        }),
      );
  }

  updateProfile(
    user: Principal,
    organizationId: string,
    data: Output<typeof profileInput>,
  ) {
    return this.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        user,
        permissions.profileWrite,
        { organizationId },
        tx,
      );
      if (
        data.active === false &&
        ((await tx.orgUnit.findFirst({
          where: { organizationId, active: true },
          select: { id: true },
        })) ||
          (await tx.membership.findFirst({
            where: {
              organizationId,
              OR: [
                { effectiveUntil: null },
                { effectiveUntil: { gt: new Date() } },
              ],
            },
            select: { id: true },
          })))
      )
        throw new ConflictException(
          "Deactivate active units and end open assignments before deactivating the company",
        );
      await tx.auditEvent.create({
        data: {
          actorId: user.userId,
          organizationId,
          targetId: organizationId,
          action: "organization.profile.updated",
        },
      });
      return tx.organization.update({ where: { id: organizationId }, data });
    });
  }

  async units(
    user: Principal,
    organizationId: string,
    query: Output<typeof listInput>,
  ) {
    const visible = await this.access(user, organizationId);
    const where: Prisma.OrgUnitWhereInput = {
      organizationId,
      id: visible ? { in: visible } : undefined,
      kind: query.kind,
      active: query.status ? query.status === "active" : undefined,
      OR: query.search
        ? [
            { name: { contains: query.search, mode: "insensitive" } },
            { code: { contains: query.search, mode: "insensitive" } },
          ]
        : undefined,
    };
    const [items, total] = await this.db.$transaction([
      this.db.orgUnit.findMany({
        where,
        orderBy: [{ [query.sort]: query.direction }, { id: "asc" }],
        skip: (query.page - 1) * query.size,
        take: query.size,
      }),
      this.db.orgUnit.count({ where }),
    ]);
    return {
      items: items.map((unit) =>
        visible && unit.parentId && !visible.includes(unit.parentId)
          ? { ...unit, parentId: null }
          : unit,
      ),
      total,
      page: query.page,
      size: query.size,
    };
  }

  async hierarchy(user: Principal, organizationId: string) {
    const visible = await this.access(user, organizationId);
    const units = await this.db.orgUnit.findMany({
      where: { organizationId, id: visible ? { in: visible } : undefined },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return units.map((unit) =>
      visible && unit.parentId && !visible.includes(unit.parentId)
        ? { ...unit, parentId: null }
        : unit,
    );
  }

  saveUnit(
    user: Principal,
    organizationId: string,
    data: Output<typeof unitInput>,
    id?: string,
  ) {
    return this.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        user,
        permissions.unitsWrite,
        { organizationId, unitId: id },
        tx,
      );
      const where = id
        ? { organizationId_id: { organizationId, id } }
        : undefined;
      const current = where && (await tx.orgUnit.findUnique({ where }));
      if (id && !current) throw new NotFoundException("Unit not found");
      if (
        current &&
        data.parentId !== undefined &&
        data.parentId !== current.parentId
      )
        await this.auth.requirePermission(
          user,
          permissions.unitsWrite,
          { organizationId },
          tx,
        );
      const active = data.active ?? current?.active ?? true;
      if (
        active &&
        !(await tx.organization.findFirst({
          where: { id: organizationId, active: true },
          select: { id: true },
        }))
      )
        throw new ConflictException(
          "Activate the company before activating its units",
        );
      const parentId =
        data.parentId === undefined ? current?.parentId : data.parentId;
      if (
        current &&
        data.parentId !== undefined &&
        data.parentId !== current.parentId
      ) {
        const inherited = await tx.roleGrant.findMany({
          where: {
            organizationId,
            descendants: true,
            OR: [
              { effectiveUntil: null },
              { effectiveUntil: { gt: new Date() } },
            ],
          },
          select: { unitId: true, descendants: true },
        });
        if (inherited.length) {
          const parents = await organizationParents(tx, organizationId);
          const proposed = new Map(parents).set(current.id, parentId ?? null);
          const target = { unitId: current.id, descendants: false };
          if (
            inherited.some(
              (grant) =>
                coversScope(grant, target, parents) !==
                coversScope(grant, target, proposed),
            )
          )
            throw new ConflictException(
              "Review and revoke affected descendant grants before moving this unit",
            );
        }
      }
      if (parentId) {
        const ancestors = await tx.orgUnit.findMany({
          where: { organizationId },
          select: { id: true, parentId: true, active: true },
        });
        const byId = new Map(ancestors.map((unit) => [unit.id, unit]));
        const visited = new Set<string>();
        let ancestor: string | null = parentId;
        while (ancestor) {
          if (ancestor === id || visited.has(ancestor))
            throw new BadRequestException(
              "The parent would create a circular hierarchy",
            );
          visited.add(ancestor);
          const parent = byId.get(ancestor);
          if (!parent || (active && !parent.active))
            throw new BadRequestException(
              "Select a valid active parent in this organization",
            );
          ancestor = parent.parentId;
        }
      }
      if (id && current?.active && !active) {
        const child = await tx.orgUnit.findFirst({
          where: { organizationId, parentId: id, active: true },
          select: { id: true },
        });
        const member = await tx.membership.findFirst({
          where: {
            organizationId,
            unitId: id,
            OR: [
              { effectiveUntil: null },
              { effectiveUntil: { gt: new Date() } },
            ],
          },
          select: { id: true },
        });
        if (child || member)
          throw new ConflictException(
            "Move active assignments and active child units before deactivating this unit",
          );
      }
      const unit = where
        ? await tx.orgUnit.update({ where, data })
        : await tx.orgUnit.create({ data: { ...data, organizationId } });
      await tx.auditEvent.create({
        data: {
          actorId: user.userId,
          organizationId,
          targetId: unit.id,
          action: where
            ? "organization.unit.updated"
            : "organization.unit.created",
        },
      });
      return { id: unit.id };
    });
  }

  private eligible(organizationId: string, now: Date): Prisma.UserWhereInput {
    return {
      status: "ACTIVE",
      OR: [
        { memberships: { some: { organizationId, ...activeAt(now) } } },
        { grants: { some: { organizationId, ...activeAt(now) } } },
      ],
    };
  }

  async assignmentUnits(user: Principal, organizationId: string) {
    await this.auth.requirePermission(user, permissions.assignmentsWrite, {
      organizationId,
    });
    return this.db.orgUnit.findMany({
      where: { organizationId, active: true },
      select: { id: true, name: true, code: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  async people(user: Principal, organizationId: string, search: string) {
    await this.auth.requirePermission(user, permissions.assignmentsWrite, {
      organizationId,
    });
    return this.db.user.findMany({
      where: {
        ...this.eligible(organizationId, new Date()),
        email: { contains: search, mode: "insensitive" },
      },
      select: { id: true, email: true },
      orderBy: { email: "asc" },
      take: 30,
    });
  }

  async assignments(
    user: Principal,
    organizationId: string,
    query: Output<typeof assignmentListInput>,
  ) {
    await this.auth.requirePermission(user, permissions.assignmentsWrite, {
      organizationId,
    });
    const now = new Date();
    const where: Prisma.MembershipWhereInput = {
      organizationId,
      ...(query.state === "current"
        ? activeAt(now)
        : { effectiveUntil: { lte: now } }),
      user: query.search
        ? {
            OR: [
              { email: { contains: query.search, mode: "insensitive" } },
              {
                employee: {
                  organizationId,
                  firstName: { contains: query.search, mode: "insensitive" },
                },
              },
              {
                employee: {
                  organizationId,
                  lastName: { contains: query.search, mode: "insensitive" },
                },
              },
            ],
          }
        : undefined,
    };
    const [items, total] = await this.db.$transaction([
      this.db.membership.findMany({
        where,
        orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.size,
        take: query.size,
        include: {
          user: {
            select: {
              email: true,
              employee: {
                select: {
                  organizationId: true,
                  firstName: true,
                  lastName: true,
                },
              },
            },
          },
          manager: {
            select: {
              email: true,
              employee: {
                select: {
                  organizationId: true,
                  firstName: true,
                  lastName: true,
                },
              },
            },
          },
          unit: { select: { name: true, code: true } },
        },
      }),
      this.db.membership.count({ where }),
    ]);
    const display = ({ email, employee }: (typeof items)[number]["user"]) =>
      employee?.organizationId === organizationId
        ? { email, name: employee.firstName + " " + employee.lastName }
        : { email };
    return {
      items: items.map(({ user, manager, ...item }) => ({
        ...item,
        user: display(user),
        manager: manager && display(manager),
      })),
      total,
      page: query.page,
      size: query.size,
    };
  }

  changeAssignment(
    user: Principal,
    organizationId: string,
    data?: Output<typeof assignmentInput>,
    closeId?: string,
  ) {
    return this.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        user,
        permissions.assignmentsWrite,
        { organizationId },
        tx,
      );
      return this.mutateAssignment(tx, user, organizationId, data, closeId);
    });
  }

  async mutateAssignment(
    tx: Prisma.TransactionClient,
    user: Principal,
    organizationId: string,
    data?: Output<typeof assignmentInput>,
    closeId?: string,
    employeeUserId?: string,
  ) {
    const now = new Date();
    const previousId = closeId ?? data?.previousId;
    const current = await tx.membership.findMany({
      where: { organizationId, ...activeAt(now) },
      select: { id: true, userId: true, managerId: true, unitId: true },
    });
    const previous = current.find((row) => row.id === previousId);
    if (previousId && (!previous || (data && previous.userId !== data.userId)))
      throw new BadRequestException(
        "Choose a current assignment for this user",
      );
    const remaining = current.filter((row) => row.id !== previousId);
    if (data) {
      if (
        !(await tx.organization.findFirst({
          where: { id: organizationId, active: true },
          select: { id: true },
        }))
      )
        throw new ConflictException(
          "Activate the company before assigning users",
        );
      const person =
        employeeUserId === data.userId ||
        (await tx.user.findFirst({
          where: { id: data.userId, ...this.eligible(organizationId, now) },
          select: { id: true },
        }));
      if (!person)
        throw new BadRequestException(
          "Select an eligible user from this organization",
        );
      if (
        data.unitId &&
        !(await tx.orgUnit.findFirst({
          where: { organizationId, id: data.unitId, active: true },
          select: { id: true },
        }))
      )
        throw new BadRequestException(
          "Select an active unit in this organization",
        );
      if (
        remaining.some(
          (row) => row.userId === data.userId && row.unitId === data.unitId,
        )
      )
        throw new ConflictException(
          "This user already has a current assignment at that scope",
        );
      if (data.managerId) {
        const manager = await tx.user.findFirst({
          where: {
            id: data.managerId,
            status: "ACTIVE",
            memberships: { some: { organizationId, ...activeAt(now) } },
          },
          select: { id: true },
        });
        if (!manager)
          throw new BadRequestException(
            "The manager must have a current assignment in this organization",
          );
        const edges = new Map<string, string[]>();
        for (const row of remaining)
          if (row.managerId)
            edges.set(row.userId, [
              ...(edges.get(row.userId) ?? []),
              row.managerId,
            ]);
        const stack = [data.managerId];
        const visited = new Set<string>();
        while (stack.length) {
          const leader = stack.pop()!;
          if (leader === data.userId)
            throw new BadRequestException(
              "This manager would create a circular reporting relationship",
            );
          if (visited.has(leader)) continue;
          visited.add(leader);
          stack.push(...(edges.get(leader) ?? []));
        }
      }
    } else if (
      previous &&
      !remaining.some((row) => row.userId === previous.userId) &&
      remaining.some((row) => row.managerId === previous.userId)
    ) {
      throw new ConflictException(
        "Reassign this manager's reports before ending their final assignment",
      );
    }
    if (previous)
      await tx.membership.update({
        where: { id: previous.id },
        data: { effectiveUntil: now },
      });
    const assignment =
      data &&
      (await tx.membership.create({
        data: {
          organizationId,
          userId: data.userId,
          unitId: data.unitId,
          managerId: data.managerId,
          effectiveFrom: now,
        },
      }));
    await tx.auditEvent.create({
      data: {
        actorId: user.userId,
        organizationId,
        targetId: assignment?.id ?? previous?.id,
        action: assignment
          ? "organization.assignment.created"
          : "organization.assignment.ended",
      },
    });
    return assignment ?? { ended: true };
  }
}
