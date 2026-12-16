import {
  Controller,
  Get,
  Header,
  Inject,
  Injectable,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Environment } from "@insurance/config";
import type { Health } from "@insurance/contracts";
import Redis from "ioredis";
import { Database, ENVIRONMENT } from "./infrastructure";
import { DocumentStorage, DocumentStorageModule } from "./document-storage";

@Injectable()
export class Readiness {
  private activeCheck?: Promise<boolean>;
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(DocumentStorage) private readonly storage: DocumentStorage,
  ) {}

  check(): Promise<boolean> {
    this.activeCheck ??= this.probe().finally(() => {
      this.activeCheck = undefined;
    });
    return this.activeCheck;
  }

  private async probe() {
    const results = await Promise.allSettled([
      this.db
        .$transaction(
          (db) =>
            db.$queryRaw<
              { migrated: boolean }[]
            >`SELECT to_regclass('"FoundationDocument"') IS NOT NULL
                 AND to_regclass('"FoundationDocumentVersion"') IS NOT NULL
                 AND to_regclass('"FoundationConsent"') IS NOT NULL
                 AND to_regclass('"FoundationDownload"') IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM "_prisma_migrations"
                   WHERE migration_name = '20261213040000_privacy_documents_audit'
                   AND finished_at IS NOT NULL AND rolled_back_at IS NULL
                 )
                 AND to_regclass('"SyntheticFormResponse"') IS NOT NULL
                 AND to_regclass('"CrmParty"') IS NOT NULL
                 AND to_regclass('"CrmWork"') IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM "_prisma_migrations"
                   WHERE migration_name = '20261214010000_customer_enquiry_crm'
                   AND finished_at IS NOT NULL AND rolled_back_at IS NULL
                 )
                 AND EXISTS (
                   SELECT 1 FROM "_prisma_migrations"
                   WHERE migration_name = '20261213050000_synthetic_forms'
                   AND finished_at IS NOT NULL AND rolled_back_at IS NULL
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM "_prisma_migrations"
                   WHERE finished_at IS NULL AND rolled_back_at IS NULL
                 ) AS migrated`,
          { maxWait: 2000, timeout: 2000 },
        )
        .then((rows) => rows[0]?.migrated === true),
      this.checkRedis(),
      this.storage.ready(),
      fetch(this.env.S3_HEALTH_URL, {
        signal: AbortSignal.timeout(2000),
        redirect: "error",
      }).then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      }),
    ]);
    return results.every(
      (result) => result.status === "fulfilled" && result.value === true,
    );
  }

  private async checkRedis() {
    const redis = new Redis(this.env.REDIS_URL, {
      lazyConnect: true,
      connectTimeout: 2000,
      commandTimeout: 2000,
      retryStrategy: () => null,
    });
    redis.on("error", () => undefined);
    try {
      return (await redis.ping()) === "PONG";
    } finally {
      redis.disconnect();
    }
  }
}

@ApiTags("Health")
@Controller("health")
export class HealthController {
  constructor(@Inject(Readiness) private readonly readiness: Readiness) {}

  @Get()
  @Header("Cache-Control", "no-store")
  live(): Health {
    return { status: "ok" };
  }

  @Get("ready")
  @Header("Cache-Control", "no-store")
  async ready(): Promise<Health> {
    if (!(await this.readiness.check()))
      throw new ServiceUnavailableException({ status: "unavailable" });
    return { status: "ready" };
  }
}

@Module({
  imports: [DocumentStorageModule],
  providers: [Readiness],
  controllers: [HealthController],
})
export class HealthModule {}
