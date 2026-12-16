import { mkdir, writeFile, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { employeePermissions as permissions } from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type {
  employeeProfile,
  employeeCreate,
  employeeList,
  employeeAssignment,
  employeeAccount,
  activateEmployee,
} from "@insurance/validation";
import type { Environment } from "@insurance/config";
import {
  createSessionToken,
  hashPassword,
  sessionDigest,
} from "./auth/credentials";
import {
  lockUser,
  revokeUserSessions,
  type Principal,
} from "./auth/auth.service";
import { AuthorizationService } from "./auth/authorization";
import { Database, ENVIRONMENT } from "./infrastructure";
import { OrganizationManagement } from "./organization-management";
import { CrmAutomationService } from "./crm-automation";

type Input<T> = T extends { _output: infer U } ? U : never;
const identity = { id: true, email: true, status: true } as const;
const currentAt = (now: Date) => ({
  effectiveFrom: { lte: now },
  OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
});

@Injectable()
export class Employees {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
    @Inject(OrganizationManagement)
    private readonly organization: OrganizationManagement,
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(CrmAutomationService)
    private readonly automation: CrmAutomationService,
  ) {}

  async list(
    actor: Principal,
    organizationId: string,
    query: Input<typeof employeeList>,
  ) {
    await this.auth.requirePermission(actor, permissions.read, {
      organizationId,
    });
    const { search, status, unit, page, size, sort, direction } = query;
    const now = new Date();
    const where: Prisma.EmployeeWhereInput = {
      organizationId,
      status,
      user: unit
        ? {
            memberships: {
              some: {
                organizationId,
                unitId: unit === "company" ? null : unit,
                ...currentAt(now),
              },
            },
          }
        : undefined,
      OR: search
        ? [
            ...(["firstName", "lastName", "code", "designation"] as const).map(
              (field) => ({
                [field]: { contains: search, mode: "insensitive" },
              }),
            ),
            { user: { email: { contains: search, mode: "insensitive" } } },
          ]
        : undefined,
    };
    const [items, total] = await this.db.$transaction([
      this.db.employee.findMany({
        where,
        skip: (page - 1) * size,
        take: size,
        orderBy: [{ [sort]: direction }, { id: "asc" }],
        include: {
          user: { select: { ...identity, passwordHash: true } },
          invitation: { select: { expiresAt: true, consumedAt: true } },
        },
      }),
      this.db.employee.count({ where }),
    ]);
    return {
      items: items.map(({ user: { passwordHash, ...user }, ...profile }) => ({
        ...profile,
        user: { ...user, activated: Boolean(passwordHash) },
      })),
      total,
      page,
      size,
    };
  }

  async options(actor: Principal, organizationId: string, search = "") {
    await this.auth.requirePermission(actor, permissions.read, {
      organizationId,
    });
    const [units, managers] = await Promise.all([
      this.db.orgUnit.findMany({
        where: { organizationId, active: true },
        select: { id: true, name: true, code: true, kind: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.db.user.findMany({
        where: {
          status: "ACTIVE",
          memberships: { some: { organizationId, ...currentAt(new Date()) } },
          OR: [
            { email: { contains: search, mode: "insensitive" } },
            {
              employee: {
                organizationId,
                firstName: { contains: search, mode: "insensitive" },
              },
            },
            {
              employee: {
                organizationId,
                lastName: { contains: search, mode: "insensitive" },
              },
            },
          ],
        },
        take: 30,
        orderBy: { email: "asc" },
        select: {
          id: true,
          email: true,
          employee: {
            select: { organizationId: true, firstName: true, lastName: true },
          },
        },
      }),
    ]);
    return {
      units,
      managers: managers.map(({ employee, ...user }) => ({
        ...user,
        name:
          employee?.organizationId === organizationId
            ? employee.firstName + " " + employee.lastName
            : null,
      })),
    };
  }

  private async find(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
  ) {
    const employee = await tx.employee.findFirst({
      where: { id, organizationId },
      include: { user: { select: { ...identity, passwordHash: true } } },
    });
    if (!employee) throw new NotFoundException("Employee not found");
    return employee;
  }

  async detail(actor: Principal, organizationId: string, id: string) {
    await this.auth.requirePermission(actor, permissions.read, {
      organizationId,
    });
    const { user, ...employee } = await this.find(this.db, organizationId, id);
    const [assignments, invitation] = await Promise.all([
      this.db.membership.findMany({
        where: { organizationId, userId: user.id },
        orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
        select: {
          id: true,
          unitId: true,
          managerId: true,
          effectiveFrom: true,
          effectiveUntil: true,
          unit: { select: { name: true, code: true, kind: true } },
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
        },
      }),
      this.db.employeeInvitation.findUnique({
        where: { employeeId: id },
        select: { expiresAt: true, consumedAt: true },
      }),
    ]);
    return {
      ...employee,
      user: {
        id: user.id,
        email: user.email,
        status: user.status,
        activated: Boolean(user.passwordHash),
      },
      assignments: assignments.map(({ manager, ...assignment }) => ({
        ...assignment,
        manager: manager && {
          email: manager.email,
          name:
            manager.employee?.organizationId === organizationId
              ? manager.employee.firstName + " " + manager.employee.lastName
              : null,
        },
      })),
      invitation,
    };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actor: Principal,
    organizationId: string,
    targetId: string,
    action: string,
  ) {
    await tx.auditEvent.create({
      data: { actorId: actor.userId, organizationId, targetId, action },
    });
  }

  async create(
    actor: Principal,
    organizationId: string,
    input: Input<typeof employeeCreate>,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        permissions.write,
        { organizationId },
        tx,
      );
      const { email, joinedOn, assignment, ...fields } = input;
      const user = await tx.user.create({
        data: { email, status: "DISABLED" },
        select: { id: true },
      });
      const employee = await tx.employee.create({
        data: {
          ...fields,
          joinedOn: new Date(joinedOn),
          organizationId,
          userId: user.id,
        },
        select: { id: true },
      });
      await this.organization.mutateAssignment(
        tx,
        actor,
        organizationId,
        { ...assignment, userId: user.id },
        undefined,
        user.id,
      );
      await this.audit(
        tx,
        actor,
        organizationId,
        employee.id,
        "employee.created",
      );
      return employee;
    });
  }

  async update(
    actor: Principal,
    organizationId: string,
    id: string,
    input: Input<typeof employeeProfile>,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        permissions.write,
        { organizationId },
        tx,
      );
      const employee = await this.find(tx, organizationId, id);
      const { user } = employee;
      const { email, joinedOn, ...fields } = input;
      const employmentAccessChanged =
        (employee.status === "LEFT") !== (fields.status === "LEFT");
      if (employmentAccessChanged) {
        await this.auth.requirePermission(
          actor,
          permissions.accounts,
          { organizationId },
          tx,
        );
        await this.protectAccount(tx, actor, organizationId, user.id);
        await lockUser(tx, user.id);
      }
      if (email !== user.email) {
        await this.auth.requirePermission(
          actor,
          permissions.accounts,
          { organizationId },
          tx,
        );
        await this.protectAccount(tx, actor, organizationId, user.id);
        if (user.passwordHash)
          throw new ConflictException(
            "An activated sign-in email requires a verified identity change",
          );
        await tx.user.update({ where: { id: user.id }, data: { email } });
        await tx.employeeInvitation.updateMany({
          where: { employeeId: id, consumedAt: null },
          data: { consumedAt: new Date() },
        });
      }
      await tx.employee.update({
        where: { id },
        data: { ...fields, joinedOn: new Date(joinedOn) },
      });
      if (employmentAccessChanged) await revokeUserSessions(tx, user.id);
      if (employee.status === "ACTIVE" && fields.status !== "ACTIVE")
        await this.automation.ownerUnavailable(
          tx,
          { org: organizationId, actor },
          user.id,
        );
      await this.audit(tx, actor, organizationId, id, "employee.updated");
      return { id };
    });
  }

  async transfer(
    actor: Principal,
    organizationId: string,
    id: string,
    change: Input<typeof employeeAssignment>,
  ) {
    return this.organization.write(organizationId, async (tx) => {
      await this.auth.requirePermission(
        actor,
        permissions.write,
        { organizationId },
        tx,
      );
      const employee = await this.find(tx, organizationId, id);
      if (!change.previousId)
        throw new BadRequestException(
          "Choose a current assignment to transfer",
        );
      return this.organization.mutateAssignment(
        tx,
        actor,
        organizationId,
        { ...change, userId: employee.userId },
        undefined,
        employee.userId,
      );
    });
  }

  private async protectAccount(
    tx: Prisma.TransactionClient,
    actor: Principal,
    organizationId: string,
    userId: string,
  ) {
    if (actor.userId === userId)
      throw new ConflictException(
        "Manage your own access through a separate administrator",
      );
    const protectedAccount = await tx.user.findFirst({
      where: {
        id: userId,
        OR: [
          {
            grants: {
              some: {
                OR: [
                  { organizationId: { not: organizationId } },
                  currentAt(new Date()),
                ],
              },
            },
          },
          {
            memberships: { some: { organizationId: { not: organizationId } } },
          },
        ],
      },
      select: { id: true },
    });
    if (protectedAccount)
      throw new ConflictException(
        "Accounts with active grants or other organization records require a separate access review",
      );
  }

  async account(
    actor: Principal,
    organizationId: string,
    id: string,
    action: Input<typeof employeeAccount>["action"],
  ) {
    let delivery: string | undefined;
    try {
      return await this.organization.write(organizationId, async (tx) => {
        await this.auth.requirePermission(
          actor,
          permissions.accounts,
          { organizationId },
          tx,
        );
        const { user } = await this.find(tx, organizationId, id);
        await this.protectAccount(tx, actor, organizationId, user.id);
        const now = new Date();
        if (action === "invite") {
          if (user.passwordHash)
            throw new ConflictException(
              "This account has already been activated",
            );
          const url = new URL(this.env.DATABASE_URL);
          if (
            !["development", "test"].includes(this.env.NODE_ENV) ||
            this.env.PROVIDER_ENVIRONMENT !== "MOCK" ||
            !["127.0.0.1", "localhost"].includes(url.hostname) ||
            !user.email.endsWith("@example.invalid")
          ) {
            throw new ServiceUnavailableException(
              "Invitation delivery is available only for local synthetic accounts",
            );
          }
          const token = createSessionToken();
          const expiresAt = new Date(now.getTime() + 30 * 60_000);
          const digest = sessionDigest(token);
          const directory = join(
            process.env.LOCALAPPDATA ?? homedir(),
            "InsurancePlatform",
            "development-invitations",
          );
          await mkdir(directory, { recursive: true, mode: 0o700 });
          delivery = join(directory, id + "-" + digest.slice(0, 12) + ".json");
          await writeFile(
            delivery,
            JSON.stringify({
              email: user.email,
              expiresAt,
              activationUrl: "http://127.0.0.1:3003/activate#" + token,
            }),
            { mode: 0o600, flag: "wx" },
          );
          await tx.employeeInvitation.upsert({
            where: { employeeId: id },
            create: { employeeId: id, digest, expiresAt },
            update: { digest, expiresAt, consumedAt: null },
          });
        } else {
          if (!user.passwordHash)
            throw new ConflictException(
              "Invite the employee to activate this account",
            );
          await tx.user.update({
            where: { id: user.id },
            data: { status: action === "suspend" ? "DISABLED" : "ACTIVE" },
          });
          if (action === "suspend") {
            await tx.session.updateMany({
              where: { userId: user.id, revokedAt: null },
              data: { revokedAt: now },
            });
            await this.automation.ownerUnavailable(
              tx,
              { org: organizationId, actor },
              user.id,
            );
          }
        }
        await this.audit(
          tx,
          actor,
          organizationId,
          id,
          "employee.account." + action,
        );
        return { id };
      });
    } catch (error) {
      if (delivery) await unlink(delivery).catch(() => undefined);
      throw error;
    }
  }

  async activate(input: Input<typeof activateEmployee>) {
    const digest = sessionDigest(input.token);
    const row = await this.db.employeeInvitation.findUnique({
      where: { digest },
      select: {
        employee: { select: { id: true, organizationId: true } },
        expiresAt: true,
        consumedAt: true,
      },
    });
    if (!row || row.consumedAt || row.expiresAt <= new Date())
      throw new BadRequestException("The invitation is invalid or expired");
    const passwordHash = await hashPassword(input.password);
    return this.organization.write(row.employee.organizationId, async (tx) => {
      const now = new Date();
      const changed = await tx.employeeInvitation.updateMany({
        where: {
          employeeId: row.employee.id,
          digest,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (!changed.count)
        throw new BadRequestException("The invitation is invalid or expired");
      const { user } = await this.find(
        tx,
        row.employee.organizationId,
        row.employee.id,
      );
      if (user.passwordHash)
        throw new BadRequestException("The invitation is invalid or expired");
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, status: "ACTIVE" },
      });
      await this.audit(
        tx,
        { userId: user.id, sessionId: "" },
        row.employee.organizationId,
        row.employee.id,
        "employee.account.activated",
      );
      return { activated: true };
    });
  }
}
