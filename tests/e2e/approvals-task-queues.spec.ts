import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { expect, type Page } from "@playwright/test";
import { generateSync } from "otplib";
import { fillPrivate, test } from "./security-fixtures";

const requireFixture = createRequire(join(process.cwd(), "package.json"));
const { createCrmFixture, enquiryInput } = requireFixture(
  "./apps/api/test/crm-fixture.cjs",
);
const crm = "http://127.0.0.1:3002";
const admin = "http://127.0.0.1:3003";
const captureRoot = join(
  "test-results",
  "approvals-task-queues",
  "screenshots",
);

function secret() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return Array.from(randomBytes(32), (byte) => alphabet[byte & 31]).join("");
}

async function signIn(
  page: Page,
  origin: string,
  route: string,
  email: string,
  password: string,
  totp?: string,
) {
  await page.goto(origin + route);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await fillPrivate(page.getByLabel("Password", { exact: true }), password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (totp) {
    const input = page.getByLabel("Authenticator code", { exact: true });
    await expect(input).toBeVisible();
    await fillPrivate(input, generateSync({ secret: totp }));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
  }
}

for (const [device, width, height] of [
  ["desktop", 1280, 900],
  ["mobile", 390, 844],
] as const) {
  test(
    "signed-in approval and work queue lifecycle on " + device,
    async ({ browser, extraHTTPHeaders }) => {
      test.skip(
        process.env.CRM_OPERATIONS_BROWSER !== "1",
        "Requires the local E4 fixture",
      );
      test.setTimeout(160_000);
      for (const [key, value] of Object.entries(
        parseEnv(await readFile(".env", "utf8")),
      ))
        process.env[key] ??= value;
      const password = randomBytes(24).toString("base64url");
      const makerSecret = secret();
      const reviewerSecret = secret();
      const fixture = await createCrmFixture({
        password,
        secret: makerSecret,
        otherSecret: reviewerSecret,
        seed: true,
      });
      const makerContext = await browser.newContext({
        viewport: { width, height },
      });
      const checkerContext = await browser.newContext({
        viewport: { width, height },
      });
      const adminContext = await browser.newContext({
        viewport: { width, height },
        extraHTTPHeaders,
      });
      for (const context of [makerContext, checkerContext, adminContext])
        context.setDefaultTimeout(15_000);
      const { path, call, manager, reviewer, sample, north, org } = fixture;
      const screenshot = async (page: Page, name: string) => {
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        await page.screenshot({
          path: join(captureRoot, name + "-" + device + ".png"),
          fullPage: true,
          animations: "disabled",
        });
      };
      try {
        await mkdir(captureRoot, { recursive: true });
        const policy = {
          approvals: [
            {
              operation: "assign-lead",
              unitId: null,
              condition: "ALWAYS",
              expiresHours: 24,
              evidenceRequired: false,
              steps: [
                { label: "Independent lead review", roleId: reviewer.roleId },
              ],
            },
          ],
          queues: [
            {
              key: "intake",
              label: "Intake corrections",
              unitId: null,
              categories: ["details"],
            },
          ],
          enquiryCorrection: {
            queueKey: "intake",
            category: "details",
            priority: "HIGH",
            dueHours: 24,
          },
          exceptions: [
            {
              key: "manual",
              label: "Manual verification",
              queueKey: "intake",
              operation: "MANUAL_ONLY",
              maxAttempts: 0,
            },
          ],
        };
        await fixture.publish("crm-operations", "workspace", policy);
        const author = await fixture.actor(org, "admin-author", [
          "organization.read",
          "configuration.read",
          "configuration.draft",
        ]);
        const draft = await call(
          manager,
          "POST",
          path + "/enquiries",
          {
            ...enquiryInput(fixture, null),
            unitId: north.id,
            categoryId: null,
            requirement: null,
            state: "DRAFT",
          },
          201,
        );
        const exception = await call(
          reviewer,
          "POST",
          path + "/exceptions",
          {
            target: { kind: "enquiries", id: draft.id },
            category: "manual",
            classification: "AMBIGUOUS_EXTERNAL",
            reason: "Synthetic manual review example",
          },
          201,
        );

        const adminPage = await adminContext.newPage();
        await signIn(
          adminPage,
          admin,
          "/business-configuration/crm-operations",
          author.email,
          password,
        );
        await expect(
          adminPage.getByRole("heading", {
            name: "Approvals and work queues",
            exact: true,
          }),
        ).toBeVisible();
        await adminPage
          .getByRole("button", { name: "New operations draft" })
          .click();
        await expect(
          adminPage.getByRole("combobox", {
            name: "Approver role",
            exact: true,
          }),
        ).toHaveValue(reviewer.roleId);
        await adminPage
          .getByLabel("Change reason")
          .fill("Synthetic workflow preview");
        await adminPage
          .getByRole("button", { name: "Validate and preview" })
          .click();
        await expect(
          adminPage.getByRole("heading", { name: "Validated comparison" }),
        ).toBeVisible();
        await screenshot(adminPage, "admin-workflow-editor");

        const maker = await makerContext.newPage();
        const checker = await checkerContext.newPage();
        await signIn(
          maker,
          crm,
          "/leads/" + sample.lead.id,
          manager.email,
          password,
          makerSecret,
        );
        await maker
          .getByRole("combobox", { name: "Employee", exact: true })
          .selectOption(reviewer.id);
        await maker
          .getByRole("button", { name: "Assign", exact: true })
          .click();
        await expect(
          maker.getByRole("heading", { name: "Request independent approval" }),
        ).toBeVisible();
        await maker
          .getByLabel("Reason", { exact: true })
          .fill("Synthetic browser lead handoff");
        await maker
          .getByRole("button", { name: "Submit approval request" })
          .click();
        const link = maker.getByRole("link", { name: "Open approval request" });
        await expect(link).toBeVisible();
        const approvalRoute = (await link.getAttribute("href"))!;
        await signIn(
          checker,
          crm,
          approvalRoute,
          reviewer.email,
          password,
          reviewerSecret,
        );
        await expect(
          checker.getByRole("heading", {
            name: "Lead reassignment",
            exact: true,
          }),
        ).toBeVisible();
        await screenshot(checker, "approval-details");
        await checker
          .getByRole("combobox", { name: "Decision", exact: true })
          .selectOption("approve");
        await checker
          .getByLabel("Reason", { exact: true })
          .fill("Synthetic review confirmed");
        await checker.getByRole("button", { name: "Save decision" }).click();
        await expect(checker.getByText("Changes saved.")).toBeVisible();
        await expect
          .poll(
            async () =>
              (
                await call(
                  reviewer,
                  "GET",
                  path + "/leads/" + sample.lead.id,
                  undefined,
                  200,
                )
              ).ownerId,
          )
          .toBe(reviewer.id);
        await checker
          .getByRole("navigation")
          .getByRole("link", { name: "Approval Inbox", exact: true })
          .click();
        await expect(
          checker.getByRole("link", { name: "Lead reassignment", exact: true }),
        ).toBeVisible();
        await screenshot(checker, "approval-inbox");

        await maker
          .getByRole("navigation")
          .getByRole("link", { name: "My Tasks", exact: true })
          .click();
        await expect(
          maker.getByRole("link", {
            name: "Complete the missing enquiry details",
            exact: true,
          }),
        ).toBeVisible();
        await screenshot(maker, "my-tasks");
        await maker
          .getByRole("link", {
            name: "Complete the missing enquiry details",
            exact: true,
          })
          .click();
        await maker
          .getByRole("combobox", { name: "Task action", exact: true })
          .selectOption("release");
        await maker.getByRole("button", { name: "Save task action" }).click();
        await expect(maker.getByText("Changes saved.")).toBeVisible();
        await checker
          .getByRole("navigation")
          .getByRole("link", { name: "Team Queues", exact: true })
          .click();
        await expect(
          checker.getByRole("link", {
            name: "Complete the missing enquiry details",
            exact: true,
          }),
        ).toBeVisible();
        await screenshot(checker, "team-queues");
        await checker
          .getByRole("link", {
            name: "Complete the missing enquiry details",
            exact: true,
          })
          .click();
        await checker
          .getByRole("combobox", { name: "Task action", exact: true })
          .selectOption("claim");
        await checker.getByRole("button", { name: "Save task action" }).click();
        await expect(checker.getByText("Changes saved.")).toBeVisible();
        await checker
          .getByRole("navigation")
          .getByRole("link", { name: "Exception Queue", exact: true })
          .click();
        const exceptionLink = checker.locator(
          'a[href="/exceptions/' + exception.id + '"]',
        );
        await expect(exceptionLink).toBeVisible();
        await screenshot(checker, "exception-queue");
        await exceptionLink.click();
        await checker
          .getByRole("combobox", { name: "Exception action", exact: true })
          .selectOption("resolve");
        await checker
          .getByLabel("Reason", { exact: true })
          .fill("Synthetic investigation complete");
        await checker
          .getByLabel("Evidence reference", { exact: true })
          .fill("SYNTHETIC-470");
        await checker
          .getByRole("button", { name: "Save exception action" })
          .click();
        await expect(checker.getByText("Changes saved.")).toBeVisible();
        await expect(
          checker.getByText("resolved", { exact: true }),
        ).toBeVisible();
        await screenshot(checker, "exception-details");
      } finally {
        await Promise.allSettled([
          makerContext.close(),
          checkerContext.close(),
          adminContext.close(),
        ]);
        await fixture.close({ cleanup: true });
      }
    },
  );
}
