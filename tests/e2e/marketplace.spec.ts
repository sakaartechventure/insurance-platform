import { expect, test, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { join, resolve } from "node:path";

const origin = process.env.MARKETPLACE_TEST_ORIGIN;
const screenshots =
  process.env.MARKETPLACE_SCREENSHOTS_DIR ??
  "test-results/marketplace-003-a-ui";
const api = process.env.MARKETPLACE_TEST_API_ORIGIN ?? "http://127.0.0.1:4100";
const guided = process.env.MOTOR_BROWSER_TEST === "1";
const captures = (page: Page, name: string, fullPage = true) =>
  page.screenshot({
    path: join(screenshots, name + ".png"),
    fullPage,
    animations: "disabled",
  });

test.skip(!origin, "Requires the running local 003-A website and seeded API");

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("desktop, tablet and mobile homepage navigation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin!);
  await expect(
    page.getByRole("heading", { name: "Find cover for what matters." }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Customer navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#main$/);
  await noOverflow(page);
  const nav = page.getByRole("navigation", { name: "Customer navigation" });
  const insurance = nav.getByRole("button", { name: "Insurance", exact: true });
  await insurance.focus();
  await page.keyboard.press("Enter");
  await expect(insurance).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(
    nav.getByRole("link", { name: "Motor insurance", exact: true }),
  ).toBeFocused();
  await expect(
    nav.getByRole("link", { name: "Health insurance", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await captures(page, "navigation-desktop", false);
  await page.keyboard.press("Escape");
  await expect(insurance).toBeFocused();
  await expect(insurance).toHaveAttribute("aria-expanded", "false");
  await insurance.blur();
  await captures(page, "homepage-desktop");
  const desktop = await page.evaluate(() => {
    const timing = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming;
    const assets = performance.getEntriesByType(
      "resource",
    ) as PerformanceResourceTiming[];
    return {
      responseStartMs: Math.round(timing.responseStart),
      domContentLoadedMs: Math.round(timing.domContentLoadedEventEnd),
      loadMs: Math.round(timing.loadEventEnd),
      documentBytes: timing.encodedBodySize,
      resourceTransferBytes: assets
        .filter((asset) => asset.startTime < timing.loadEventEnd)
        .reduce((sum, asset) => sum + asset.transferSize, 0),
    };
  });
  await info.attach("desktop navigation timing", {
    contentType: "application/json",
    body: JSON.stringify(desktop),
  });

  await page.setViewportSize({ width: 800, height: 1000 });
  await noOverflow(page);
  await expect(
    nav.getByRole("link", { name: "Customer account" }),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await captures(page, "navigation-tablet", false);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(page);
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin!);
  await captures(page, "homepage-mobile");
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Close" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("navigation", { name: "Customer navigation" })
      .getByRole("button", { name: "Insurance", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    nav.getByRole("link", { name: "Health insurance", exact: true }),
  ).toBeVisible();
  await noOverflow(page);
  await captures(page, "navigation-mobile-menu", false);
  await page.keyboard.press("Escape");
  await expect(insurance).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await nav.getByRole("link", { name: "Customer account" }).click();
  await expect(
    page.getByRole("heading", { name: "Your insurance account" }),
  ).toBeVisible();
  if (process.env.CUSTOMER_BROWSER_TEST === "1") {
    await expect(
      page.getByRole("heading", { name: "Customer sign-in" }),
    ).toBeVisible();
    await expect(page.getByLabel("Demo email")).toBeVisible();
  }
  await noOverflow(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(origin!);
  await expect(
    page.getByRole("link", { name: "Explore motor cover" }),
  ).toHaveCSS("transition-duration", "0s");
});

test("motor categories, search, filters, product and plan previews", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin!);
  await page
    .getByRole("region", { name: "What would you like to protect?" })
    .screenshot({
      path: join(screenshots, "category-discovery.png"),
      animations: "disabled",
    });
  await page
    .getByRole("link", { name: "Explore motor cover", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Motor insurance", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Understand the types of cover" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Start with your registration" }),
  ).toBeVisible();
  await expect(page.getByLabel("Vehicle registration number")).toHaveCount(
    guided ? 1 : 0,
  );
  await captures(page, "motor-landing");
  await page.getByRole("link", { name: "Browse motor plans" }).click();
  await expect(
    page.getByRole("heading", {
      name: guided ? "4 sample products" : "3 sample products",
    }),
  ).toBeVisible();
  await captures(page, "product-listing");
  await page.getByLabel("Search products").fill("Comprehensive");
  await page
    .getByRole("combobox", { name: "Insurer", exact: true })
    .selectOption("Brindle Grove Assurance");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(
    page.getByRole("heading", { name: "1 sample product" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Explore Open Road Car Cover" }).click();
  await expect(
    page.getByRole("heading", { name: "Open Road Car Cover", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Motor preparation checklist")).toBeVisible();
  await captures(page, "product-detail");
  await page.getByRole("link", { name: "View Comprehensive Cover" }).click();
  await expect(page).toHaveURL(/\/plans\//, { timeout: 12_000 });
  await expect(
    page.getByRole("heading", {
      name: "Comprehensive Cover",
      exact: true,
      level: 1,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Vehicle registration certificate", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Vehicle registration state", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Internal underwriting marker")).toHaveCount(0);
  await expect(page.locator("input, textarea, select")).toHaveCount(0);
  await expect(page.locator('[aria-current="step"]')).toHaveText(
    "Check requirements",
  );
  await captures(page, "plan-requirements-desktop");
  const detail = await page.request.get(
    api +
      "/v1/marketplace" +
      new URL(page.url()).pathname.replace("/insurance", ""),
  );
  expect(detail.ok()).toBe(true);
  const { preview } = await detail.json();
  expect(preview.versions.requirements.length).toBeGreaterThan(0);
  const html = await page.content();
  for (const id of [preview.versions.form, ...preview.versions.requirements])
    expect(html).not.toContain(id);
  await expect(
    page.getByText("Catalog revision", { exact: false }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 900 });
  await noOverflow(page);
  await captures(page, "plan-requirements-mobile");

  await page.goto(origin + "/insurance?category=mp-health");
  await expect(
    page.getByRole("heading", { name: "Everyday Health Cover" }),
  ).toBeVisible();
  await noOverflow(page);
  await page.goto(origin + "/insurance?q=unlisted-xyz");
  await expect(
    page.getByRole("heading", { name: "No matching products" }),
  ).toBeVisible();
  await page.goto(origin + "/insurance/products/not-an-id");
  await expect(
    page.getByRole("heading", { name: "This page is unavailable" }),
  ).toBeVisible();
  await page.goto(origin + "/disclosures");
  await expect(
    page.getByText(
      "Please do not enter personal information or upload documents.",
      { exact: false },
    ),
  ).toBeVisible();
  const catalog = await page.request.get(api + "/v1/marketplace/catalog");
  const { notice } = await catalog.json();
  expect(notice.version).toBeTruthy();
  expect(await page.content()).not.toContain(notice.version);
});

test("health and upcoming categories have distinct discovery paths", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(origin!);
  await page.getByRole("link", { name: "Explore health cover" }).click();
  await expect(
    page.getByRole("heading", { name: "Health insurance", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Everyday Health Cover" }),
  ).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toHaveText(
    "Discover cover",
  );
  await captures(page, "health-landing");
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await captures(page, "health-landing-mobile");
  await page.goto(origin!);
  await page.getByRole("link", { name: "Travel Coming later" }).click();
  await expect(
    page.getByRole("heading", { name: "No products are published here yet" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Browse all insurance", exact: true }),
  ).toBeVisible();
});

test("catalog recovers from API errors and announces loading", async ({
  page,
}) => {
  let fail = true;
  let releaseDetail!: () => void;
  const holdDetail = new Promise<void>((release) => {
    releaseDetail = release;
  });
  const proxy = createServer(async (request, response) => {
    if (fail) {
      response.writeHead(503).end();
      return;
    }
    try {
      if (request.url?.includes("/products/")) await holdDetail;
      const upstream = await fetch(new URL(request.url ?? "/", api));
      response
        .writeHead(upstream.status, { "Content-Type": "application/json" })
        .end(await upstream.text());
    } catch {
      response.writeHead(502).end();
    }
  }).listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const address = proxy.address();
  if (!address || typeof address === "string")
    throw new Error("Missing fault proxy port");
  const portReservation = createServer().listen(0, "127.0.0.1");
  await once(portReservation, "listening");
  const websiteAddress = portReservation.address();
  portReservation.close();
  if (!websiteAddress || typeof websiteAddress === "string")
    throw new Error("Missing test website port");
  const website = "http://127.0.0.1:" + websiteAddress.port;
  const cwd = resolve("apps/website");
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--port",
      String(websiteAddress.port),
      "--hostname",
      "127.0.0.1",
    ],
    {
      cwd,
      env: {
        ...process.env,
        MARKETPLACE_API_URL: "http://127.0.0.1:" + address.port,
      },
      stdio: "ignore",
      windowsHide: true,
    },
  );
  try {
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(website + "/insurance")).status;
          } catch {
            return 0;
          }
        },
        { timeout: 12_000 },
      )
      .toBe(200);
    await page.goto(website + "/insurance");
    await expect(page.getByRole("alert").first()).toContainText(
      "Insurance discovery is temporarily unavailable",
    );
    fail = false;
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(
      page.getByRole("heading", {
        name: guided ? "5 sample products" : "4 sample products",
      }),
    ).toBeVisible();
    const path = await page
      .getByRole("link", { name: "Explore Open Road Car Cover" })
      .getAttribute("href");
    expect(path).toBeTruthy();
    const navigation = page.goto(website + path, { waitUntil: "commit" });
    await expect(page.getByRole("status")).toContainText("Loading insurance", {
      timeout: 3500,
    });
    releaseDetail();
    await navigation;
    await expect(
      page.getByRole("heading", { name: "Open Road Car Cover", exact: true }),
    ).toBeVisible();
  } finally {
    releaseDetail();
    child.kill();
    proxy.closeAllConnections();
    proxy.close();
  }
});
