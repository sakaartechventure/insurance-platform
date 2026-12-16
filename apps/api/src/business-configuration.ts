import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  formKey,
  masterFamily,
  organizationReadPermission,
  productRulesFamily,
} from "@insurance/contracts";
import {
  configurationAction,
  configurationDecision,
  configurationDraft,
  configurationEdit,
  configurationInstant,
  configurationKey,
  configurationRollback,
  resourceId,
} from "@insurance/validation";
import { AuthorizationService } from "./auth/authorization";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { IdentityModule } from "./auth/auth.module";
import { ConfigurationService } from "./configuration-service";
import { SyntheticForms, SyntheticFormsController } from "./synthetic-forms";
import { Database } from "./infrastructure";
import { parse } from "./validation";

const routeId = (value: unknown) => parse(resourceId, value).toLowerCase();

@ApiTags("Business configuration")
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller("v1/organizations/:org/business-configuration")
class ConfigurationController {
  constructor(
    @Inject(ConfigurationService)
    private readonly configuration: ConfigurationService,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
    @Inject(Database) private readonly db: Database,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  directory(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.configuration.directory(principalFrom(req), routeId(org));
  }

  @Get("masters")
  @Header("Cache-Control", "no-store")
  masters(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.configuration.governedDirectory(
      principalFrom(req),
      routeId(org),
      masterFamily,
    );
  }

  @Get("masters/:subject")
  @Header("Cache-Control", "no-store")
  items(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("subject") subject: string,
    @Query("search") search = "",
    @Query("status") status = "",
    @Query("parent") parent?: string,
    @Query("page") pageValue = "1",
    @Query("size") sizeValue = "20",
    @Query("scope") scope = "",
  ) {
    const page = Number(pageValue),
      size = Number(sizeValue);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 1000 ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > 50 ||
      typeof search !== "string" ||
      search.length > 100 ||
      !["", "active", "retired", "unavailable"].includes(status) ||
      !["", "PLATFORM"].includes(scope)
    )
      throw new BadRequestException("Invalid master directory filter or page");
    return this.configuration.masterItems(
      principalFrom(req),
      routeId(org),
      parse(formKey, subject),
      {
        search: search.trim().toLowerCase(),
        status,
        page,
        size,
        platformOnly: scope === "PLATFORM",
        parent:
          parent === undefined || parent === ""
            ? parent
            : parse(formKey, parent),
      },
    );
  }

  @Get("crm-operations")
  @Header("Cache-Control", "no-store")
  crmOperations(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.configuration.crmOperationsDirectory(
      principalFrom(req),
      routeId(org),
    );
  }

  @Get("crm-automation")
  @Header("Cache-Control", "no-store")
  crmAutomation(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.configuration.crmOperationsDirectory(
      principalFrom(req),
      routeId(org),
      true,
    );
  }

  @Get("product-rules")
  @Header("Cache-Control", "no-store")
  productRules(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.configuration.governedDirectory(
      principalFrom(req),
      routeId(org),
      productRulesFamily,
    );
  }

  @Get("product-rules/catalog")
  @Header("Cache-Control", "no-store")
  productCatalog(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("search") search = "",
  ) {
    if (typeof search !== "string" || search.length > 100)
      throw new BadRequestException("Invalid catalog search");
    return this.configuration.productRuleCatalog(
      principalFrom(req),
      routeId(org),
      search.trim(),
    );
  }

  @Get("resolved")
  @Header("Cache-Control", "no-store")
  async resolve(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("at") at?: string,
  ) {
    const organizationId = routeId(org);
    await this.auth.requirePermission(
      principalFrom(req),
      organizationReadPermission,
      { organizationId },
    );
    return this.configuration.resolve(
      this.db,
      organizationId,
      at === undefined ? new Date() : parse(configurationInstant, at),
    );
  }

  @Get("resolved/versions/:id")
  @Header("Cache-Control", "no-store")
  async pinned(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    const organizationId = routeId(org);
    await this.auth.requirePermission(
      principalFrom(req),
      organizationReadPermission,
      { organizationId },
    );
    return this.configuration.pinned(organizationId, routeId(id));
  }

  @Get(":scope/:family/:subject/versions")
  @Header("Cache-Control", "no-store")
  history(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Query("before") before?: string,
  ) {
    const { org, ...key } = params;
    const cursor = before === undefined ? undefined : Number(before);
    if (
      cursor !== undefined &&
      (!Number.isInteger(cursor) || cursor <= 0 || cursor > 2_147_483_647)
    )
      throw new BadRequestException("Invalid history cursor");
    return this.configuration.history(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      cursor,
    );
  }

  @Get(":scope/:family/:subject/versions/:id")
  @Header("Cache-Control", "no-store")
  detail(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
  ) {
    const { org, id, ...key } = params;
    return this.configuration.detail(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      routeId(id),
    );
  }

  @Post(":scope/:family/:subject/preview")
  preview(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    const { org, ...key } = params;
    return this.configuration.preview(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      parse(configurationDraft, body),
    );
  }

  @Post(":scope/:family/:subject/versions")
  create(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    const { org, ...key } = params;
    return this.configuration.save(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      parse(configurationDraft, body),
    );
  }

  @Patch(":scope/:family/:subject/versions/:id")
  edit(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    const { org, id, ...key } = params;
    const { expectedRevision, ...draft } = parse(configurationEdit, body);
    return this.configuration.save(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      draft,
      { id: routeId(id), revision: expectedRevision },
    );
  }

  @Post(":scope/:family/:subject/versions/:id/rollback")
  rollback(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    const { org, id, ...key } = params;
    return this.configuration.rollback(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      routeId(id),
      parse(configurationRollback, body),
    );
  }

  @Post(":scope/:family/:subject/versions/:id/:action")
  transition(
    @Req() req: AuthenticatedRequest,
    @Param() params: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    const { org, id, action, ...key } = params;
    return this.configuration.transition(
      principalFrom(req),
      routeId(org),
      parse(configurationKey, key),
      routeId(id),
      parse(configurationAction, action),
      parse(configurationDecision, body),
    );
  }
}

@Module({
  imports: [IdentityModule],
  controllers: [ConfigurationController, SyntheticFormsController],
  providers: [ConfigurationService, SyntheticForms],
  exports: [ConfigurationService],
})
export class BusinessConfigurationModule {}
