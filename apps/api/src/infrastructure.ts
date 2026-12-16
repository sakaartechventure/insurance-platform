import {
  Global,
  Injectable,
  Module,
  type OnModuleDestroy,
} from "@nestjs/common";
import { readEnvironment } from "@insurance/config";
import { PrismaClient } from "@insurance/database";

export const ENVIRONMENT = Symbol("API environment");

@Injectable()
export class Database extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

@Global()
@Module({
  providers: [
    Database,
    { provide: ENVIRONMENT, useFactory: () => readEnvironment() },
  ],
  exports: [Database, ENVIRONMENT],
})
export class InfrastructureModule {}
