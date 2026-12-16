import {
  chromium,
  expect as playwrightExpect,
  test,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const expect = playwrightExpect.configure({ timeout: 20_000 });
const origin = process.env.MARKETPLACE_TEST_ORIGIN;
const email = process.env.DEV_CUSTOMER_EMAIL;
const password = process.env.DEV_CUSTOMER_PASSWORD;
const captures = resolve(
  process.env.CUSTOMER_SCREENSHOTS_DIR ?? "test-results/marketplace-003-b",
);
const customerHeaders = { "x-customer-browser": "1" };

async function capture(page: Page, name: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({
    path: resolve(captures, name + ".png"),
    fullPage: true,
    animations: "disabled",
  });
}

test("customer signs in from Motor discovery, autosaves, restarts Chrome, reviews and cancels", async ({
  browserName,
}, info) => {
  expect(browserName).toBe("chromium");
  test.setTimeout(150_000);
  if (!origin || !email || !password)
    throw new Error("Customer browser fixture and environment are required.");
  await mkdir(captures, { recursive: true });
  const profile = info.outputPath("chrome-profile");
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL,
      viewport: { width: 1440, height: 980 },
    });
  let context = await launch();
  let page = context.pages()[0]!;
  let createdPath: string | undefined;
  try {
    await page.goto(origin + "/insurance/motor");
    await page
      .getByRole("link", { name: /open road car cover/i })
      .first()
      .click();
    await page.getByRole("link", { name: "View Comprehensive Cover" }).click();
    await page.getByRole("link", { name: "Start private draft" }).click();
    await expect(page).toHaveURL(/\/account\/sign-in\?next=/);
    await expect(
      page.getByRole("heading", { name: "Customer sign-in" }),
    ).toBeVisible();
    await capture(page, "sign-in-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "sign-in-mobile");
    await page.setViewportSize({ width: 1440, height: 980 });
    await page.getByLabel("Demo email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByRole("heading", { name: "Start a private draft" }),
    ).toBeVisible();
    const cookies = await context.cookies();
    const cookie = cookies.find(
      ({ name }) => name === "insurance-customer-local",
    );
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
    expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000);
    const csrf = await context.request.post(origin + "/api/customer/logout", {
      data: {},
      headers: { ...customerHeaders, origin: "http://127.0.0.1:3003" },
    });
    expect(csrf.status()).toBe(403);
    expect(
      (
        await context.request.get(origin + "/api/customer/account", {
          headers: customerHeaders,
        })
      ).headers()["cache-control"],
    ).toBe("private, no-store");

    await page.getByLabel("I’ve read the privacy notice").check();
    await page.getByRole("button", { name: "Create private draft" }).click();
    await expect(
      page.getByRole("heading", { name: "About the vehicle" }),
    ).toBeVisible();
    const draftPath = new URL(page.url()).pathname;
    createdPath = "/api/customer/drafts/" + draftPath.split("/").at(-1);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Check the highlighted questions." }),
    ).toHaveText("Check the highlighted questions.");
    await page.getByLabel("Synthetic data only").selectOption("true");
    await page.getByLabel("Vehicle use").selectOption("true");
    await page.getByLabel("Previous insurance").selectOption("false");
    await expect(page.getByRole("status")).toHaveText("All changes saved");
    await capture(page, "motor-step-1-desktop");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(
      page.getByRole("heading", { name: "Sample route" }),
    ).toBeVisible();
    await expect(page.getByLabel("Sample driving route")).toBeDisabled();
    await page
      .getByLabel("Vehicle registration state")
      .selectOption("mp_north");
    await expect(
      page
        .getByLabel("Sample driving route")
        .getByRole("option", { name: "Hill route" }),
    ).toHaveCount(1);
    await expect(
      page
        .getByLabel("Sample driving route")
        .getByRole("option", { name: "Coastal route" }),
    ).toHaveCount(0);
    await page.getByLabel("Sample driving route").selectOption("mp_hills");
    await page
      .getByLabel("Personal driving pattern")
      .selectOption("sample_weekend");
    await expect(page.getByRole("status")).toHaveText("All changes saved");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "motor-step-2-mobile");
    await page.getByRole("button", { name: "Save and exit" }).click();
    await expect(
      page.getByRole("heading", { name: "Saved insurance journeys" }),
    ).toBeVisible();
    await capture(page, "saved-journeys-mobile");
    await page.setViewportSize({ width: 1440, height: 980 });
    await capture(page, "dashboard-desktop");

    await context.close();
    context = await launch();
    page = context.pages()[0]!;
    await page.goto(origin + "/account");
    await page.getByRole("link", { name: "Resume draft" }).first().click();
    await expect(page.getByLabel("Sample driving route")).toHaveValue(
      "mp_hills",
    );
    await expect(page.getByLabel("Personal driving pattern")).toHaveValue(
      "sample_weekend",
    );
    await capture(page, "resume-desktop");
    await page.getByRole("button", { name: "Review answers" }).click();
    await expect(
      page.getByRole("heading", { name: "Review your draft" }),
    ).toBeVisible();
    await expect(
      page.getByText("Your answers are complete", { exact: false }),
    ).toBeVisible();
    await capture(page, "review-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "review-mobile");
    await page.getByRole("button", { name: "Save and exit" }).click();
    await page.getByRole("link", { name: "Account and privacy" }).click();
    await expect(
      page.getByRole("heading", { name: "Consent history" }),
    ).toBeVisible();
    const preference = page.getByRole("checkbox", {
      name: "Allow optional updates in this preview",
    });
    if (await preference.isChecked()) {
      await preference.uncheck();
      await expect(preference).not.toBeChecked();
    }
    await preference.check();
    await expect(preference).toBeChecked();
    await preference.uncheck();
    await expect(preference).toBeEnabled();
    await expect(preference).not.toBeChecked();
    await expect(page.getByText(/Withdrawn ·/).first()).toBeVisible();
    await capture(page, "account-mobile");
    await page.setViewportSize({ width: 1440, height: 980 });
    await capture(page, "account-desktop");

    await page.getByRole("link", { name: "Saved journeys" }).click();
    await page.getByRole("link", { name: "Resume draft" }).first().click();
    await page.getByRole("button", { name: "Cancel draft" }).click();
    await page.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(
      page.getByRole("heading", { name: "Saved insurance journeys" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/account\/sign-in$/);
    await expect(
      (
        await context.request.get(origin + "/api/customer/account", {
          headers: customerHeaders,
        })
      ).status(),
    ).toBe(401);
    await page.goto(origin + "/account/sign-in?next=%2F%2Fexample.invalid");
    await page.getByLabel("Demo email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(origin + "/account");
    await expect(
      page.getByRole("heading", { name: "Saved insurance journeys" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
  } finally {
    if (createdPath) {
      const response = await context.request.get(origin + createdPath, {
        headers: customerHeaders,
      });
      if (response.ok()) {
        const { revision } = await response.json();
        await context.request.post(origin + createdPath + "/cancel", {
          data: { revision },
          headers: { ...customerHeaders, origin },
        });
      }
    }
    await context.close();
  }
});
