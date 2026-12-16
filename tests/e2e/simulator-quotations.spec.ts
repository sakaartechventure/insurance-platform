import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { fillPrivate } from "./security-fixtures";

const origin = process.env.MARKETPLACE_TEST_ORIGIN;
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });

async function draft(page: Page, path: string) {
  const { DEV_CUSTOMER_EMAIL, DEV_CUSTOMER_PASSWORD } = process.env;
  if (!DEV_CUSTOMER_EMAIL || !DEV_CUSTOMER_PASSWORD)
    throw new Error("Set the dedicated synthetic browser credentials.");
  await page.goto(origin + "/account/sign-in?next=" + encodeURIComponent(path));
  await page.getByLabel("Demo email").fill(DEV_CUSTOMER_EMAIL);
  await fillPrivate(
    page.getByLabel("Password", { exact: true }),
    DEV_CUSTOMER_PASSWORD,
  );
  await button(page, "Sign in").click();
  await expect(heading(page, "Start a private draft")).toBeVisible();
  await page.getByLabel("I’ve read the privacy notice").check();
  await button(page, "Create private draft").click();
  await expect(page).toHaveURL(/\/account\/journeys\//);
}

async function select(
  page: Page,
  key: string,
  value: string | { label: string },
) {
  await page.locator("#" + key).selectOption(value);
}

async function advance(page: Page, name: string, action = "Continue") {
  await button(page, action).click();
  await expect(heading(page, name)).toBeVisible();
}

async function quotes(page: Page, count: number) {
  await page
    .getByLabel("I confirm these details are fictional", { exact: false })
    .check();
  await button(page, "Get simulated quotations").click();
  await expect(page.locator(".customer-quotes li")).toHaveCount(count);
  await expect(page.locator(".customer-quotes li").first()).toContainText(
    /₹[\d,.]+ including/,
  );
  console.log(await page.locator(".customer-quotes li").allTextContents());
  await page.reload();
  await expect(page.locator(".customer-quotes li")).toHaveCount(count);
}

async function capture(page: Page, name: string) {
  for (const [viewport, width, height] of [
    ["desktop", 1440, 1000],
    ["mobile", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: resolve(
        "test-results/marketplace-003-e",
        name + "-" + viewport + ".png",
      ),
      fullPage: true,
      animations: "disabled",
    });
  }
}

async function cancel(page: Page) {
  await button(page, "Cancel draft").click();
  await button(page, "Confirm cancellation").click();
  await expect(page).toHaveURL(/\/account$/);
}

test("Motor registration lookup and manual fallback produce private quotations", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await draft(page, "/account/motor?category=car&entry=registered");
  await page.locator("#motor_registration").fill("ZZ01XX9999");
  await button(page, "Look up sample registration").click();
  await expect(page.getByText(/No matching sample was found/)).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search registration location" })
    .fill("Delhi");
  await select(page, "motor_location", { label: "Delhi" });
  await expect(page.locator("#motor_rto")).toBeEnabled();
  await select(page, "motor_make", { label: "Maruti Suzuki" });
  await expect(page.locator("#motor_model")).toBeEnabled();
  await page.locator("#motor_registration").fill("ZZ01AB1234");
  await button(page, "Look up sample registration").click();
  await expect(page.getByText(/Sample details filled in/)).toBeVisible();
  await expect(page.locator("#motor_make option:checked")).toHaveText(
    "MG Motor India",
  );
  await expect(page.locator("#motor_variant")).not.toHaveValue("");
  await capture(page, "motor-lookup");
  await advance(page, "Previous insurance");
  await select(page, "motor_has_policy", "false");
  await select(page, "motor_transfer", "false");
  await advance(page, "Coverage preferences");
  await select(page, "motor_cover", "comprehensive");
  await select(page, "motor_idv", "standard");
  await select(page, "motor_deductible", "standard");
  await page.getByLabel("Roadside assistance", { exact: true }).check();
  await advance(page, "Review your draft", "Review answers");
  await quotes(page, 3);
  await capture(page, "motor-quotations");
  await cancel(page);
});

for (const entry of ["individual", "family"] as const) {
  test(`Health ${entry} selects imported locations and displays insurer quotations`, async ({
    page,
  }) => {
    test.setTimeout(75_000);
    await draft(page, "/account/health?entry=" + entry);
    await button(page, "Add self").click();
    if (entry === "family") await button(page, "Add child").click();
    await advance(page, "Member information");
    await page.getByLabel("Age in years").nth(0).fill("34");
    if (entry === "family")
      await page.getByLabel("Age in years").nth(1).fill("8");
    await advance(page, "Location and cover");
    await page.getByRole("searchbox", { name: "Search state" }).fill("Delhi");
    await select(page, "health_state", { label: "Delhi" });
    await select(page, "health_city", { label: "New Delhi" });
    await select(page, "health_pin", { label: "110098" });
    await select(page, "health_sum", "five_lakh");
    await select(page, "health_tenure", "one_year");
    await advance(page, "Existing insurance");
    await select(page, "health_history", "false");
    await advance(page, "Medical questions");
    for (const choice of await page
      .getByLabel("Medical declaration example")
      .all())
      await choice.selectOption("standard");
    await page
      .getByLabel("Tobacco use in this example?")
      .first()
      .selectOption("false");
    await advance(page, "Review your draft", "Review answers");
    await quotes(page, entry === "family" ? 2 : 3);
    await capture(page, `health-${entry}-quotations`);
    await cancel(page);
  });
}
