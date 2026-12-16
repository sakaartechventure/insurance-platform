import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  browserHeaders,
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
} from "./security-fixtures";

test("manages a synthetic product catalog on desktop and mobile", async ({
  page,
}) => {
  const email = process.env.INSURANCE_TEST_EMAIL;
  const password = process.env.INSURANCE_TEST_PASSWORD;
  requireSignedInFixture(
    email && password,
    "Requires a synthetic MOCK catalog manager",
  );
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const admin = "http://127.0.0.1:3003";
  const api = admin + "/api/v1";
  const stamp = Date.now().toString(36).toUpperCase();
  const name = "Harbor Sample Travel Cover";
  const insurerName = "Catalog Sample Insurer " + stamp;
  const capture = join(
    "test-results",
    process.env.INSURANCE_PRODUCTS_CAPTURE_DIR ?? "insurance-products",
  );
  await mkdir(capture, { recursive: true });
  const screenshot = (file: string, fullPage = false) =>
    page.screenshot({
      path: join(capture, file + ".png"),
      fullPage,
      animations: "disabled",
    });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(admin + "/insurance-categories");
  await browserSignIn(page, email!, password!);
  await enrollBrowserAuthenticator(page, password!);
  const request = page.request;
  const headers = browserHeaders;
  const org = (
    await (await request.get(api + "/organizations", { headers })).json()
  ).find((item: { code: string }) => item.code === "local-fixture");
  expect(org).toBeTruthy();
  const base = api + "/organizations/" + org.id + "/insurance-companies";
  const insurer = await request.post(base, {
    headers,
    data: {
      name: insurerName,
      legalName: insurerName,
      identifier: "CAT-" + stamp,
      shortCode: "CAT-" + stamp,
      classification: "GENERAL",
      status: "ACTIVE",
    },
  });
  expect(insurer.ok()).toBeTruthy();
  const partnership = await request.put(
    base + "/" + (await insurer.json()).id + "/partnership",
    {
      headers,
      data: {
        status: "ACTIVE",
        effectiveDate: "2020-01-01",
        expiryDate: null,
        agreementReference: "Fictional agreement",
        contacts: { business: {}, technical: {}, claims: {}, support: {} },
        channels: { b2c: true, posp: false, employeeAssisted: true },
        newSalesEnabled: true,
        capabilities: {
          quotation: { primary: "ASSISTED", alternatives: [] },
          proposal: { primary: "ASSISTED", alternatives: [] },
          payment: { primary: "ASSISTED", alternatives: [] },
          issuance: { primary: "VERIFIED_MANUAL", alternatives: [] },
          servicing: { primary: "ASSISTED", alternatives: [] },
        },
      },
    },
  );
  expect(partnership.ok()).toBeTruthy();
  await page.goto(admin + "/insurance-categories");
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Sample Travel " + stamp);
  await page.getByLabel("Internal code").fill("TRAVEL-" + stamp);
  await page.getByRole("button", { name: "Save category" }).click();
  await expect(page.getByText("Category saved.")).toBeVisible();
  await expect(
    page.getByRole("rowheader", { name: "Sample Travel " + stamp }),
  ).toBeVisible();
  await screenshot("categories-desktop");

  await page
    .getByRole("link", { name: "Insurance products", exact: true })
    .click();
  await page.getByRole("link", { name: "Add product", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Internal code").fill("TRIP-" + stamp);
  await page
    .getByLabel("Description")
    .fill("Synthetic product for local catalog verification.");
  await page
    .getByRole("combobox", { name: "Insurer", exact: true })
    .selectOption({ label: insurerName });
  await page
    .getByRole("combobox", { name: "Category or subcategory" })
    .selectOption({ label: "Sample Travel " + stamp });
  await page.getByLabel("Classification").fill("Sample individual cover");
  await page
    .getByRole("combobox", { name: "Lifecycle status" })
    .selectOption("PUBLISHED");
  await page.getByLabel("Effective date").fill("2020-01-01");
  await page.getByRole("heading", { name: "Add insurance product" }).click();
  await screenshot("create-desktop");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add plan or variant" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Sample Standard Plan");
  await page.getByLabel("Internal code").fill("STANDARD");
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(
    page.getByRole("rowheader", { name: "Sample Standard Plan" }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: "B2C", exact: true }).check();
  await page
    .getByRole("checkbox", { name: "Enable new sales in configuration" })
    .check();
  await page.getByRole("button", { name: "Save availability" }).click();
  await expect(
    page.getByText("Availability saved.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Channels configured at both levels: B2C", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("New sales blocked", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/^Version 2 ·/)).toBeVisible();
  await expect(
    page
      .locator("summary")
      .filter({ hasText: /^Organization availability saved/ }),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot("detail-desktop");
  await page.locator("#plans").screenshot({
    path: join(capture, "plans-desktop.png"),
    animations: "disabled",
  });

  await page.getByRole("link", { name: "Back to products" }).click();
  await page.getByRole("textbox", { name: "Search" }).fill("TRIP-" + stamp);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(
    page.getByText("1 records · Page 1 of 1", { exact: true }),
  ).toBeVisible();
  await screenshot("products-desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  const noOverflow = () =>
    expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
  await noOverflow();
  await screenshot("products-mobile", true);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await noOverflow();
  await expect(
    page.getByRole("checkbox", { name: "B2C", exact: true }),
  ).toBeChecked();
  await screenshot("detail-mobile");
  await page.locator("#plans").screenshot({
    path: join(capture, "plans-mobile.png"),
    animations: "disabled",
  });
  await page.locator("#availability").screenshot({
    path: join(capture, "availability-mobile.png"),
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Edit product" }).click();
  await page.getByLabel("Classification").fill("Updated synthetic cover");
  await noOverflow();
  await screenshot("edit-mobile", true);
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(
    page.getByText("Updated synthetic cover", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/^Version 3 ·/)).toBeVisible();
});
