import { randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { expect, type Page } from "@playwright/test";
import { fillPrivate, test } from "./security-fixtures";

const fixtureRequire = createRequire(join(process.cwd(), "package.json"));
const { createCrmFixture, enquiryInput } = fixtureRequire(
  "./apps/api/test/crm-fixture.cjs",
);
const admin = "http://127.0.0.1:3003";
const crm = "http://127.0.0.1:3002";
const captures =
  process.env.CRM_AUTOMATION_SCREENSHOTS ??
  join("test-results", "business-automation", "screenshots");

function startWorker() {
  return spawn(process.execPath, ["dist/automation-worker.js"], {
    cwd: join(process.cwd(), "apps", "api"),
    windowsHide: true,
    stdio: ["ignore", "ignore", "inherit"],
  });
}

async function stopWorker(worker?: ChildProcess) {
  if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
  const closed = once(worker, "exit");
  worker.kill();
  await closed;
}

async function signIn(
  page: Page,
  url: string,
  email: string,
  password: string,
) {
  await page.goto(url);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await fillPrivate(page.getByLabel("Password", { exact: true }), password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("published automation, execution history and employee inbox on desktop and mobile", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (const [key, value] of Object.entries(
    parseEnv(await readFile(".env", "utf8")),
  ))
    process.env[key] ??= value;
  const password = randomBytes(24).toString("base64url");
  const fixture = await createCrmFixture({ password, seed: true });
  const { manager, reviewer, path, org, sample, north, call } = fixture;
  const reader = await fixture.actor(
    org,
    "browser-reader",
    ["configuration.read", "crm.records", "crm.write"],
    { unitId: north.id },
  );
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  let worker: ChildProcess | undefined;
  try {
    await fixture.publish("crm-operations", "workspace", {
      approvals: [],
      queues: [
        {
          key: "intake",
          label: "Synthetic intake",
          unitId: null,
          categories: ["automation_routing"],
        },
      ],
      enquiryCorrection: null,
      exceptions: [],
    });
    await fixture.publish("crm-automation", "workspace", {
      enabled: true,
      failureQueue: "intake",
      routing: [
        {
          key: "assigned_intake",
          order: 10,
          match: { unitId: north.id },
          strategy: "EXPLICIT",
          eligibility: [],
          skills: [],
          employeeId: reader.id,
          fallbackQueue: "intake",
        },
      ],
      calendars: [
        {
          key: "weekday",
          timeZone: "Asia/Kolkata",
          days: [1, 2, 3, 4, 5],
          startMinute: 540,
          endMinute: 1020,
          holidays: [],
        },
      ],
      policies: [
        {
          kind: "FIRST_RESPONSE",
          priority: "NORMAL",
          calendar: "weekday",
          targetMinutes: 120,
          reminders: [],
          escalation: [],
          pauseReasons: ["awaiting_details"],
        },
      ],
      rules: [
        {
          key: "new_enquiry",
          event: "ENQUIRY_CREATED",
          match: { priority: "NORMAL" },
          actions: [{ kind: "NOTIFY", template: "assignment" }],
        },
      ],
      templates: [
        {
          key: "assignment",
          title: "New synthetic assignment",
          message: "A new enquiry is ready to review.",
        },
      ],
    });
    const enqueue = (priority: "NORMAL" | "HIGH") =>
      call(
        manager,
        "POST",
        path + "/enquiries",
        {
          ...enquiryInput(fixture, sample.customer.id),
          unitId: north.id,
          priority,
        },
        201,
      );
    const eventStatus = async (targetId: string) =>
      (
        await fixture.db.crmAutomationEvent.findFirst({
          where: { organizationId: org.id, targetId },
          select: { status: true },
        })
      )?.status;
    const item = await enqueue("NORMAL");
    expect(await eventStatus(item.id)).toBe("READY");
    worker = startWorker();
    await expect
      .poll(() => eventStatus(item.id), { timeout: 20_000 })
      .toBe("DONE");
    await stopWorker(worker);
    const pending = await enqueue("HIGH");
    expect(await eventStatus(pending.id)).toBe("READY");
    worker = startWorker();
    await expect
      .poll(() => eventStatus(pending.id), { timeout: 20_000 })
      .toBe("DONE");
    expect(
      (
        await call(
          reviewer,
          "GET",
          path + "/enquiries/" + item.id,
          undefined,
          200,
        )
      ).ownerId,
    ).toBe(reader.id);
    await mkdir(captures, { recursive: true });
    const adminPage = await context.newPage();
    await signIn(
      adminPage,
      admin + "/business-configuration/crm-automation",
      reader.email,
      password,
    );
    await expect(
      adminPage.getByRole("heading", {
        name: "Business automation",
        exact: true,
      }),
    ).toBeVisible();
    await adminPage
      .getByRole("button", { name: "Load recent executions" })
      .click();
    await expect(adminPage.getByText("ENQUIRY CREATED · DONE")).toHaveCount(2);
    const crmPage = await context.newPage();
    await signIn(crmPage, crm + "/notifications", reader.email, password);
    await expect(
      crmPage.getByRole("heading", { name: "New synthetic assignment" }),
    ).toHaveCount(1);
    await crmPage.getByRole("button", { name: "Mark read" }).click();
    await expect(
      crmPage.getByRole("button", { name: "Mark unread" }),
    ).toBeVisible();
    const enquiryPage = await context.newPage();
    await enquiryPage.goto(crm + "/enquiries/" + item.id);
    await expect(
      enquiryPage.getByRole("heading", { name: "Service deadlines" }),
    ).toBeVisible();
    await expect(
      enquiryPage.getByRole("heading", {
        name: "Automatic assignment history",
      }),
    ).toBeVisible();
    for (const [size, width] of [
      ["desktop", 1280],
      ["mobile", 390],
    ] as const) {
      for (const [name, page] of [
        ["admin-automation", adminPage],
        ["notification-inbox", crmPage],
        ["enquiry-deadline", enquiryPage],
      ] as const) {
        await page.setViewportSize({ width, height: 900 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        await page.screenshot({
          path: join(captures, name + "-" + size + ".png"),
          fullPage: true,
          animations: "disabled",
        });
      }
    }
    await crmPage.getByRole("checkbox", { name: "Unread only" }).check();
    await expect(crmPage.getByText("No unread notifications.")).toBeVisible();
  } finally {
    await stopWorker(worker);
    await context.close();
    await fixture.close({ cleanup: true });
  }
});
