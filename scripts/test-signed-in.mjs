import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { generateSecret } from "otplib";

const settings = {
  ...parseEnv(readFileSync(new URL("../.env", import.meta.url), "utf8")),
  ...process.env,
};
const database = new URL(settings.DATABASE_URL);
if (
  settings.NODE_ENV !== "development" ||
  settings.PROVIDER_ENVIRONMENT !== "MOCK" ||
  !["localhost", "127.0.0.1"].includes(database.hostname) ||
  !["/insurance_dev", "/insurance_test"].includes(database.pathname) ||
  settings.API_HOST !== "127.0.0.1" ||
  settings.API_PORT !== "4000"
) {
  throw new Error(
    "Signed-in fixtures require a local development MOCK API and database",
  );
}
const password = randomUUID();
const runId = randomUUID().slice(0, 8);
const h3Only = process.argv.includes("--h3-only");
const h4Only = process.argv.includes("--h4-only");
const e1Only = process.argv.includes("--e1-only");
const e2Only = process.argv.includes("--e2-only");
const e3Only = process.argv.includes("--e3-only");
const e4Only = process.argv.includes("--e4-only");
if ([h3Only, h4Only, e1Only, e2Only, e3Only, e4Only].filter(Boolean).length > 1)
  throw new Error("Choose one focused signed-in suite");
const focused = h3Only || h4Only || e1Only || e2Only || e3Only || e4Only;
const windows = process.platform === "win32";
const env = {
  ...process.env,
  PLAYWRIGHT_SIGNED_IN_REQUIRED: "1",
  PLAYWRIGHT_ONLY_SIGNED_IN:
    focused || process.argv.includes("--signed-in-only") ? "1" : "0",
  PLAYWRIGHT_ONLY_CRM: e3Only ? "1" : "0",
  CRM_OPERATIONS_BROWSER: e4Only ? "1" : "0",
  ADMIN_API_URL: "http://127.0.0.1:4000",
  ADMIN_BROWSER_ORIGIN: "http://127.0.0.1:3003",
  // Ephemeral proofs are scoped to the local child processes.
  ADMIN_TRUST_EDGE_IP: "1",
  ADMIN_EDGE_SHARED_SECRET: randomBytes(32).toString("hex"),
  API_TRUSTED_PROXIES: "127.0.0.1",
  API_PROXY_SHARED_SECRET: randomBytes(32).toString("hex"),
  PLAYWRIGHT_RESULTS_DIR: e4Only
    ? `test-results/approvals-task-queues/${runId}/playwright`
    : `test-results/h2-regressions/${runId}/playwright`,
};

function pnpm(args, childEnvironment) {
  const command = windows ? ["pnpm.cmd", ...args].join(" ") : "pnpm";
  const result = spawnSync(command, windows ? [] : args, {
    env: childEnvironment,
    stdio: "inherit",
    // On Windows the installed pnpm launcher is a batch file. Arguments below
    // are fixed, and fixture credentials are passed only by environment.
    shell: windows,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!focused || e3Only) {
  const args = [
    "--filter",
    "@insurance/api",
    "exec",
    "node",
    "test/crm-fixture.cjs",
  ];
  const secrets = [generateSecret(), generateSecret()];
  const result = spawnSync(
    windows ? ["pnpm.cmd", ...args].join(" ") : "pnpm",
    windows ? [] : args,
    {
      env: {
        ...settings,
        CRM_DEMO_PASSWORD: password,
        CRM_DEMO_TOTP: secrets[0],
        CRM_DEMO_SECOND_TOTP: secrets[1],
      },
      encoding: "utf8",
      shell: windows,
    },
  );
  const record = result.stdout
    ?.split(/\r?\n/)
    .find((line) => line.startsWith("CRM_DEMO_USERS="));
  if (result.status !== 0 || !record)
    throw new Error(
      "CRM fixture provisioning failed. " + (result.stderr ?? ""),
    );
  const fixture = JSON.parse(record.slice("CRM_DEMO_USERS=".length));
  env.CRM_BROWSER_USERS = JSON.stringify([fixture.manager, fixture.reviewer]);
  env.CRM_BROWSER_SECRETS = JSON.stringify(secrets);
  env.CRM_BROWSER_PASSWORD = password;
  env.CRM_BROWSER_SAMPLE = JSON.stringify(fixture.sample);
  env.CRM_CAPTURE_RUN = runId;
  if (e3Only)
    env.PLAYWRIGHT_RESULTS_DIR = `test-results/customer-enquiry-crm/${runId}/playwright`;
}

function provision(label, flags = {}) {
  const email = `${label}-${runId}@example.invalid`;
  pnpm(["dev:user"], {
    ...process.env,
    DEV_USER_EMAIL: email,
    DEV_USER_PASSWORD: password,
    DEV_ORG_MANAGER: "1",
    DEV_EMPLOYEE_MANAGER: "0",
    DEV_ROLE_MANAGER: "0",
    DEV_INSURANCE_MANAGER: "0",
    DEV_MASTER_STEWARD: "0",
    DEV_RECOVERY_APPROVER: "0",
    DEV_CONFIGURATION_ROLE: "",
    DEV_FOUNDATION_ROLE: "",
    DEV_CONFIGURATION_FIXTURE_ORG: `h3-${runId}`,
    ...flags,
  });
  return email;
}

const management = { DEV_EMPLOYEE_MANAGER: "1", DEV_ROLE_MANAGER: "1" };
const insurance = { DEV_INSURANCE_MANAGER: "1" };
const steward = { ...insurance, DEV_MASTER_STEWARD: "1" };
if (!focused || h3Only) {
  env.H3_MAKER_EMAIL = provision("h3-maker", {
    DEV_CONFIGURATION_ROLE: "maker",
  });
  env.H3_REVIEWER_EMAIL = provision("h3-reviewer", {
    DEV_CONFIGURATION_ROLE: "reviewer",
  });
  env.H3_BROWSER_PASSWORD = password;
}
if (!focused || e1Only) {
  const fixture = {
    DEV_CONFIGURATION_FIXTURE_ORG: "h3-" + randomUUID().slice(0, 8),
  };
  env.E1_MAKER_EMAIL = provision("e1-maker", {
    ...fixture,
    DEV_CONFIGURATION_ROLE: "maker",
  });
  env.E1_REVIEWER_EMAIL = provision("e1-reviewer", {
    ...fixture,
    DEV_CONFIGURATION_ROLE: "reviewer",
  });
  env.E1_BROWSER_PASSWORD = password;
  env.E1_CAPTURE_RUN = runId;
}
if (e1Only)
  env.PLAYWRIGHT_RESULTS_DIR = `test-results/dynamic-forms/${runId}/playwright`;
if (!focused || e2Only) {
  const fixture = {
    ...steward,
    DEV_CONFIGURATION_FIXTURE_ORG: "h3-" + randomUUID().slice(0, 8),
  };
  env.E2_MAKER_EMAIL = provision("e2-maker", {
    ...fixture,
    DEV_CONFIGURATION_ROLE: "maker",
  });
  env.E2_REVIEWER_EMAIL = provision("e2-reviewer", {
    ...fixture,
    DEV_CONFIGURATION_ROLE: "reviewer",
  });
  env.E2_BROWSER_PASSWORD = password;
  env.E2_CAPTURE_RUN = runId;
}
if (e2Only)
  env.PLAYWRIGHT_RESULTS_DIR = `test-results/master-configuration/${runId}/playwright`;
env.H3_CAPTURE_DIR = `h3-configuration/${runId}`;
if (h3Only)
  env.PLAYWRIGHT_RESULTS_DIR = `test-results/${env.H3_CAPTURE_DIR}/playwright`;
if (!focused || h4Only) {
  env.H4_OPERATOR_EMAIL = provision("h4-operator", {
    DEV_CONFIGURATION_ROLE: "maker",
    DEV_FOUNDATION_ROLE: "operator",
  });
  env.H4_AUDITOR_EMAIL = provision("h4-auditor", {
    DEV_FOUNDATION_ROLE: "auditor",
  });
  env.H4_CHECKER_EMAIL = provision("h4-checker", {
    DEV_CONFIGURATION_ROLE: "reviewer",
  });
  env.H4_CAPTURE_DIR = `h4-foundation/${runId}`;
}
if (h4Only)
  env.PLAYWRIGHT_RESULTS_DIR = `test-results/${env.H4_CAPTURE_DIR}/playwright`;
if (!focused) {
  env.PHASE02_TEST_EMAIL = provision("ui-admin", management);
  env.PHASE02_TEST_MANAGER = provision("ui-manager");
  env.H1_ADMIN_EMAIL = provision("h1-admin", { ...management, ...insurance });
  env.H1_STEWARD_EMAIL = provision("h1-steward", { ...management, ...steward });
  env.INSURANCE_COMPANIES_TEST_EMAIL = provision("insurer-steward", steward);
  env.INSURANCE_TEST_EMAIL = provision("catalog-steward", steward);
  env.H2_BROWSER_EMAIL = provision("h2-security");
  env.PHASE02_TEST_PASSWORD = password;
  env.PHASE02_EMPLOYEE_UI = "1";
  env.PHASE02_ROLES_UI = "1";
  env.H1_BROWSER_PASSWORD = password;
  env.INSURANCE_TEST_PASSWORD = password;
  env.H2_BROWSER_PASSWORD = password;
  for (const [name, directory] of Object.entries({
    PLAYWRIGHT_EMPLOYEE_SCREEN_DIR: "employee-management",
    PLAYWRIGHT_ORGANIZATION_SCREEN_DIR: "organization",
    PLAYWRIGHT_ROLE_SCREEN_DIR: "roles",
    INSURANCE_COMPANIES_CAPTURE_DIR: "insurance-companies",
    INSURANCE_PRODUCTS_CAPTURE_DIR: "insurance-products",
  }))
    env[name] = `h2-regressions/${runId}/${directory}`;
  env.H2_CAPTURE_DIR ??= `h2-security/${runId}`;
}

const files = h3Only
  ? ["configuration.spec.ts"]
  : h4Only
    ? ["privacy-documents.spec.ts"]
    : e1Only
      ? ["dynamic-forms.spec.ts"]
      : e2Only
        ? ["master-configuration.spec.ts"]
        : e3Only
          ? ["customer-enquiry-crm.spec.ts"]
          : e4Only
            ? ["approvals-task-queues.spec.ts"]
            : [];
env.PLAYWRIGHT_JSON_OUTPUT_FILE = resolve(
  env.PLAYWRIGHT_RESULTS_DIR,
  "../required-workflows.json",
);
pnpm(["exec", "playwright", "test", "--reporter=list,json", ...files], env);
const report = JSON.parse(
  readFileSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE, "utf8"),
);
const required = files.length
  ? files
  : [
      "configuration.spec.ts",
      "customer-enquiry-crm.spec.ts",
      "dynamic-forms.spec.ts",
      "employees.spec.ts",
      "insurance-companies.spec.ts",
      "insurance-products.spec.ts",
      "master-authority.spec.ts",
      "master-configuration.spec.ts",
      "organization.spec.ts",
      "privacy-documents.spec.ts",
      "roles.spec.ts",
      "security.spec.ts",
      ...(env.PLAYWRIGHT_ONLY_SIGNED_IN === "1" ? [] : ["foundation.spec.ts"]),
    ];
const actual = new Set(report.suites.map((suite) => suite.file));
const missing = required.filter((file) => !actual.has(file));
if (report.stats.skipped || report.stats.flaky || missing.length) {
  throw new Error(
    `Required browser checks failed: skipped=${report.stats.skipped}, flaky=${report.stats.flaky}, missing=${missing.join(",")}`,
  );
}
console.log(
  `Verified required browser workflows with zero skipped tests (${report.stats.expected} passed)`,
);
