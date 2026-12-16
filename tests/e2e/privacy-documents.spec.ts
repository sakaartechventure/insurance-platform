import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  test,
  adminOrigin,
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
} from "./security-fixtures";

const operator = process.env.H4_OPERATOR_EMAIL;
const auditor = process.env.H4_AUDITOR_EMAIL;
const checker = process.env.H4_CHECKER_EMAIL;
const password = process.env.H3_BROWSER_PASSWORD;
const capture = resolve(
  "test-results",
  process.env.H4_CAPTURE_DIR ?? "h4-foundation",
);
const configuration = adminOrigin + "/business-configuration";
const protection = adminOrigin + "/data-protection";

async function decide(page: Page, action: string) {
  await page.getByRole("button", { name: action, exact: true }).click();
  await page
    .getByLabel(action + " reason")
    .selectOption("SYNTHETIC_VERIFICATION");
  await page
    .getByRole("button", {
      name: "Confirm " + action.toLowerCase(),
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Version history updated." }),
  ).toBeVisible();
}

test("publishes a privacy notice, withdraws consent, quarantines uploads and separates audit review", async ({
  page,
  browser,
  extraHTTPHeaders,
}) => {
  requireSignedInFixture(
    operator && auditor && checker && password,
    "H4 synthetic operator, checker and auditor are required",
  );
  test.setTimeout(150_000);
  await mkdir(capture, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  const checking = await browser.newContext({
    extraHTTPHeaders,
    viewport: { width: 1280, height: 900 },
  });
  const reviewing = await browser.newContext({
    extraHTTPHeaders,
    viewport: { width: 1280, height: 900 },
  });
  const checkerPage = await checking.newPage();
  const auditorPage = await reviewing.newPage();
  try {
    await page.goto(configuration);
    await browserSignIn(page, operator!, password!);
    await page
      .getByRole("button", { name: "Synthetic privacy policy" })
      .click();
    await page.getByRole("button", { name: "New draft", exact: true }).click();
    await page
      .getByLabel("Optional marketing notice")
      .fill("Synthetic opt-in for sample marketing messages.");
    await page
      .getByLabel("Retention policy reference")
      .fill("synthetic-retention-review");
    await page
      .getByLabel("Change reason")
      .fill("Exercise reviewed privacy evidence");
    await page.getByRole("button", { name: "Validate and preview" }).click();
    await expect(
      page.getByText("Synthetic opt-in for sample marketing messages.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await decide(page, "Submit for review");

    await checkerPage.goto(configuration);
    await browserSignIn(checkerPage, checker!, password!);
    await enrollBrowserAuthenticator(checkerPage, password!);
    await checkerPage.goto(configuration);
    await checkerPage
      .getByRole("button", { name: "Synthetic privacy policy" })
      .click();
    await checkerPage
      .getByRole("button", { name: "Version 1 In review" })
      .click();
    await decide(checkerPage, "Approve version");
    await decide(checkerPage, "Publish version");

    await page.goto(protection);
    await expect(page.getByText("••••@example.invalid")).toBeVisible();
    await page.getByRole("button", { name: "Record opt-in" }).click();
    await expect(page.getByText("Allowed", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Withdraw opt-in" }).click();
    await expect(page.getByText("Suppressed", { exact: true })).toBeVisible();
    await page.getByLabel("Document file").setInputFiles({
      name: "synthetic.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("H4 synthetic document only\n"),
    });
    await page
      .getByRole("button", { name: "Upload document", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Document versions" }),
    ).toBeVisible();
    await expect(page.getByText(/Quarantined · 27 bytes/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Download" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Place legal hold" }),
    ).toHaveCount(0);

    await enrollBrowserAuthenticator(page, password!);
    await page.goto(protection);
    await page
      .getByRole("button", { name: "View versions", exact: true })
      .click();
    await page.getByRole("button", { name: "Place legal hold" }).click();
    await expect(
      page.getByRole("button", { name: "Release legal hold" }),
    ).toBeVisible();
    await expect(page.getByText("Ineligible", { exact: true })).toBeVisible();
    await page.getByLabel("New version file").setInputFiles({
      name: "synthetic-v2.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("H4 synthetic document version two\n"),
    });
    await page
      .getByRole("button", { name: "Upload new version", exact: true })
      .click();
    await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Organization audit" }),
    ).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: resolve(capture, "data-protection-desktop.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(
      page.getByRole("heading", { name: "Private documents" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: resolve(capture, "data-protection-mobile.png"),
      fullPage: true,
    });

    await auditorPage.goto(protection);
    await browserSignIn(auditorPage, auditor!, password!);
    await expect(
      auditorPage.getByRole("heading", { name: "Organization audit" }),
    ).toHaveCount(0);
    await enrollBrowserAuthenticator(auditorPage, password!);
    await auditorPage.goto(protection);
    await expect(
      auditorPage.getByRole("heading", { name: "Organization audit" }),
    ).toBeVisible();
    await expect(
      auditorPage.getByText("documents.hold.placed", { exact: true }),
    ).toBeVisible();
    await expect(
      auditorPage.getByRole("button", { name: "Upload document", exact: true }),
    ).toHaveCount(0);
    await auditorPage.screenshot({
      path: resolve(capture, "organization-audit-desktop.png"),
      fullPage: true,
    });
  } finally {
    await reviewing.close();
    await checking.close();
  }
});
