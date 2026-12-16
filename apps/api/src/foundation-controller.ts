import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
  downloadProof,
  foundationHold,
  resourceId,
  syntheticConsent,
  syntheticUpload,
} from "@insurance/validation";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { IdentityModule } from "./auth/auth.module";
import { BusinessConfigurationModule } from "./business-configuration";
import { DocumentStorageModule } from "./document-storage";
import { FoundationService } from "./foundation-service";
import { parse } from "./validation";

const id = (value: unknown) => parse(resourceId, value).toLowerCase();
const context = (req: AuthenticatedRequest, organizationId: string) => ({
  principal: principalFrom(req),
  organizationId: id(organizationId),
  correlationId: req.id,
});

@ApiTags("Privacy, documents and audit")
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller("v1/organizations/:org/foundation")
class FoundationController {
  constructor(
    @Inject(FoundationService) private readonly foundation: FoundationService,
  ) {}

  @Get("privacy")
  privacy(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.foundation.privacy(context(req, org));
  }

  @Get("privacy/export")
  export(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.foundation.privacyExport(context(req, org));
  }

  @Post("privacy/consent")
  consent(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.foundation.consent(
      context(req, org),
      parse(syntheticConsent, body),
    );
  }

  @Get("documents")
  documents(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("before") before?: string,
  ) {
    return this.foundation.documents(
      context(req, org),
      before === undefined ? undefined : id(before),
    );
  }

  @Post("documents")
  upload(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.foundation.upload(
      context(req, org),
      parse(syntheticUpload, body),
    );
  }

  @Get("documents/:document")
  versions(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Query("before") before?: string,
  ) {
    const cursor = before === undefined ? undefined : Number(before);
    if (
      cursor !== undefined &&
      (!Number.isInteger(cursor) || cursor < 1 || cursor > 2_147_483_647)
    )
      throw new BadRequestException("Invalid version cursor");
    return this.foundation.documentHistory(
      context(req, org),
      id(document),
      cursor,
    );
  }

  @Post("documents/:document/versions")
  version(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Body() body: unknown,
  ) {
    return this.foundation.upload(
      context(req, org),
      parse(syntheticUpload, body),
      id(document),
    );
  }

  @Post("documents/:document/versions/:version/recover")
  recover(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Param("version") version: string,
  ) {
    return this.foundation.recover(
      context(req, org),
      id(document),
      id(version),
    );
  }

  @Patch("documents/:document/hold")
  hold(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Body() body: unknown,
  ) {
    return this.foundation.hold(
      context(req, org),
      id(document),
      parse(foundationHold, body),
    );
  }

  @Post("documents/:document/versions/:version/authorize")
  authorize(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Param("version") version: string,
  ) {
    return this.foundation.authorizeDownload(
      context(req, org),
      id(document),
      id(version),
    );
  }

  @Post("documents/:document/versions/:version/download")
  download(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("document") document: string,
    @Param("version") version: string,
    @Body() body: unknown,
  ) {
    return this.foundation.download(
      context(req, org),
      id(document),
      id(version),
      parse(downloadProof, body).token,
    );
  }

  @Get("audit")
  audit(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("before") before?: string,
  ) {
    return this.foundation.reviewAudit(
      context(req, org),
      before === undefined ? undefined : id(before),
    );
  }
}

@Module({
  imports: [IdentityModule, BusinessConfigurationModule, DocumentStorageModule],
  controllers: [FoundationController],
  providers: [FoundationService],
})
export class FoundationModule {}
