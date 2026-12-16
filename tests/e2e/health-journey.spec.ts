import { chromium, expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { fillPrivate } from "./security-fixtures";

const origin = process.env.MARKETPLACE_TEST_ORIGIN;
const email = process.env.DEV_CUSTOMER_EMAIL;
const password = process.env.DEV_CUSTOMER_PASSWORD;
const captures = resolve("test-results/marketplace-003-d");
const desktop = { width: 1440, height: 980 };
const mobile = { width: 390, height: 844 };
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function capture(page: Page, name: string) {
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

async function select(page: Page, label: string, answer: string) {
  await page.getByLabel(label, { exact: false }).selectOption(answer);
}
async function next(page: Page, title: string, action = "Continue") {
  await button(page, action).click();
  await expect(heading(page, title)).toBeVisible();
}
async function start(page: Page) {
  await expect(heading(page, "Start a private draft")).toBeVisible();
  await page.getByLabel("I’ve read the privacy notice").check();
  await button(page, "Create private draft").click();
  await expect(heading(page, "Who needs cover?")).toBeVisible();
}
async function cancel(page: Page) {
  await button(page, "Cancel draft").click();
  await button(page, "Confirm cancellation").click();
  await expect(page).toHaveURL(/\/account$/);
}

test("Health family and individual journeys with conditional declarations, browser restart and cancellation", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  if (!origin || !email || !password)
    throw new Error("Provide the local Health preview and dedicated fixture.");
  test.setTimeout(180_000);
  const launch = () =>
    chromium.launchPersistentContext(info.outputPath("health-profile"), {
      channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
      viewport: desktop,
    });
  let context = await launch();
  let page = context.pages()[0]!;
  try {
    await page.goto(origin + "/insurance/health");
    await expect(heading(page, "Health insurance")).toBeVisible();
    for (const title of [
      "Individual health insurance",
      "Family floater",
      "Parents and senior citizens",
      "Existing policy renewal",
      "Policy portability",
      "Top-up",
      "Super top-up",
    ])
      await expect(
        page.getByRole("link", { name: new RegExp("^" + title) }),
      ).toBeVisible();
    await capture(page, "health-landing");
    await page.setViewportSize({ width: 320, height: 780 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.getByRole("link", { name: /^Family floater/ }).click();
    await expect(page).toHaveURL(/\/account\/sign-in\?next=/);
    await page.getByLabel("Demo email").fill(email);
    await fillPrivate(page.getByLabel("Password", { exact: true }), password);
    await button(page, "Sign in").click();
    await start(page);
    await button(page, "Add parent").click();
    await button(page, "Continue").click();
    await expect(
      page.getByText(/Family cover needs at least two/),
    ).toBeVisible();
    await button(page, "Add child").click();
    await button(page, "Add child").click();
    await expect(page.getByText("3 of 6 members selected")).toBeVisible();
    await expect(page.getByText("All changes saved")).toBeVisible();
    await capture(page, "family-member-selection");
    await next(page, "Member information");
    const ages = page.getByLabel("Age in years");
    await ages.nth(0).fill("17");
    await button(page, "Continue").click();
    await expect(heading(page, "Member information")).toBeVisible();
    await expect(
      page.getByText("Number is outside the allowed range", { exact: false }),
    ).toBeVisible();
    await ages.nth(0).fill("64");
    await ages.nth(1).fill("8");
    await ages.nth(2).fill("0");
    await expect(page.getByText("All changes saved")).toBeVisible();
    await capture(page, "member-information");
    await next(page, "Location and cover");
    await expect(page.getByLabel("City")).toBeDisabled();
    await select(page, "State", "cedar");
    await expect(
      page.getByLabel("City").getByRole("option", { name: "Harbour East" }),
    ).toHaveCount(0);
    await select(page, "City", "cedar_central");
    await select(page, "PIN code", "cedar_sample_1");
    await select(page, "Preferred sum insured", "ten_lakh");
    await select(page, "Policy tenure", "one_year");
    await page.getByLabel("Restoration of cover").check();
    await expect(page.getByText("All changes saved")).toBeVisible();
    await capture(page, "location-and-cover");
    await next(page, "Existing insurance");
    await select(page, "Use an existing policy example?", "true");
    await select(page, "Previous insurer", "brindle_sample");
    await select(page, "Previous cover", "five_lakh");
    await select(
      page,
      "What would you like to do with the previous policy?",
      "portability",
    );
    await select(page, "Any previous claims in this example?", "false");
    await next(page, "Medical questions");
    const scenarios = page.getByLabel("Medical declaration example");
    await scenarios.nth(0).selectOption("with_details");
    await select(page, "Pre-existing condition example", "condition_a");
    await select(page, "Tobacco use in this example?", "false");
    await scenarios.nth(1).selectOption("standard");
    await scenarios.nth(2).selectOption("standard");
    await expect(page.getByLabel("Pre-existing condition example")).toHaveCount(
      1,
    );
    await expect(page.getByText("All changes saved")).toBeVisible();
    await capture(page, "medical-questions");
    await next(page, "Review your draft", "Review answers");
    await expect(page.getByText("Details ready for quotation")).toBeVisible();
    await expect(
      page.getByText(/Quotation providers are unavailable/),
    ).toBeVisible();
    await next(page, "Medical questions", "Back");
    await expect(page.getByLabel("Pre-existing condition example")).toHaveValue(
      "condition_a",
    );
    await next(page, "Review your draft", "Review answers");
    await capture(page, "review");
    const draftPath = new URL(page.url()).pathname;
    await button(page, "Save and exit").click();
    await expect(page).toHaveURL(/\/account$/);
    await context.close();
    context = await launch();
    page = context.pages()[0]!;
    await page.goto(origin + "/account");
    const saved = page.locator('a[href="' + draftPath + '"]');
    await expect(saved).toBeVisible();
    await capture(page, "resume");
    await saved.click();
    await expect(page.getByText("Details ready for quotation")).toBeVisible();
    await cancel(page);
    await expect(saved).toHaveCount(0);

    await page.setViewportSize(mobile);
    await page.goto(origin + "/insurance/health");
    await page
      .getByRole("link", { name: /^Individual health insurance/ })
      .click();
    await start(page);
    await button(page, "Add spouse").click();
    await expect(button(page, "Add self")).toBeDisabled();
    await next(page, "Member information");
    await page.getByLabel("Age in years").fill("35");
    await next(page, "Location and cover");
    await select(page, "State", "harbour");
    await select(page, "City", "harbour_east");
    await select(page, "PIN code", "harbour_sample_1");
    await select(page, "Preferred sum insured", "five_lakh");
    await select(page, "Policy tenure", "one_year");
    await next(page, "Existing insurance");
    await select(page, "Use an existing policy example?", "false");
    await next(page, "Medical questions");
    await select(page, "Medical declaration example", "standard");
    await expect(page.getByLabel("Pre-existing condition example")).toHaveCount(
      0,
    );
    await select(page, "Tobacco use in this example?", "false");
    await next(page, "Review your draft", "Review answers");
    await expect(page.getByText("Details ready for quotation")).toBeVisible();
    await cancel(page);
  } finally {
    await context.close();
  }
});
