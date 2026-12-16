import "reflect-metadata";
import { setTimeout as delay } from "node:timers/promises";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { CrmAutomationModule } from "./crm-automation-module";
import { CrmAutomationService } from "./crm-automation";
import { InfrastructureModule } from "./infrastructure";

@Module({ imports: [InfrastructureModule, CrmAutomationModule] })
class AutomationWorkerModule {}

async function start() {
  const app = await NestFactory.createApplicationContext(
    AutomationWorkerModule,
    {
      logger: ["error", "warn"],
      abortOnError: false,
    },
  );
  const worker = app.get(CrmAutomationService);
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    while (!stopping) {
      let processed = false;
      try {
        processed = await worker.processOne();
      } catch {
        console.error("Automation worker could not advance the outbox");
      }
      try {
        processed = (await worker.processSchedule()) || processed;
      } catch {
        console.error("Automation worker could not advance the SLA schedule");
        await delay(2_000);
      }
      if (!processed && !stopping) await delay(1_000);
    }
  } finally {
    await app.close();
  }
}

void start().catch(() => {
  console.error("Automation worker startup failed");
  process.exitCode = 1;
});
