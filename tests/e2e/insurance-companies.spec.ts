import { test } from "./security-fixtures";
import { expect as assertion } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
} from "./security-fixtures";

test("configures a synthetic insurer on desktop and mobile", async ({
  page,
}) => {
  const email =
    process.env.INSURANCE_COMPANIES_TEST_EMAIL ??
    process.env.INSURANCE_TEST_EMAIL;
  const password = process.env.INSURANCE_TEST_PASSWORD;
  requireSignedInFixture(
    email && password,
    "Requires a synthetic insurance manager",
  );
  test.setTimeout(240_000);
  page.setDefaultTimeout(25_000);
  const expect = assertion.configure({ timeout: 20_000 });
  const base = "http://127.0.0.1:3003";
  const directory = "/insurance-companies";
  const captures = join(
    "test-results",
    process.env.INSURANCE_COMPANIES_CAPTURE_DIR ?? "insurance-companies",
  );
  await mkdir(captures, { recursive: true });
  const screenshot = (name: string) =>
    page.screenshot({
      path: join(captures, name + ".png"),
      animations: "disabled",
    });
  const noOverflow = () =>
    expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  const title = (name: string) =>
    page.getByRole("heading", { name, exact: true });
  const syntheticName = "Harbor Sample Insurance";
  const suffix = Date.now().toString(36).toUpperCase();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(base + directory);
  await browserSignIn(page, email!, password!);
  await enrollBrowserAuthenticator(page, password!);
  await page.goto(base + directory);
  await expect(title("Insurance companies")).toBeVisible();
  await page.getByRole("link", { name: "Add insurance company" }).click();
  await page.getByLabel("Company name").fill(syntheticName);
  await page.getByLabel("Legal name").fill("Harbor Sample Insurance Company");
  await page.getByLabel("Unique identifier").fill("SAMPLE-" + suffix);
  await page.getByLabel("Short code").fill("HS-" + suffix);
  await page.getByLabel("Classification").selectOption("GENERAL");
  await page.getByLabel("Operational status").selectOption("ACTIVE");
  await title("Add insurance company").click();
  await screenshot("create-desktop");
  await page.getByRole("button", { name: "Save insurance company" }).click();
  await expect(title(syntheticName)).toBeVisible();
  await page.getByRole("link", { name: "Edit insurance company" }).click();
  await page
    .getByLabel("Legal name")
    .fill("Harbor Sample General Insurance Company");
  await page.getByRole("button", { name: "Save insurance company" }).click();
  await expect(
    page
      .locator("p.subtitle")
      .filter({ hasText: "Harbor Sample General Insurance Company" }),
  ).toBeVisible();

  await page.getByLabel("Partnership status").selectOption("ACTIVE");
  await page.getByLabel("Effective date").fill("2026-12-01");
  await page.getByLabel("Expiry date").fill("2027-12-01");
  await page
    .getByLabel("Agreement reference")
    .fill("Fictional training agreement");
  const quote = page.getByRole("group", { name: "Quotation", exact: true });
  await quote.getByLabel("Primary mode").selectOption("RATE_SHEET");
  const quoteApi = quote.getByRole("checkbox", {
    name: "Insurer API",
    exact: true,
  });
  await quoteApi.check();
  await page
    .getByRole("group", { name: "Proposal", exact: true })
    .getByLabel("Primary mode")
    .selectOption("ASSISTED");
  await page
    .getByRole("group", { name: "Payment", exact: true })
    .getByLabel("Primary mode")
    .selectOption("INSURER_PAYMENT");
  await page
    .getByRole("group", { name: "Policy issuance" })
    .getByLabel("Primary mode")
    .selectOption("VERIFIED_MANUAL");
  await page
    .getByRole("group", { name: "Policy servicing" })
    .getByLabel("Primary mode")
    .selectOption("ASSISTED");
  await page
    .getByRole("group", { name: "Business contact" })
    .getByLabel("Email")
    .fill("partnership@example.invalid");
  await page.getByLabel("B2C", { exact: true }).check();
  await page.getByLabel("Enable new sales in configuration").check();
  await page.getByRole("button", { name: "Save partnership" }).click();
  await expect(page.getByText("Partnership saved.")).toBeVisible();
  await expect(
    page.getByText("New sales blocked · Integrations unverified"),
  ).toBeVisible();
  await expect(
    page.getByText("Partnership added", { exact: true }),
  ).toBeVisible();
  const partnershipAudit = page
    .locator("details")
    .filter({ hasText: "Partnership added" });
  await partnershipAudit.locator("summary").click();
  await expect(partnershipAudit).toContainText('"capabilities"');
  await expect(partnershipAudit).not.toContainText(
    "partnership@example.invalid",
  );
  await partnershipAudit.locator("summary").click();
  await expect(quoteApi).toBeChecked();
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot("detail-desktop");
  await page.locator("#capabilities").screenshot({
    path: join(captures, "capabilities-desktop.png"),
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Back to directory" }).click();
  await page.getByLabel("Search", { exact: true }).fill("SAMPLE-" + suffix);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("1–1 of 1")).toBeVisible();
  await screenshot("directory-desktop");

  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow();
  await page.screenshot({
    path: join(captures, "directory-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Insurance navigation" })
    .getByRole("link", { name: "Insurance companies", exact: true })
    .click();
  await page.getByRole("link", { name: "Add insurance company" }).click();
  await expect(title("Add insurance company")).toBeVisible();
  await noOverflow();
  await page.screenshot({
    path: join(captures, "create-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Back to directory" }).click();
  await page.getByLabel("Search", { exact: true }).fill("SAMPLE-" + suffix);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("1–1 of 1")).toBeVisible();
  await page.getByRole("link", { name: syntheticName, exact: true }).click();
  await expect(title(syntheticName)).toBeVisible();
  await expect(quoteApi).toBeChecked();
  await noOverflow();
  await screenshot("detail-mobile");
  await page.getByRole("link", { name: "Operational capabilities" }).click();
  await noOverflow();
  await page.locator("#capabilities").screenshot({
    path: join(captures, "capabilities-mobile.png"),
    animations: "disabled",
  });
  await page.getByLabel("Enable new sales in configuration").uncheck();
  await page.getByRole("button", { name: "Save partnership" }).click();
  await expect(
    page.getByText("New sales disabled in configuration"),
  ).toBeVisible();
});
