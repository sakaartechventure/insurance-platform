import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import { simulatorConsent, simulatorLookup } from "@insurance/contracts";
import {
  customerDraftCancel,
  customerDraftEdit,
  customerDraftStart,
  customerMotorSelection,
  customerHealthSelection,
  customerHealthStart,
  customerMotorStart,
  customerPreference,
  customerSelection,
  loginInput,
  resourceId,
} from "@insurance/validation";
import type { FastifyReply, FastifyRequest } from "fastify";
import { AuthenticationAbuseControl } from "./auth/abuse-control";
import { IdentityModule } from "./auth/auth.module";
import { activeSession, AuthService, lockUser } from "./auth/auth.service";
import { clientAddressReader } from "./auth/client-address";
import { sessionDigest } from "./auth/credentials";
import { BusinessConfigurationModule } from "./business-configuration";
import { CustomerJourneys, type CustomerContext } from "./customer-journeys";
import { CustomerQuotations } from "./customer-quotations";
import { localFoundation } from "./document-storage";
import { Database, ENVIRONMENT } from "./infrastructure";
import { MarketplaceModule } from "./marketplace";
import { ProvidersModule } from "./providers";
import { SimulatorData } from "./simulator-data";
import { parse } from "./validation";

@Controller("v1/customer")
class CustomerController {
  private readonly address: ReturnType<typeof clientAddressReader>;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AuthenticationAbuseControl)
    private readonly abuse: AuthenticationAbuseControl,
    @Inject(CustomerJourneys) private readonly journeys: CustomerJourneys,
    @Inject(CustomerQuotations) private readonly quotations: CustomerQuotations,
    @Inject(SimulatorData) private readonly simulator: SimulatorData,
  ) {
    this.address = clientAddressReader(env);
  }

  private get cookie() {
    return this.env.CUSTOMER_BROWSER_ORIGIN?.startsWith("https:")
      ? "__Host-insurance-customer"
      : "insurance-customer-local";
  }

  private async organization(request: FastifyRequest) {
    const origin = this.env.CUSTOMER_BROWSER_ORIGIN;
    if (
      !origin ||
      !this.env.MARKETPLACE_ORGANIZATION_CODE ||
      !localFoundation(this.env)
    )
      throw new NotFoundException();
    if (
      request.headers["x-customer-browser"] !== "1" ||
      request.headers.authorization ||
      (request.method !== "GET" && request.headers.origin !== origin) ||
      (request.headers.origin !== undefined &&
        request.headers.origin !== origin)
    )
      throw new ForbiddenException("Browser request origin was rejected");

    const organization = await this.db.organization.findFirst({
      where: { code: this.env.MARKETPLACE_ORGANIZATION_CODE, active: true },
      select: { id: true },
    });
    if (!organization) throw new NotFoundException();
    return organization.id;
  }

  private token(request: FastifyRequest) {
    const prefix = this.cookie + "=";
    const cookies = request.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .filter((part) => part.startsWith(prefix));
    const token =
      cookies?.length === 1 ? cookies[0]!.slice(prefix.length) : undefined;
    return token?.match(/^[A-Za-z0-9_-]{43}$/) ? token : undefined;
  }

  private setCookie(reply: FastifyReply, token = "", expiresAt?: string) {
    const maxAge = expiresAt
      ? Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000))
      : 0;
    reply.header(
      "Set-Cookie",
      [
        this.cookie + "=" + token,
        "Path=/",
        "HttpOnly",
        "SameSite=Strict",
        "Max-Age=" + maxAge,
        ...(this.cookie.startsWith("__Host-") ? ["Secure"] : []),
      ].join("; "),
    );
  }

  private async withSession<T>(
    request: FastifyRequest,
    run: (context: CustomerContext) => Promise<T>,
  ) {
    const organizationId = await this.organization(request);
    const token = this.token(request);
    if (!token) throw new UnauthorizedException();
    const customerAccount = {
      organizationId,
      active: true,
      organization: { active: true },
    };
    const candidate = await this.db.session.findUnique({
      where: { tokenDigest: sessionDigest(token), customerAccount },
      select: { customerAccountId: true },
    });
    if (!candidate?.customerAccountId) throw new UnauthorizedException();
    const customerId = candidate.customerAccountId;
    const actor = await this.auth.authenticate(
      "Bearer " + token,
      true,
      false,
      customerId,
    );
    return this.db.$transaction(async (tx) => {
      if (request.method !== "GET") await lockUser(tx, actor.userId);
      const now = new Date();
      const session = await tx.session.findFirst({
        where: {
          id: actor.sessionId,
          userId: actor.userId,
          tokenDigest: actor.tokenDigest,
          ...activeSession(now, customerId),
          customerAccount,
        },
        include: { customerAccount: true, user: { select: { email: true } } },
      });
      if (!session?.customerAccount) throw new UnauthorizedException();
      return run({
        tx,
        now,
        organizationId,
        customer: session.customerAccount,
        session,
        correlationId: request.id,
      });
    });
  }

  @Post("login")
  @HttpCode(200)
  async login(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const org = await this.organization(request);
    const { email, password } = parse(loginInput, body);
    await this.abuse.check("customerLogin", this.address(request), email);
    const result = await this.auth.login(
      email,
      password,
      true,
      this.token(request),
      false,
      org,
    );
    this.setCookie(reply, result.accessToken, result.expiresAt);
    return { expiresAt: result.expiresAt };
  }

  @Post("logout")
  @HttpCode(200)
  async logout(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    try {
      await this.withSession(request, async (context) => {
        await context.tx.session.update({
          where: { id: context.session.id },
          data: { revokedAt: context.now },
        });
        await this.journeys.audit(
          context,
          "customer.session.revoked",
          context.session.id,
        );
      });
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
    this.setCookie(reply);
    return { signedOut: true };
  }

  @Get("account")
  account(@Req() request: FastifyRequest) {
    return this.withSession(request, (context) =>
      this.journeys.account(context),
    );
  }

  @Patch("preferences")
  preference(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, (context) =>
      this.journeys.preference(context, parse(customerPreference, body)),
    );
  }

  @Post("selection")
  @HttpCode(200)
  selection(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, async (context) => {
      const { product, plan, notice } = await this.journeys.selection(
        context,
        parse(customerSelection, body),
      );
      return { product: product.name, plan: plan.name, notice };
    });
  }

  @Post("drafts")
  start(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, (context) =>
      this.journeys.start(context, parse(customerDraftStart, body)),
    );
  }

  @Post("motor/selection")
  @HttpCode(200)
  motorSelection(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, async (context) => {
      const { notice } = await this.journeys.motorSelection(
        context,
        parse(customerMotorSelection, body).category,
      );
      return { notice };
    });
  }

  @Post("motor/drafts")
  startMotor(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, (context) =>
      this.journeys.startMotor(context, parse(customerMotorStart, body)),
    );
  }

  @Post("health/selection")
  @HttpCode(200)
  healthSelection(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, async (context) => {
      const { entry } = parse(customerHealthSelection, body);
      const { notice, form } = await this.journeys.healthSelection(
        context,
        entry,
      );
      return {
        notice,
        title: form.bundle.fields
          .find(({ key }) => key === "health_entry")
          ?.options.find(({ key }) => key === entry)?.label,
      };
    });
  }

  @Post("health/drafts")
  startHealth(@Req() request: FastifyRequest, @Body() body: unknown) {
    return this.withSession(request, (context) =>
      this.journeys.startHealth(context, parse(customerHealthStart, body)),
    );
  }

  @Get("drafts/:id")
  draft(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.withSession(request, (context) =>
      this.journeys.draft(context, parse(resourceId, id)),
    );
  }

  @Patch("drafts/:id")
  edit(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.withSession(request, (context) =>
      this.journeys.edit(
        context,
        parse(resourceId, id),
        parse(customerDraftEdit, body),
      ),
    );
  }

  @Post("drafts/:id/cancel")
  @HttpCode(200)
  cancel(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.withSession(request, (context) =>
      this.journeys.cancel(
        context,
        parse(resourceId, id),
        parse(customerDraftCancel, body).revision,
      ),
    );
  }

  @Get("drafts/:id/quotes")
  latestQuotation(@Req() request: FastifyRequest, @Param("id") id: string) {
    return this.withSession(request, (context) =>
      this.quotations.latest(context, parse(resourceId, id)),
    ).then((quotation) => ({ quotation }));
  }

  @Get("simulator/health")
  async simulatorHealth(@Req() request: FastifyRequest) {
    const data = await this.withSession(request, (context) =>
      this.simulator.load(context),
    );
    if (!data) return { status: "unconfigured" };
    return this.quotations.providerHealth({
      dataVersion: data.manifest.dataVersion,
      pricingVersion: data.manifest.pricingVersion,
    });
  }

  @Get("drafts/:id/quotes/:quoteId")
  quotation(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Param("quoteId") quoteId: string,
  ) {
    return this.withSession(request, (context) =>
      this.quotations.latest(
        context,
        parse(resourceId, id),
        parse(resourceId, quoteId),
      ),
    );
  }

  @Post("drafts/:id/quotes")
  @HttpCode(200)
  async requestQuotation(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const draftId = parse(resourceId, id);
    const input = parse(simulatorConsent, body);
    const reservation = await this.withSession(request, (context) =>
      this.quotations.reserve(context, draftId, input),
    );
    if (!reservation.task) return reservation.existing;
    const task = reservation.task;
    const outcomes = await this.quotations.execute(task);
    return this.withSession(request, (context) =>
      this.quotations.finish(
        context,
        draftId,
        task.id,
        task.leaseUntil,
        outcomes,
      ),
    );
  }

  @Post("drafts/:id/registration")
  @HttpCode(200)
  async lookupRegistration(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const task = await this.withSession(request, (context) =>
      this.quotations.lookupRequest(
        context,
        parse(resourceId, id),
        parse(simulatorLookup, body),
      ),
    );
    return this.quotations.lookup(task);
  }
}

@Module({
  imports: [
    IdentityModule,
    BusinessConfigurationModule,
    MarketplaceModule,
    ProvidersModule,
  ],
  controllers: [CustomerController],
  providers: [CustomerJourneys, CustomerQuotations, SimulatorData],
})
export class CustomerModule {}
