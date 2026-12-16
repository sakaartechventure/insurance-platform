import {
  BadRequestException,
  Body,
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
import { organizationReadPermission } from "@insurance/contracts";
import { resourceId } from "@insurance/validation";
import {
  assignmentInput,
  assignmentListInput,
  listInput,
  profileInput,
  unitInput,
  employeeCreate,
  employeeProfile,
  employeeAssignment,
  employeeList,
  employeeAccount,
  activateEmployee,
  roleInput,
  roleList,
  roleStatus,
  grantList,
  grantInput,
  accessInput,
} from "@insurance/validation";
import {
  SessionGuard,
  principalFrom,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { IdentityModule } from "./auth/auth.module";
import { AuthorizationService } from "./auth/authorization";
import { Database } from "./infrastructure";
import { OrganizationManagement } from "./organization-management";
import { Employees } from "./employees";
import { Roles } from "./roles";
import { CrmAutomationModule } from "./crm-automation-module";
import { parse } from "./validation";

@ApiTags("Organizations")
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller("v1/organizations")
export class OrganizationController {
  constructor(
    @Inject(AuthorizationService)
    private readonly authorization: AuthorizationService,
    @Inject(Database) private readonly db: Database,
    @Inject(OrganizationManagement)
    private readonly management: OrganizationManagement,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  organizations(@Req() req: AuthenticatedRequest) {
    return this.management.organizations(principalFrom(req));
  }

  @Get(":id/capabilities")
  @Header("Cache-Control", "no-store")
  capabilities(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.management.capabilities(
      principalFrom(req),
      parse(resourceId, id),
    );
  }

  @Get(":id/profile")
  @Header("Cache-Control", "no-store")
  profile(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.management.profile(principalFrom(req), parse(resourceId, id));
  }

  @Patch(":id/profile")
  profileUpdate(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.management.updateProfile(
      principalFrom(req),
      parse(resourceId, id),
      parse(profileInput, body),
    );
  }

  @Get(":id/units")
  @Header("Cache-Control", "no-store")
  units(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    return this.management.units(
      principalFrom(req),
      parse(resourceId, id),
      parse(listInput, query),
    );
  }

  @Get(":id/hierarchy")
  @Header("Cache-Control", "no-store")
  hierarchy(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.management.hierarchy(principalFrom(req), parse(resourceId, id));
  }

  @Post(":id/units")
  createUnit(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.management.saveUnit(
      principalFrom(req),
      parse(resourceId, id),
      parse(unitInput, body),
    );
  }

  @Patch(":id/units/:unit")
  updateUnit(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Param("unit") unit: string,
    @Body() body: unknown,
  ) {
    return this.management.saveUnit(
      principalFrom(req),
      parse(resourceId, id),
      parse(unitInput, body),
      parse(resourceId, unit),
    );
  }

  @Get(":id/assignment-units")
  @Header("Cache-Control", "no-store")
  assignmentUnits(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.management.assignmentUnits(
      principalFrom(req),
      parse(resourceId, id),
    );
  }

  @Get(":id/people")
  @Header("Cache-Control", "no-store")
  people(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Query("search") search: unknown,
  ) {
    return this.management.people(
      principalFrom(req),
      parse(resourceId, id),
      parse(listInput, { search }).search ?? "",
    );
  }

  @Get(":id/assignments")
  @Header("Cache-Control", "no-store")
  assignments(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    return this.management.assignments(
      principalFrom(req),
      parse(resourceId, id),
      parse(assignmentListInput, query),
    );
  }

  @Post(":id/assignments")
  assign(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.management.changeAssignment(
      principalFrom(req),
      parse(resourceId, id),
      parse(assignmentInput, body),
    );
  }

  @Post(":id/assignments/:assignment/end")
  endAssignment(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Param("assignment") assignment: string,
  ) {
    return this.management.changeAssignment(
      principalFrom(req),
      parse(resourceId, id),
      undefined,
      parse(resourceId, assignment),
    );
  }

  @Get(":id")
  @Header("Cache-Control", "no-store")
  async get(@Param("id") id: string, @Req() request: AuthenticatedRequest) {
    if (!resourceId.safeParse(id).success)
      throw new BadRequestException("Invalid organization ID");
    await this.authorization.requirePermission(
      principalFrom(request),
      organizationReadPermission,
      { organizationId: id },
    );
    const organization = await this.db.organization.findUnique({
      where: { id },
      select: { id: true, code: true, name: true },
    });
    if (!organization) throw new NotFoundException();
    return organization;
  }
}

@Controller("v1/organizations/:organization/employees")
@ApiTags("Employees")
@ApiBearerAuth()
@UseGuards(SessionGuard)
class EmployeeController {
  constructor(@Inject(Employees) private readonly employees: Employees) {}

  @Get()
  @Header("Cache-Control", "no-store")
  list(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Query() query: unknown,
  ) {
    return this.employees.list(
      principalFrom(req),
      parse(resourceId, org),
      parse(employeeList, query),
    );
  }

  @Get("options")
  @Header("Cache-Control", "no-store")
  options(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Query("search") search: unknown,
  ) {
    const searchTerm = parse(listInput, { search }).search;
    return this.employees.options(
      principalFrom(req),
      parse(resourceId, org),
      searchTerm,
    );
  }

  @Get(":id")
  @Header("Cache-Control", "no-store")
  detail(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Param("id") id: string,
  ) {
    return this.employees.detail(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
    );
  }

  @Post()
  create(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Body() body: unknown,
  ) {
    return this.employees.create(
      principalFrom(req),
      parse(resourceId, org),
      parse(employeeCreate, body),
    );
  }

  @Patch(":id")
  edit(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.employees.update(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
      parse(employeeProfile, body),
    );
  }

  @Post(":id/transfer")
  transfer(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.employees.transfer(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
      parse(employeeAssignment, body),
    );
  }

  @Post(":id/account")
  account(
    @Req() req: AuthenticatedRequest,
    @Param("organization") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.employees.account(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
      parse(employeeAccount, body).action,
    );
  }
}

@Controller("v1/employee-invitations")
class EmployeeActivationController {
  constructor(@Inject(Employees) private readonly employees: Employees) {}

  @Post("activate")
  @Header("Cache-Control", "no-store")
  activate(@Body() body: unknown) {
    return this.employees.activate(parse(activateEmployee, body));
  }
}

@Controller("v1/organizations/:org/access")
@ApiTags("Role administration")
@ApiBearerAuth()
@UseGuards(SessionGuard)
class RolesController {
  constructor(@Inject(Roles) private readonly roles: Roles) {}

  @Get("roles")
  @Header("Cache-Control", "no-store")
  list(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.roles.list(
      principalFrom(req),
      parse(resourceId, org),
      parse(roleList, query),
    );
  }

  @Get("roles/:id")
  @Header("Cache-Control", "no-store")
  role(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.roles.role(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
    );
  }

  @Post("roles")
  create(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() data: unknown,
  ) {
    return this.roles.save(
      principalFrom(req),
      parse(resourceId, org),
      parse(roleInput, data),
    );
  }

  @Patch("roles/:id")
  edit(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() data: unknown,
  ) {
    return this.roles.save(
      principalFrom(req),
      parse(resourceId, org),
      parse(roleInput, data),
      parse(resourceId, id),
    );
  }

  @Post("roles/:id/status")
  status(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() data: unknown,
  ) {
    return this.roles.status(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
      parse(roleStatus, data).active,
    );
  }

  @Get("catalog")
  @Header("Cache-Control", "no-store")
  catalog(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.roles.catalog(principalFrom(req), parse(resourceId, org));
  }

  @Get("options")
  @Header("Cache-Control", "no-store")
  options(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("search") search: unknown,
  ) {
    return this.roles.options(
      principalFrom(req),
      parse(resourceId, org),
      parse(roleList, { search }).search ?? "",
    );
  }

  @Get("grants")
  @Header("Cache-Control", "no-store")
  grants(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.roles.grants(
      principalFrom(req),
      parse(resourceId, org),
      parse(grantList, query),
    );
  }

  @Post("grants")
  grant(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() data: unknown,
  ) {
    return this.roles.grant(
      principalFrom(req),
      parse(resourceId, org),
      parse(grantInput, data),
    );
  }

  @Post("grants/:id/revoke")
  revoke(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.roles.revoke(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
    );
  }

  @Get("effective/:id")
  @Header("Cache-Control", "no-store")
  inspect(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    return this.roles.inspect(
      principalFrom(req),
      parse(resourceId, org),
      parse(resourceId, id),
      parse(accessInput, query).unitId,
    );
  }

  @Get("audit")
  @Header("Cache-Control", "no-store")
  history(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    const { page, size } = parse(roleList, query);
    return this.roles.history(
      principalFrom(req),
      parse(resourceId, org),
      page,
      size,
    );
  }
}

@Module({
  imports: [IdentityModule, CrmAutomationModule],
  controllers: [
    OrganizationController,
    EmployeeController,
    EmployeeActivationController,
    RolesController,
  ],
  providers: [OrganizationManagement, Employees, Roles],
})
export class OrganizationModule {}
