import "reflect-metadata";
import { randomUUID } from "node:crypto";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import {
  ArgumentsHost,
  Catch,
  HttpException,
  Logger,
  Module,
} from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import { NestFactory } from "@nestjs/core";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { Environment } from "@insurance/config";
import { Database, ENVIRONMENT, InfrastructureModule } from "./infrastructure";
import { HealthModule } from "./health";
import { IdentityModule } from "./auth/auth.module";
import { OrganizationModule } from "./organization";
import { CatalogModule } from "./catalog";
import { CustomerModule } from "./customer";
import { MarketplaceModule } from "./marketplace";
import { BusinessConfigurationModule } from "./business-configuration";
import { InsuranceModule } from "./insurance";
import { ProvidersModule } from "./providers";
import { browserCall, validateBrowserRequest } from "./auth/browser-transport";
import type { AuthenticatedRequest } from "./auth/auth.controller";
import { auditSecurity } from "./auth/auth.service";
import { clientAddressReader } from "./auth/client-address";
import { FoundationModule } from "./foundation-controller";
import { CrmModule } from "./crm";
import type { FastifyReply, FastifyRequest } from "fastify";

@Catch()
class SafeExceptionFilter extends BaseExceptionFilter {
  private readonly log = new Logger("API");

  override catch(error: unknown, host: ArgumentsHost) {
    if (error instanceof HttpException || this.isHttpError(error)) {
      super.catch(error, host);
      return;
    }
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    this.log.error(`Unhandled request failure [${request.id}]`);
    if (!reply.sent)
      void reply
        .code(500)
        .send({ statusCode: 500, message: "Internal server error" });
  }
}

@Module({
  imports: [
    InfrastructureModule,
    HealthModule,
    IdentityModule,
    OrganizationModule,
    InsuranceModule,
    CatalogModule,
    MarketplaceModule,
    CustomerModule,
    BusinessConfigurationModule,
    FoundationModule,
    CrmModule,
    ProvidersModule,
  ],
})
export class AppModule {}

export async function configureApi(
  app: NestFastifyApplication,
  env: Environment,
) {
  await app.register(helmet, { global: true });
  app.useGlobalFilters(new SafeExceptionFilter(app.getHttpAdapter()));
  const clientAddress = clientAddressReader(env);
  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    keyGenerator: clientAddress,
  });
  const attempts = app
    .getHttpAdapter()
    .getInstance()
    .createRateLimit({
      max: 10,
      timeWindow: "1 minute",
      keyGenerator: (request) => `login:${clientAddress(request)}`,
    });
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onRequest", async (request, reply) => {
      if (request.url.startsWith("/v1/")) {
        reply.header("Cache-Control", "no-store");
      }
      if (browserCall(request)) {
        try {
          validateBrowserRequest(request, env);
        } catch {
          await reply.code(403).send({
            statusCode: 403,
            message: "Browser request origin was rejected",
          });
          return;
        }
      }
      if (
        request.method !== "POST" ||
        request.routeOptions.url !== "/v1/session"
      )
        return;
      const result = await attempts(request);
      if (!result.isAllowed && result.isExceeded) {
        await reply
          .header("Retry-After", String(Math.ceil(result.ttl / 1000)))
          .code(429)
          .send({ statusCode: 429, message: "Too many requests" });
      }
    });
  const db = app.get(Database);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onResponse", async (request, reply) => {
      const actor = (request as AuthenticatedRequest).principal;
      if (
        actor &&
        reply.statusCode === 403 &&
        request.url.startsWith("/v1/organizations/")
      ) {
        await auditSecurity(
          db,
          actor.userId,
          "access.rejected",
          undefined,
          request.id,
        ).catch(() => {
          request.log.warn("Could not record access rejection");
        });
      }
    });

  if (env.CORS_ORIGINS.length) {
    app.enableCors({
      origin: env.CORS_ORIGINS,
      credentials: false,
      methods: ["GET", "POST", "PATCH", "PUT"],
      allowedHeaders: ["Authorization", "Content-Type"],
    });
  }

  if (env.NODE_ENV === "development") {
    const config = new DocumentBuilder()
      .setTitle("Insurance Distribution API")
      .setVersion("1.0")
      .addBearerAuth()
      .build();
    SwaggerModule.setup("docs", app, () =>
      SwaggerModule.createDocument(app, config),
    );
  }
}

export async function createApi() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      bodyLimit: 32 * 1024,
      requestIdHeader: false,
      genReqId: () => randomUUID(),
      skipMiddie: true,
      trustProxy: false,
    }),
    { abortOnError: false },
  );
  const env = app.get<Environment>(ENVIRONMENT);
  await configureApi(app, env);
  app.enableShutdownHooks();
  return { app, env };
}
