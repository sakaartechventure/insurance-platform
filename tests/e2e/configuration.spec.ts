import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  adminOrigin,
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
  test,
} from "./security-fixtures";

const makerEmail = process.env.H3_MAKER_EMAIL;
const reviewerEmail = process.env.H3_REVIEWER_EMAIL;
const password = process.env.H3_BROWSER_PASSWORD;
const pageUrl = adminOrigin + "/business-configuration";
const captureDir = resolve(
  "test-results",
  process.env.H3_CAPTURE_DIR ?? "h3-configuration",
);

async function showVersion(page: Page, number: number, status: string) {
  const version = page.getByRole("button", {
    name: `Version ${number} ${status}`,
    exact: true,
  });
  await version.click();
  await expect(
    page.getByRole("heading", { name: `Version ${number}`, exact: true }),
  ).toBeVisible();
}

async function decide(page: Page, action: string, reason: string) {
  await page.getByRole("button", { name: action, exact: true }).click();
  const code =
    action === "Emergency disable" ? "RISK_CONTROL" : "SYNTHETIC_VERIFICATION";
  await test.step(reason, async () => {
    await page.getByLabel(action + " reason").selectOption(code);
  });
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

test("publishes, applies and rolls back reviewed organization presentation on desktop and mobile", async ({
  page,
  browser,
  extraHTTPHeaders,
}) => {
  requireSignedInFixture(
    makerEmail && reviewerEmail && password,
    "H3 synthetic maker and reviewer are required",
  );
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  await mkdir(captureDir, { recursive: true });
  const reviewerContext = await browser.newContext({
    extraHTTPHeaders,
    viewport: { width: 1280, height: 900 },
  });
  const reviewer = await reviewerContext.newPage();
  reviewer.setDefaultTimeout(15_000);
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(pageUrl);
    await browserSignIn(page, makerEmail!, password!);
    await expect(
      page.getByRole("heading", { name: "Business Configuration" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "New draft", exact: true }).click();
    await page
      .getByLabel("Display label", { exact: true })
      .fill("Synthetic Presentation Studio");
    await page.getByRole("button", { name: "Validate and preview" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "reason",
    );
    await page
      .getByLabel("Change reason")
      .fill("Verify approved company presentation");
    await page
      .getByRole("combobox", { name: "Accent", exact: true })
      .selectOption("teal");
    await page.getByRole("button", { name: "Validate and preview" }).click();
    await expect(
      page.getByRole("region", { name: "Before and after" }),
    ).toContainText("Synthetic Presentation Studio");
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByLabel("Display label", { exact: true })).toHaveValue(
      "Synthetic Presentation Studio",
    );
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Draft version 1 saved." }),
    ).toBeVisible();
    await decide(page, "Submit for review", "Ready for independent review");
    await expect(
      page.getByRole("button", { name: "Approve version", exact: true }),
    ).toHaveCount(0);

    await reviewer.goto(pageUrl);
    await browserSignIn(reviewer, reviewerEmail!, password!);
    await showVersion(reviewer, 1, "In review");
    await expect(
      reviewer.getByRole("button", { name: "Approve version", exact: true }),
    ).toHaveCount(0);
    await enrollBrowserAuthenticator(reviewer, password!);
    await reviewer
      .getByRole("link", { name: "Business Configuration" })
      .click();
    await showVersion(reviewer, 1, "In review");
    await decide(reviewer, "Approve version", "Verified labels and appearance");
    await decide(reviewer, "Publish version", "Publish synthetic branding");
    await expect(
      reviewer.getByRole("button", {
        name: "Version 1 Effective",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      reviewer.locator("#workspace-company option:checked"),
    ).toHaveText("Synthetic Presentation Studio");
    await expect(
      reviewer.getByRole("region", { name: "Before and after" }),
    ).toContainText("Teal");
    await reviewer.evaluate(() => window.scrollTo(0, 0));
    await reviewer.screenshot({
      path: resolve(captureDir, "business-configuration-desktop.png"),
      fullPage: true,
      animations: "disabled",
    });
    await reviewer.setViewportSize({ width: 390, height: 844 });
    await reviewer.evaluate(() => window.scrollTo(0, 0));
    await expect(
      reviewer.getByRole("heading", { name: "Business Configuration" }),
    ).toBeVisible();
    expect(
      await reviewer.locator("body").evaluate((element) => element.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await reviewer.screenshot({
      path: resolve(captureDir, "business-configuration-mobile.png"),
      fullPage: true,
      animations: "disabled",
    });

    await decide(
      reviewer,
      "Emergency disable",
      "Synthetic immediate stop drill",
    );
    await expect(
      reviewer.locator("#workspace-company option:checked"),
    ).toHaveText("Synthetic presentation organization");
    await page.reload();
    await showVersion(page, 1, "Disabled");
    await page.getByRole("button", { name: "Create rollback draft" }).click();
    await page
      .getByLabel("Change reason")
      .fill("Restore the reviewed presentation forward");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Draft version 2 saved." }),
    ).toBeVisible();
    await decide(page, "Submit for review", "Review rollback as a new version");
    await reviewer.reload();
    await showVersion(reviewer, 2, "In review");
    await decide(
      reviewer,
      "Approve version",
      "Rollback snapshot independently confirmed",
    );
    await decide(reviewer, "Publish version", "Activate forward rollback");
    await expect(
      reviewer.locator("#workspace-company option:checked"),
    ).toHaveText("Synthetic Presentation Studio");
    await expect(
      reviewer.getByRole("button", { name: "Version 1 Disabled" }),
    ).toBeVisible();
  } finally {
    await reviewerContext.close();
  }
});
