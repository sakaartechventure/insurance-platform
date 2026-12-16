import { defineConfig, devices } from "@playwright/test";

const signedInOnly = process.env.PLAYWRIGHT_ONLY_SIGNED_IN === "1";
const crmOperationsFixture = process.env.CRM_OPERATIONS_BROWSER === "1";
const crmAutomationFixture = process.env.CRM_AUTOMATION_BROWSER === "1";
const crmFixture = !!process.env.CRM_BROWSER_SAMPLE || crmOperationsFixture;
const crmOnly = process.env.PLAYWRIGHT_ONLY_CRM === "1";
const marketplaceOnly = !!process.env.MARKETPLACE_TEST_ORIGIN;

export default defineConfig({
  testDir: "./tests/e2e",
  ...(marketplaceOnly && {
    testMatch: [
      "**/marketplace.spec.ts",
      "**/customer-journeys.spec.ts",
      "**/motor-journey.spec.ts",
      "**/health-journey.spec.ts",
      "**/simulator-quotations.spec.ts",
    ],
  }),
  testIgnore: [
    ...(marketplaceOnly ? [] : ["**/marketplace.spec.ts"]),
    ...(process.env.CUSTOMER_BROWSER_TEST === "1"
      ? []
      : ["**/customer-journeys.spec.ts"]),
    ...(process.env.MOTOR_BROWSER_TEST === "1"
      ? []
      : ["**/motor-journey.spec.ts"]),
    ...(process.env.HEALTH_BROWSER_TEST === "1"
      ? []
      : ["**/health-journey.spec.ts"]),
    ...(process.env.SIMULATOR_BROWSER_TEST === "1"
      ? []
      : ["**/simulator-quotations.spec.ts"]),
    ...(signedInOnly ? ["**/foundation.spec.ts"] : []),
    ...(crmOperationsFixture ? [] : ["**/approvals-task-queues.spec.ts"]),
    ...(crmAutomationFixture ? [] : ["**/business-automation.spec.ts"]),
  ],
  outputDir:
    process.env.PLAYWRIGHT_RESULTS_DIR ?? "./test-results/playwright-artifacts",
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
    trace: "off",
  },
  webServer: marketplaceOnly
    ? []
    : [
        ...["website", "partner", "crm", "admin"].flatMap((app, index) =>
          (crmOnly && app !== "crm") ||
          (signedInOnly && app !== "admin" && !(app === "crm" && crmFixture))
            ? []
            : [
                {
                  command: `pnpm --filter @insurance/${app} start`,
                  url: `http://127.0.0.1:${3000 + index}`,
                  reuseExistingServer:
                    process.env.PLAYWRIGHT_REUSE_SERVER === "1" &&
                    !(
                      app === "admin" &&
                      process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED === "1"
                    ),
                  timeout: 120_000,
                },
              ],
        ),
        ...(process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED === "1" ||
        process.env.PLAYWRIGHT_H1_REQUIRED === "1"
          ? [
              {
                command: "pnpm --filter @insurance/api start",
                url: "http://127.0.0.1:4000/health/ready",
                reuseExistingServer:
                  process.env.PLAYWRIGHT_REUSE_SERVER === "1" &&
                  (crmOnly ||
                    process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED !== "1"),
                timeout: 120_000,
              },
            ]
          : []),
      ],
});
