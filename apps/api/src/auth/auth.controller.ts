import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Environment } from "@insurance/config";
import {
  loginInput,
  passwordConfirmation,
  recoveryInput,
  resourceId,
  totpConfirmation,
} from "@insurance/validation";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ENVIRONMENT } from "../infrastructure";
import { AuthService, type SessionPrincipal } from "./auth.service";
import { AuthenticationAbuseControl } from "./abuse-control";
import {
  browserCall,
  browserToken,
  crmBrowser,
  setSessionCookie,
} from "./browser-transport";
import { MfaService } from "./mfa.service";
import { clientAddressReader } from "./client-address";

export type AuthenticatedRequest = FastifyRequest & {
  principal?: SessionPrincipal;
};

export function principalFrom(request: AuthenticatedRequest): SessionPrincipal {
  if (!request.principal) throw new UnauthorizedException();
  return { ...request.principal, correlationId: request.id };
}

@Injectable()
export class SecuritySessionGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {}

  protected allowPending = true;

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const browser = browserCall(request);
    const cookie = browser ? browserToken(request, this.env) : undefined;
    const principal = await this.auth.authenticate(
      browser
        ? cookie
          ? "Bearer " + cookie
          : undefined
        : request.headers.authorization,
      browser,
      crmBrowser(request),
    );
    if (!this.allowPending && principal.mfaRequired)
      throw new ForbiddenException("Verify your authenticator to continue");
    request.principal = principal;
    return true;
  }
}

@Injectable()
export class SessionGuard extends SecuritySessionGuard {
  protected override allowPending = false;
}

function validated<T>(
  schema: {
    safeParse: (
      input: unknown,
    ) => { success: true; data: T } | { success: false };
  },
  input: unknown,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException("Invalid security input");
  return parsed.data;
}

@ApiTags("Sessions")
@Controller("v1/session")
export class AuthController {
  private readonly clientAddress: ReturnType<typeof clientAddressReader>;

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(AuthenticationAbuseControl)
    private readonly abuse: AuthenticationAbuseControl,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {
    this.clientAddress = clientAddressReader(env);
  }

  private response(
    request: FastifyRequest,
    reply: FastifyReply,
    {
      accessToken,
      expiresAt,
      ...data
    }: {
      accessToken: string;
      expiresAt: string;
      mfaRequired?: boolean;
      recoveryCodes?: string[];
    },
  ) {
    if (!browserCall(request)) return { accessToken, expiresAt, ...data };
    setSessionCookie(reply, this.env, accessToken, expiresAt, request);
    return { expiresAt, ...data };
  }

  @Post()
  @HttpCode(200)
  async login(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const { email, password } = validated(loginInput, body);
    await this.abuse.check("login", this.clientAddress(request), email);
    const browser = browserCall(request);
    return this.response(
      request,
      reply,
      await this.auth.login(
        email,
        password,
        browser,
        browser ? browserToken(request, this.env) : undefined,
        crmBrowser(request),
      ),
    );
  }

  @Get()
  @UseGuards(SecuritySessionGuard)
  current(@Req() request: AuthenticatedRequest) {
    const principal = principalFrom(request);
    return browserCall(request)
      ? this.mfa.status(principal)
      : { userId: principal.userId };
  }

  @Get("security")
  @UseGuards(SecuritySessionGuard)
  security(@Req() request: AuthenticatedRequest) {
    return this.mfa.status(principalFrom(request));
  }

  @Post("logout")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(204)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.auth.logout(principalFrom(request));
    if (browserCall(request))
      setSessionCookie(reply, this.env, "", undefined, request);
  }

  @Get("sessions")
  @UseGuards(SessionGuard)
  sessions(@Req() request: AuthenticatedRequest) {
    return this.auth.sessions(principalFrom(request));
  }

  @Post("sessions/revoke-all")
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async revokeAll(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.auth.logout(principalFrom(request), "all");
    if (browserCall(request))
      setSessionCookie(reply, this.env, "", undefined, request);
  }

  @Post("sessions/:id/revoke")
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async revoke(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param("id") id: string,
  ) {
    const principal = principalFrom(request);
    const target = validated(resourceId, id);
    await this.auth.logout(principal, target);
    if (target === principal.sessionId && browserCall(request))
      setSessionCookie(reply, this.env, "", undefined, request);
  }

  @Post("mfa/enrollment")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(200)
  async enrollment(
    @Req() request: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "challenge",
      this.clientAddress(request),
      principal.userId,
    );
    return this.mfa.beginEnrollment(
      principal,
      validated(passwordConfirmation, body).password,
    );
  }

  @Post("mfa/challenge")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(200)
  async challenge(@Req() request: AuthenticatedRequest) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "challenge",
      this.clientAddress(request),
      principal.userId,
    );
    return this.mfa.beginVerification(principal);
  }

  @Post("mfa/confirm")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(200)
  confirm(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    return this.verify(request, reply, body, "ENROLL");
  }

  @Post("mfa/verify")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(200)
  stepUp(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    return this.verify(request, reply, body, "VERIFY");
  }

  private async verify(
    request: AuthenticatedRequest,
    reply: FastifyReply,
    body: unknown,
    purpose: "ENROLL" | "VERIFY",
  ) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "verification",
      this.clientAddress(request),
      principal.userId,
    );
    const { challengeId, code } = validated(totpConfirmation, body);
    return this.response(
      request,
      reply,
      await this.mfa.complete(principal, purpose, challengeId, code),
    );
  }

  @Post("mfa/recovery-codes")
  @UseGuards(SessionGuard)
  @HttpCode(200)
  async recoveryCodes(@Req() request: AuthenticatedRequest) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "recovery",
      this.clientAddress(request),
      principal.userId,
    );
    return this.mfa.regenerate(principal);
  }

  @Post("mfa/revoke")
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async revokeFactor(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "verification",
      this.clientAddress(request),
      principal.userId,
    );
    await this.mfa.revokeFactor(
      principal,
      validated(passwordConfirmation, body).password,
    );
    if (browserCall(request)) setSessionCookie(reply, this.env);
  }

  @Post("recovery")
  @UseGuards(SecuritySessionGuard)
  @HttpCode(200)
  async recover(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body() body: unknown,
  ) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "recovery",
      this.clientAddress(request),
      principal.userId,
    );
    return this.response(
      request,
      reply,
      await this.mfa.recover(principal, validated(recoveryInput, body).code),
    );
  }

  @Get("recovery")
  @UseGuards(SessionGuard)
  pendingRecoveries(@Req() request: AuthenticatedRequest) {
    return this.mfa.pending(principalFrom(request));
  }

  @Post("recovery/:id/approve")
  @UseGuards(SessionGuard)
  @HttpCode(204)
  async approveRecovery(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
  ) {
    const principal = principalFrom(request);
    await this.abuse.check(
      "recovery",
      this.clientAddress(request),
      principal.userId,
    );
    await this.mfa.approve(principal, validated(resourceId, id));
  }
}
