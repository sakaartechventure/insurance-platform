import { chromium, expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fillPrivate } from "./security-fixtures";

const origin = process.env.MARKETPLACE_TEST_ORIGIN;
const email = process.env.DEV_CUSTOMER_EMAIL;
const password = process.env.DEV_CUSTOMER_PASSWORD;
const captures = resolve(
  process.env.MOTOR_SCREENSHOTS_DIR ?? "test-results/marketplace-003-c",
);
const desktop = { width: 1440, height: 980 };
const mobile = { width: 390, height: 844 };

async function captureBoth(page: Page, name: string) {
  for (const [size, viewport] of Object.entries({ desktop, mobile })) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({
      path: resolve(captures, name + "-" + size + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  }
  await page.setViewportSize(desktop);
}

async function startDraft(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Start a private draft" }),
  ).toBeVisible();
  await page.getByLabel("I’ve read the privacy notice").check();
  await page.getByRole("button", { name: "Create private draft" }).click();
  await expect(
    page.getByRole("heading", { name: "Vehicle details" }),
  ).toBeVisible();
}

async function signIn(page: Page) {
  if (!email || !password)
    throw new Error("Provide the dedicated synthetic browser credentials.");
  await page.getByLabel("Demo email").fill(email);
  await fillPrivate(page.getByLabel("Password", { exact: true }), password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("guides an existing car from entry through review, reopens after browser restart and cancels", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(150_000);
  if (!origin) throw new Error("The local Motor preview origin is required.");
  await mkdir(captures, { recursive: true });
  const profile = info.outputPath("motor-chrome-profile");
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
      viewport: desktop,
    });
  let context = await launch();
  let page = context.pages()[0]!;
  let draftPath: string | undefined;
  try {
    await page.goto(origin + "/insurance/motor");
    await expect(
      page.getByRole("link", { name: "Existing car insurance" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "New car insurance" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Bike insurance", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: "Commercial vehicle insurance",
        exact: true,
      }),
    ).toBeVisible();
    await captureBoth(page, "motor-entry");
    await page.setViewportSize({ width: 320, height: 780 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.setViewportSize(desktop);
    const registration = page.getByLabel("Vehicle registration number");
    await registration.fill("KA01AB1234");
    await page
      .getByRole("button", { name: "Continue with registration" })
      .click();
    await expect(
      page.getByRole("alert").filter({ hasText: "fictional registration" }),
    ).toBeVisible();
    await registration.fill("zz01 ab1234");
    await page
      .getByRole("button", { name: "Continue with registration" })
      .click();
    await expect(page).toHaveURL(/\/account\/sign-in\?next=/);
    await signIn(page);
    await startDraft(page);
    draftPath = new URL(page.url()).pathname;
    await expect(page.getByLabel("Vehicle registration number")).toHaveValue(
      "ZZ01AB1234",
    );
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByText("This question is required.").first(),
    ).toBeVisible();
    await expect(page.getByLabel("Model", { exact: false })).toBeDisabled();
    await page.getByLabel("Manufacturer").selectOption("alder");
    await page.getByLabel("Model").selectOption("brook");
    await page.getByLabel("Variant").selectOption("brook_tour");
    await page.getByLabel("Fuel type").selectOption("tour_hybrid");
    await page.getByLabel("Manufacturer").selectOption("tamarind");
    await expect(page.getByLabel("Model")).toHaveValue("");
    await expect(page.getByLabel("Variant")).toBeDisabled();
    await page.getByLabel("Manufacturer").selectOption("alder");
    await page.getByLabel("Model").selectOption("brook");
    await page.getByLabel("Variant").selectOption("brook_tour");
    await page.getByLabel("Fuel type").selectOption("tour_hybrid");
    await page.getByLabel("Manufacturing year").fill("2021");
    await page.getByLabel("Registration year", { exact: false }).fill("2022");
    await page.getByLabel("Registration location").selectOption("cedar_state");
    await page
      .getByLabel("Registration office (RTO)")
      .selectOption("cedar_central");
    await expect(page.getByRole("status")).toHaveText("All changes saved");
    await captureBoth(page, "vehicle-selection");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", { name: "Previous insurance" }),
    ).toBeFocused();
    await expect(page.getByLabel("Previous coverage")).toHaveCount(0);
    await page
      .getByLabel("Do you have a previous policy?")
      .selectOption("true");
    await page.getByLabel("Previous coverage").selectOption("comprehensive");
    await page.getByLabel("Previous insurer").selectOption("brindle_sample");
    await page.getByLabel("Previous policy expiry").fill("2025-01-01");
    await page
      .getByLabel("Any claims on the previous policy?")
      .selectOption("false");
    await page.getByLabel("Declared No Claim Bonus").selectOption("ncb20");
    await page.getByLabel("Has ownership changed?").selectOption("false");
    await expect(page.getByRole("status")).toHaveText("All changes saved");
    await captureBoth(page, "previous-insurance");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", { name: "Coverage preferences" }),
    ).toBeFocused();
    await page.getByLabel("Preferred cover").selectOption("third_party");
    await expect(
      page.getByLabel("Insured Declared Value preference"),
    ).toHaveCount(0);
    await page.getByLabel("Preferred cover").selectOption("comprehensive");
    await page
      .getByLabel("Insured Declared Value preference")
      .selectOption("standard");
    await page.getByLabel("Roadside assistance").check();
    await page.getByLabel("Deductible preference").selectOption("standard");
    await expect(page.getByRole("status")).toHaveText("All changes saved");
    await captureBoth(page, "coverage-preferences");
    await page.getByRole("button", { name: "Review answers" }).click();
    await expect(
      page.getByRole("heading", { name: "Review your draft" }),
    ).toBeFocused();
    await expect(page.getByText("Details ready for quotation")).toBeVisible();
    await expect(
      page.getByText("Quotation providers are unavailable", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByText("A possible break in cover was recorded", {
        exact: false,
      }),
    ).toBeVisible();
    await captureBoth(page, "review");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByLabel("Deductible preference").selectOption("higher");
    await page.getByRole("button", { name: "Save and exit" }).click();
    await expect(
      page.getByRole("heading", { name: "Saved insurance journeys" }),
    ).toBeVisible();

    await context.close();
    context = await launch();
    page = context.pages()[0]!;
    await page.goto(origin + "/account");
    const resume = page.locator(`a[href="${draftPath}"]`);
    await expect(resume).toBeVisible();
    await captureBoth(page, "resume");
    await resume.click();
    await expect(page.getByLabel("Deductible preference")).toHaveValue(
      "higher",
    );
    await page.getByRole("button", { name: "Cancel draft" }).click();
    await page.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(resume).toHaveCount(0);
    draftPath = undefined;
  } finally {
    if (draftPath) {
      const url =
        origin + "/api/customer/drafts/" + draftPath.split("/").at(-1);
      const headers = { "x-customer-browser": "1", origin };
      const draft = await context.request.get(url, { headers });
      if (draft.ok())
        await context.request.post(url + "/cancel", {
          headers,
          data: { revision: (await draft.json()).revision },
        });
    }
    await context.close();
  }
});

test("starts new unregistered and manual bike journeys at mobile width", async ({
  page,
}) => {
  if (!origin) throw new Error("The local Motor preview origin is required.");
  await page.setViewportSize(mobile);
  await page.goto(origin + "/insurance/motor");
  await page.getByRole("link", { name: "New car insurance" }).click();
  await signIn(page);
  await startDraft(page);
  await expect(page.getByLabel("Vehicle registration number")).toHaveCount(0);
  await expect(
    page.getByRole("list", { name: "Journey progress" }),
  ).not.toContainText("Previous insurance");
  await page.getByRole("button", { name: "Cancel draft" }).click();
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await page.goto(origin + "/insurance/motor");
  await page
    .getByLabel("Choose a vehicle type to renew or enter manually")
    .selectOption("bike");
  await page
    .getByRole("button", { name: "Enter vehicle details manually" })
    .click();
  await startDraft(page);
  await expect(page.locator("#motor_category")).toHaveText("Bike");
  await expect(page.getByLabel("Vehicle registration number")).toHaveValue("");
  await expect(page.getByLabel("Manufacturer").locator("option")).toHaveText([
    "Select an answer",
    "Lark Cycles",
  ]);
  await page.getByRole("button", { name: "Cancel draft" }).click();
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page).toHaveURL(/\/account$/);
});
