import { Module } from "@nestjs/common";
import {
  AuthController,
  SecuritySessionGuard,
  SessionGuard,
} from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthorizationService } from "./authorization";
import { MfaService } from "./mfa.service";
import { AuthenticationAbuseControl } from "./abuse-control";

@Module({
  providers: [
    AuthService,
    SessionGuard,
    SecuritySessionGuard,
    AuthorizationService,
    MfaService,
    AuthenticationAbuseControl,
  ],
  controllers: [AuthController],
  exports: [
    SessionGuard,
    AuthService,
    AuthorizationService,
    AuthenticationAbuseControl,
  ],
})
export class IdentityModule {}
