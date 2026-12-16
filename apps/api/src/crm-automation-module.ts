import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Module,
  Param,
  Req,
  UseGuards,
} from "@nestjs/common";
import { configurationPermissions } from "@insurance/contracts";
import { crmId } from "@insurance/validation";
import { IdentityModule } from "./auth/auth.module";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { AuthorizationService } from "./auth/authorization";
import { BusinessConfigurationModule } from "./business-configuration";
import { CrmAutomationService } from "./crm-automation";
import { Database } from "./infrastructure";

@UseGuards(SessionGuard)
@Controller("v1/organizations/:org/business-configuration/crm-automation")
class AutomationMonitoringController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
  ) {}

  @Get("executions")
  async executions(
    @Req() req: AuthenticatedRequest,
    @Param("org") value: string,
  ) {
    const id = crmId.safeParse(value);
    if (!id.success) throw new BadRequestException("Invalid organization");
    const organizationId = id.data;
    await this.auth.requirePermission(
      principalFrom(req),
      configurationPermissions.read,
      { organizationId },
    );
    return this.db.crmAutomationEvent.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        type: true,
        versionId: true,
        status: true,
        correlationId: true,
        attempts: true,
        recoveryCount: true,
        createdAt: true,
        finishedAt: true,
        failureCode: true,
      },
    });
  }
}

@Module({
  imports: [IdentityModule, BusinessConfigurationModule],
  controllers: [AutomationMonitoringController],
  providers: [CrmAutomationService],
  exports: [CrmAutomationService],
})
export class CrmAutomationModule {}
