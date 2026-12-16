import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  Inject,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { insurerPermissions, type CapabilityModes } from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import {
  insurerInput,
  insurerList,
  insurerPage,
  insurerPartnershipInput,
  resourceId,
} from "@insurance/validation";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { IdentityModule } from "./auth/auth.module";
import { AuthorizationService } from "./auth/authorization";
import { Database } from "./infrastructure";
import { parse } from "./validation";
import { requireRevision } from "./edit-revision";

type Partnership = NonNullable<
  Awaited<ReturnType<Database["insurerPartnership"]["findUnique"]>>
>;

function partnershipAuditSnapshot(row: Partnership | null) {
  return (
    row && {
      revision: row.revision,
      status: row.status,
      effectiveDate: row.effectiveDate.toISOString().slice(0, 10),
      expiryDate: row.expiryDate?.toISOString().slice(0, 10) ?? null,
      newSalesEnabled: row.newSalesEnabled,
      channels: row.channels,
      capabilities: row.capabilities,
    }
  );
}

function partnershipAuditProjection(details: Prisma.JsonValue) {
  if (!details || typeof details !== "object" || Array.isArray(details))
    return null;
  function snapshot(value: Prisma.JsonValue | undefined) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    const {
      revision,
      status,
      effectiveDate,
      expiryDate,
      newSalesEnabled,
      channels,
      capabilities,
    } = value;
    return {
      revision,
      status,
      effectiveDate,
      expiryDate,
      newSalesEnabled,
      channels,
      capabilities,
    };
  }
  return {
    partnershipId: details.partnershipId,
    before: snapshot(details.before),
    after: snapshot(details.after),
  };
}

export function salesAvailability(
  insurerActive: boolean,
  organizationActive: boolean,
  partnership: Partnership | null,
  now = new Date(),
) {
  const blockers: string[] = [];
  const today = now.toISOString().slice(0, 10);
  if (!insurerActive) blockers.push("Insurer is inactive");
  if (!organizationActive) blockers.push("Organization is inactive");
  if (!partnership) blockers.push("Partnership has not been configured");
  if (partnership) {
    if (partnership.status !== "ACTIVE")
      blockers.push("Partnership is not active");
    if (partnership.effectiveDate.toISOString().slice(0, 10) > today)
      blockers.push("Partnership is not yet effective");
    if (
      partnership.expiryDate &&
      partnership.expiryDate.toISOString().slice(0, 10) < today
    )
      blockers.push("Partnership has expired");
    if (!partnership.newSalesEnabled)
      blockers.push("New sales disabled in configuration");
    if (!partnership.agreementReference)
      blockers.push("Agreement reference is missing");
    if (
      !Object.values(partnership.channels as Record<string, boolean>).some(
        Boolean,
      )
    )
      blockers.push("No sales channels selected");
    const modes = partnership.capabilities as CapabilityModes;
    if (Object.values(modes).some(({ primary }) => primary === "UNAVAILABLE"))
      blockers.push("Sales and servicing capabilities are incomplete");
  }
  blockers.push("Operational verification is pending");
  return {
    available: false,
    blockers,
    integrationStatus: "NOT_VERIFIED" as const,
  };
}

@ApiTags("Insurance companies")
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller("v1/organizations/:organizationId/insurance-companies")
class InsuranceController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService)
    private readonly authorization: AuthorizationService,
  ) {}

  private scope(organizationId: string) {
    return { organizationId: parse(resourceId, organizationId) };
  }

  private async read(req: AuthenticatedRequest, organizationId: string) {
    const scope = this.scope(organizationId);
    await this.authorization.requireResourcePermission(
      principalFrom(req),
      insurerPermissions.read,
      { kind: "organization", ...scope },
    );
    return scope;
  }

  private async mutate<T>(
    req: AuthenticatedRequest,
    organizationId: string,
    shared: boolean,
    operation: (
      tx: Prisma.TransactionClient,
      organizationId: string,
      actorId: string,
    ) => Promise<T>,
  ) {
    const scope = this.scope(organizationId);
    const principal = principalFrom(req);
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${scope.organizationId}::uuid FOR UPDATE`;
        await this.authorization.requirePermission(
          principal,
          insurerPermissions.read,
          scope,
          tx,
        );
        if (shared)
          await this.authorization.requireMasterSteward(principal, tx);
        else
          await this.authorization.requirePermission(
            principal,
            insurerPermissions.partnershipWrite,
            scope,
            tx,
          );
        return operation(tx, scope.organizationId, principal.userId);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new ConflictException(
          "This insurer identifier or short code already exists",
        );
      throw error;
    }
  }

  @Get()
  @Header("Cache-Control", "no-store")
  async list(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Query() query: unknown,
  ) {
    const { organizationId } = await this.read(req, org);
    const { page, size, search, status, classification, sort, direction } =
      parse(insurerList, query);
    const where: Prisma.InsuranceCompanyWhereInput = {
      status,
      classification,
      ...(search && {
        OR: ["name", "legalName", "identifier", "shortCode"].map((key) => ({
          [key]: { contains: search, mode: "insensitive" },
        })),
      }),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.insuranceCompany.findMany({
        where,
        orderBy: [{ [sort]: direction }, { id: "asc" }],
        skip: (page - 1) * size,
        take: size,
        include: {
          partnerships: { where: { organizationId }, select: { status: true } },
        },
      }),
      this.db.insuranceCompany.count({ where }),
    ]);
    return {
      items: rows.map(({ partnerships, ...insurer }) => ({
        ...insurer,
        partnershipStatus: partnerships[0]?.status ?? null,
      })),
      page,
      size,
      total,
    };
  }

  @Get(":insurerId")
  @Header("Cache-Control", "no-store")
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Param("insurerId") id: string,
  ) {
    const { organizationId } = await this.read(req, org);
    const record = await this.db.insuranceCompany.findUnique({
      where: { id: parse(resourceId, id) },
      include: {
        partnerships: {
          where: { organizationId },
          include: { organization: { select: { active: true } } },
        },
      },
    });
    if (!record) throw new NotFoundException("Insurer not found");
    const { partnerships, ...insurer } = record;
    const partnership = partnerships[0];
    const organization =
      partnership?.organization ??
      (await this.db.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { active: true },
      }));
    return {
      insurer,
      partnership: partnership
        ? {
            ...partnership,
            organization: undefined,
            effectiveDate: partnership.effectiveDate.toISOString().slice(0, 10),
            expiryDate:
              partnership.expiryDate?.toISOString().slice(0, 10) ?? null,
          }
        : null,
      availability: salesAvailability(
        insurer.status === "ACTIVE",
        organization.active,
        partnership ?? null,
      ),
    };
  }

  @Post()
  create(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Body() body: unknown,
  ) {
    return this.saveMaster(req, org, body);
  }

  @Patch(":insurerId")
  edit(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Param("insurerId") id: string,
    @Body() body: unknown,
  ) {
    return this.saveMaster(req, org, body, id);
  }

  private saveMaster(
    req: AuthenticatedRequest,
    org: string,
    body: unknown,
    id?: string,
  ) {
    return this.mutate(req, org, true, async (tx, organizationId, actorId) => {
      const { expectedRevision, ...data } = parse(insurerInput, body);
      let before = null;
      if (id) {
        id = parse(resourceId, id);
        await tx.$queryRaw`SELECT id FROM "InsuranceCompany" WHERE id = ${id}::uuid FOR UPDATE`;
        before = await tx.insuranceCompany.findUnique({ where: { id } });
        if (!before) throw new NotFoundException("Insurer not found");
        requireRevision(expectedRevision, before.revision);
      }
      const insurer = id
        ? await tx.insuranceCompany.update({
            where: { id },
            data: { ...data, revision: { increment: 1 } },
          })
        : await tx.insuranceCompany.create({ data });
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: insurer.id,
          action: id
            ? "insurance.company.updated"
            : "insurance.company.created",
          details: { before, after: insurer },
        },
      });
      return insurer;
    });
  }

  @Put(":insurerId/partnership")
  savePartnership(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Param("insurerId") id: string,
    @Body() body: unknown,
  ) {
    return this.mutate(req, org, false, async (tx, organizationId, actorId) => {
      const insurerId = parse(resourceId, id);
      const { expectedRevision, ...input } = parse(
        insurerPartnershipInput,
        body,
      );
      const insurer = await tx.insuranceCompany.findUnique({
        where: { id: insurerId },
      });
      if (!insurer) throw new NotFoundException("Insurer not found");
      const where = {
        organizationId_insurerId: { organizationId, insurerId },
      };
      const before = await tx.insurerPartnership.findUnique({ where });
      requireRevision(expectedRevision, before?.revision ?? 0);
      const data = {
        ...input,
        effectiveDate: new Date(input.effectiveDate),
        expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
      };
      const saved = await tx.insurerPartnership.upsert({
        where,
        update: { ...data, revision: { increment: 1 } },
        create: { organizationId, insurerId, ...data },
      });
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: insurerId,
          correlationId: req.id,
          reasonCode: "PARTNERSHIP_CONFIGURATION",
          action: before
            ? "insurance.partnership.updated"
            : "insurance.partnership.created",
          details: {
            partnershipId: saved.id,
            before: partnershipAuditSnapshot(before),
            after: partnershipAuditSnapshot(saved),
          },
        },
      });
      return { id: saved.id };
    });
  }

  @Get(":insurerId/audit")
  @Header("Cache-Control", "no-store")
  async audit(
    @Req() req: AuthenticatedRequest,
    @Param("organizationId") org: string,
    @Param("insurerId") id: string,
    @Query() query: unknown,
  ) {
    const { organizationId } = await this.read(req, org);
    const where = {
      organizationId,
      targetId: parse(resourceId, id),
      action: { startsWith: "insurance." },
    };
    const { page, size } = parse(insurerPage, query);
    const [items, total] = await this.db.$transaction([
      this.db.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * size,
        take: size,
        include: { actor: { select: { email: true } } },
      }),
      this.db.auditEvent.count({ where }),
    ]);
    return {
      items: items.map((event) => ({
        ...event,
        details: event.action.startsWith("insurance.partnership.")
          ? partnershipAuditProjection(event.details)
          : event.details,
      })),
      total,
      page,
      size,
    };
  }
}

@Module({ imports: [IdentityModule], controllers: [InsuranceController] })
export class InsuranceModule {}
