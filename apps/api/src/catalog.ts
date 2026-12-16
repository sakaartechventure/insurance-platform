import {
  BadRequestException,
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
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { insurerPermissions, insurerChannels } from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import {
  categoryInput,
  categoryList,
  insurerPage,
  planInput,
  productAvailabilityInput,
  productInput,
  productList,
  resourceId,
} from "@insurance/validation";
import { AuthorizationService } from "./auth/authorization";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { IdentityModule } from "./auth/auth.module";
import { Database } from "./infrastructure";
import { salesAvailability } from "./insurance";
import { parse } from "./validation";
import { requireRevision } from "./edit-revision";

const paging = (page: number, size: number) => ({
  skip: (page - 1) * size,
  take: size,
});
const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const searchFields = (search: string, keys: string[]) =>
  search
    ? {
        OR: keys.map((key) => ({
          [key]: { contains: search, mode: "insensitive" },
        })),
      }
    : {};
const productInclude = {
  insurer: { select: { name: true, status: true } },
  category: { include: { parent: true } },
} as const;

@ApiTags("Insurance catalog")
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller("v1/organizations/:org/insurance-catalog")
class CatalogController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService)
    private readonly authorization: AuthorizationService,
  ) {}

  private async read(req: AuthenticatedRequest, org: string) {
    const organizationId = parse(resourceId, org);
    await this.authorization.requireResourcePermission(
      principalFrom(req),
      insurerPermissions.read,
      { kind: "tenant", tenantId: organizationId },
    );
    return organizationId;
  }

  private async write<T>(
    req: AuthenticatedRequest,
    org: string,
    shared: boolean,
    operation: (
      tx: Prisma.TransactionClient,
      organizationId: string,
      actorId: string,
    ) => Promise<T>,
  ) {
    const organizationId = parse(resourceId, org);
    const principal = principalFrom(req);
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
        await this.authorization.requirePermission(
          principal,
          insurerPermissions.read,
          { organizationId },
          tx,
        );
        // Serialize global hierarchy and catalog edits across organizations.
        if (shared) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261213, 2)`;
          await this.authorization.requireMasterSteward(principal, tx);
        } else {
          await this.authorization.requirePermission(
            principal,
            insurerPermissions.partnershipWrite,
            { organizationId },
            tx,
          );
        }
        return operation(tx, organizationId, principal.userId);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        throw new ConflictException(
          "This code is already in use in this catalog scope",
        );
      throw error;
    }
  }

  @Get("categories")
  @Header("Cache-Control", "no-store")
  async categories(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    await this.read(req, org);
    const { page, size, search, level, parentId, sort, direction } = parse(
      categoryList,
      query,
    );
    const where: Prisma.InsuranceCategoryWhereInput = {
      parentId:
        parentId ??
        (level === "root"
          ? null
          : level === "child"
            ? { not: null }
            : undefined),
      ...searchFields(search, ["name", "code"]),
    };
    const [items, total] = await this.db.$transaction([
      this.db.insuranceCategory.findMany({
        where,
        ...paging(page, size),
        include: { parent: true },
        orderBy: [{ [sort]: direction }, { id: "asc" }],
      }),
      this.db.insuranceCategory.count({ where }),
    ]);
    return { items, page, size, total };
  }

  @Post("categories")
  createCategory(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.saveCategory(req, org, body);
  }

  @Patch("categories/:id")
  editCategory(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.saveCategory(req, org, body, parse(resourceId, id));
  }

  private saveCategory(
    req: AuthenticatedRequest,
    org: string,
    body: unknown,
    id?: string,
  ) {
    return this.write(req, org, true, async (tx, organizationId, actorId) => {
      const { expectedRevision, ...data } = parse(categoryInput, body);
      const before = id
        ? await tx.insuranceCategory.findUnique({ where: { id } })
        : null;
      if (id && !before) throw new NotFoundException("Category not found");
      if (before) requireRevision(expectedRevision, before.revision);
      if (data.parentId) {
        const parent = await tx.insuranceCategory.findUnique({
          where: { id: data.parentId },
        });
        if (
          !parent ||
          parent.parentId ||
          parent.id === id ||
          (id &&
            (await tx.insuranceCategory.count({ where: { parentId: id } })))
        )
          throw new BadRequestException(
            "Select a top-level parent. Categories with children must stay top-level.",
          );
      }
      const after = id
        ? await tx.insuranceCategory.update({
            where: { id },
            data: { ...data, revision: { increment: 1 } },
          })
        : await tx.insuranceCategory.create({ data });
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: after.id,
          action: id ? "catalog.category.updated" : "catalog.category.created",
          details: { before, after },
        },
      });
      return after;
    });
  }

  @Get("products")
  @Header("Cache-Control", "no-store")
  async products(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    await this.read(req, org);
    const {
      page,
      size,
      search,
      insurerId,
      categoryId,
      status,
      sort,
      direction,
    } = parse(productList, query);
    const where: Prisma.InsuranceProductWhereInput = {
      insurerId,
      status,
      ...(categoryId && {
        category: { OR: [{ id: categoryId }, { parentId: categoryId }] },
      }),
      ...searchFields(search, [
        "name",
        "code",
        "externalCode",
        "classification",
      ]),
    };
    const [items, total] = await this.db.$transaction([
      this.db.insuranceProduct.findMany({
        where,
        ...paging(page, size),
        include: productInclude,
        orderBy: [{ [sort]: direction }, { id: "asc" }],
      }),
      this.db.insuranceProduct.count({ where }),
    ]);
    return { items, page, size, total };
  }

  @Get("products/:id")
  @Header("Cache-Control", "no-store")
  async detail(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    const organizationId = await this.read(req, org);
    const product = await this.db.insuranceProduct.findUnique({
      where: { id: parse(resourceId, id) },
      include: {
        ...productInclude,
        plans: { orderBy: [{ name: "asc" }, { id: "asc" }] },
      },
    });
    if (!product) throw new NotFoundException("Product not found");
    const partnership = await this.db.insurerPartnership.findUnique({
      where: {
        organizationId_insurerId: {
          organizationId,
          insurerId: product.insurerId,
        },
      },
      include: {
        organization: { select: { active: true } },
        productAvailability: { where: { productId: product.id } },
      },
    });
    const configuration = partnership?.productAvailability[0] ?? null;
    const today = dateOnly(new Date());
    const partner = salesAvailability(
      product.insurer.status === "ACTIVE",
      partnership?.organization.active ??
        (
          await this.db.organization.findUniqueOrThrow({
            where: { id: organizationId },
            select: { active: true },
          })
        ).active,
      partnership,
    );
    const blockers = [
      ...partner.blockers,
      "Product operational verification is pending",
    ];
    if (product.status !== "PUBLISHED")
      blockers.push("Product is not published");
    if (dateOnly(product.effectiveDate) > today)
      blockers.push("Product is not yet effective");
    if (product.expiryDate && dateOnly(product.expiryDate) < today)
      blockers.push("Product has expired");
    if (!product.plans.some((plan) => plan.active && !plan.parentId))
      blockers.push("No active plan is configured");
    if (!configuration?.newSalesEnabled)
      blockers.push("Product sales are disabled in configuration");
    const channels = configuration?.channels as
      Record<string, boolean> | undefined;
    const partnerChannels = partnership?.channels as
      Record<string, boolean> | undefined;
    const configuredChannels = insurerChannels.filter(
      (channel) => channels?.[channel] && partnerChannels?.[channel],
    );
    if (!configuredChannels.length)
      blockers.push(
        "No channel is enabled at both product and partnership level",
      );
    return {
      product,
      configuration,
      partnershipStatus: partnership?.status ?? null,
      sales: { available: false, configuredChannels, blockers },
    };
  }

  @Post("products")
  createProduct(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.saveProduct(req, org, body);
  }

  @Patch("products/:id")
  editProduct(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.saveProduct(req, org, body, parse(resourceId, id));
  }

  private saveProduct(
    req: AuthenticatedRequest,
    org: string,
    body: unknown,
    id?: string,
  ) {
    return this.write(req, org, true, async (tx, organizationId, actorId) => {
      const { effectiveDate, expiryDate, expectedRevision, ...input } = parse(
        productInput,
        body,
      );
      const before = id
        ? await tx.insuranceProduct.findUnique({ where: { id } })
        : null;
      if (id && !before) throw new NotFoundException("Product not found");
      if (before) requireRevision(expectedRevision, before.version);
      if (before && before.insurerId !== input.insurerId)
        throw new BadRequestException(
          "The insurer on a saved product is fixed",
        );
      if (
        !(await tx.insuranceCompany.count({
          where: { id: input.insurerId },
        })) ||
        !(await tx.insuranceCategory.count({ where: { id: input.categoryId } }))
      )
        throw new BadRequestException(
          "Select an existing insurer and category",
        );
      const data = {
        ...input,
        effectiveDate: new Date(effectiveDate),
        expiryDate: expiryDate ? new Date(expiryDate) : null,
      };
      const record = id
        ? await tx.insuranceProduct.update({
            where: { id },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.insuranceProduct.create({ data });
      await this.snapshot(tx, record.id);
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: record.id,
          action: id ? "catalog.product.updated" : "catalog.product.created",
          details: {
            previousVersion: before?.version ?? null,
            version: record.version,
          },
        },
      });
      return record;
    });
  }

  private async snapshot(tx: Prisma.TransactionClient, id: string) {
    const product = await tx.insuranceProduct.findUniqueOrThrow({
      where: { id },
      include: {
        category: { include: { parent: true } },
        plans: { orderBy: { code: "asc" } },
      },
    });
    await tx.productVersion.create({
      data: {
        productId: id,
        version: product.version,
        snapshot: {
          ...product,
          effectiveDate: dateOnly(product.effectiveDate),
          expiryDate: product.expiryDate ? dateOnly(product.expiryDate) : null,
        },
      },
    });
  }

  @Post("products/:id/plans")
  createPlan(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.savePlan(req, org, id, body);
  }

  @Patch("products/:id/plans/:plan")
  editPlan(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Param("plan") plan: string,
    @Body() body: unknown,
  ) {
    return this.savePlan(req, org, id, body, parse(resourceId, plan));
  }

  private savePlan(
    req: AuthenticatedRequest,
    org: string,
    id: string,
    body: unknown,
    plan?: string,
  ) {
    return this.write(req, org, true, async (tx, organizationId, actorId) => {
      const productId = parse(resourceId, id);
      const { expectedRevision, ...data } = parse(planInput, body);
      const product = await tx.insuranceProduct.findUnique({
        where: { id: productId },
      });
      if (!product) throw new NotFoundException("Product not found");
      requireRevision(expectedRevision, product.version);
      const before = plan
        ? await tx.insurancePlan.findFirst({ where: { id: plan, productId } })
        : null;
      if (plan && !before) throw new NotFoundException("Plan not found");
      if (data.parentId) {
        const parent = await tx.insurancePlan.findFirst({
          where: { id: data.parentId, productId, parentId: null },
        });
        if (
          !parent ||
          parent.id === plan ||
          (plan &&
            (await tx.insurancePlan.count({ where: { parentId: plan } })))
        )
          throw new BadRequestException(
            "Select a base plan from this product. Plans with variants must remain base plans.",
          );
      }
      const after = plan
        ? await tx.insurancePlan.update({ where: { id: plan }, data })
        : await tx.insurancePlan.create({ data: { ...data, productId } });
      const { version } = await tx.insuranceProduct.update({
        where: { id: productId },
        data: { version: { increment: 1 } },
      });
      await this.snapshot(tx, productId);
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: productId,
          action: plan ? "catalog.plan.updated" : "catalog.plan.created",
          details: { before, after, version },
        },
      });
      return after;
    });
  }

  @Patch("products/:id/availability")
  saveAvailability(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.write(req, org, false, async (tx, organizationId, actorId) => {
      const productId = parse(resourceId, id);
      const { expectedRevision, ...data } = parse(
        productAvailabilityInput,
        body,
      );
      const product = await tx.insuranceProduct.findUnique({
        where: { id: productId },
      });
      if (!product) throw new NotFoundException("Product not found");
      const partnership = await tx.insurerPartnership.findUnique({
        where: {
          organizationId_insurerId: {
            organizationId,
            insurerId: product.insurerId,
          },
        },
      });
      if (!partnership)
        throw new BadRequestException(
          "Configure an insurer partnership for this organization first",
        );
      const key = { productId, partnershipId: partnership.id };
      const where = { productId_partnershipId: key };
      const before = await tx.productAvailability.findUnique({ where });
      requireRevision(expectedRevision, before?.revision ?? 0);
      const saved = await tx.productAvailability.upsert({
        where,
        create: { ...key, insurerId: product.insurerId, ...data },
        update: { ...data, revision: { increment: 1 } },
      });
      await tx.auditEvent.create({
        data: {
          organizationId,
          actorId,
          targetId: productId,
          action: "catalog.availability.saved",
          details: { before, after: data },
        },
      });
      return saved;
    });
  }

  @Get("products/:id/versions")
  @Header("Cache-Control", "no-store")
  async versions(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    await this.read(req, org);
    const where = { productId: parse(resourceId, id) };
    const { page, size } = parse(insurerPage, query);
    const [items, total] = await this.db.$transaction([
      this.db.productVersion.findMany({
        where,
        ...paging(page, size),
        orderBy: { version: "desc" },
      }),
      this.db.productVersion.count({ where }),
    ]);
    return { items, page, size, total };
  }

  @Get("products/:id/audit")
  @Header("Cache-Control", "no-store")
  async audit(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const organizationId = await this.read(req, org);
    const where = {
      organizationId,
      targetId: parse(resourceId, id),
      action: { startsWith: "catalog." },
    };
    const { page, size } = parse(insurerPage, query);
    const [items, total] = await this.db.$transaction([
      this.db.auditEvent.findMany({
        where,
        ...paging(page, size),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { actor: { select: { email: true } } },
      }),
      this.db.auditEvent.count({ where }),
    ]);
    return { items, page, size, total };
  }
}

@Module({ imports: [IdentityModule], controllers: [CatalogController] })
export class CatalogModule {}
