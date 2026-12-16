import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { createHash } from "node:crypto";
import { generateSync } from "otplib";

export const test = base.extend({
  request: async ({ playwright, extraHTTPHeaders }, use) => {
    const client = extraHTTPHeaders?.["X-Admin-Edge-IP"];
    const proof = process.env.API_PROXY_SHARED_SECRET;
    if (
      process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED === "1" &&
      (!client || !proof)
    )
      throw new Error("Missing isolated API test proxy proof");
    const context = await playwright.request.newContext({
      extraHTTPHeaders: {
        ...extraHTTPHeaders,
        ...(client && proof
          ? {
              "X-Forwarded-For": client.replace(/^198\.18\./, "198.19."),
              "X-Insurance-Proxy-Proof": proof,
            }
          : {}),
      },
    });
    try {
      await use(context);
    } finally {
      await context.dispose();
    }
  },
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
    if (process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED !== "1")
      return use(extraHTTPHeaders);
    const proof = process.env.ADMIN_EDGE_SHARED_SECRET;
    if (!proof) throw new Error("Missing isolated test edge proof");
    const hash = createHash("sha256").update(testInfo.file).digest("hex");
    const client = `198.18.${parseInt(hash.slice(0, 2), 16)}.${parseInt(hash.slice(2, 4), 16)}`;
    await use({
      ...extraHTTPHeaders,
      "X-Admin-Edge-IP": client,
      "X-Admin-Edge-Proof": proof,
    });
  },
});

export const adminOrigin = "http://127.0.0.1:3003";
export const browserHeaders = { "X-Admin-Browser": "1", Origin: adminOrigin };

export function requireSignedInFixture(
  available: unknown,
  description: string,
) {
  if (
    process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED === "1" ||
    process.env.PLAYWRIGHT_H1_REQUIRED === "1"
  )
    expect(Boolean(available), description).toBe(true);
  test.skip(!available, description);
}

export async function fillPrivate(field: Locator, value: string) {
  try {
    await field.fill(value);
  } catch {
    throw new Error("Could not fill the private verification field");
  }
}

export async function browserSignIn(
  page: Page,
  email: string,
  password: string,
) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await fillPrivate(page.getByLabel("Password", { exact: true }), password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Account menu")).toBeVisible();
}

export async function openSecuritySettings(page: Page) {
  await page.getByLabel("Account menu").click();
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Account security", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Account security" }),
  ).toBeVisible();
}

export async function enrollBrowserAuthenticator(
  page: Page,
  password: string,
  previous = false,
) {
  await openSecuritySettings(page);
  await fillPrivate(
    page.getByLabel("Current password", { exact: true }),
    password,
  );
  await page
    .getByRole("button", { name: "Set up authenticator", exact: true })
    .click();
  const key = page.getByLabel("Authenticator setup key");
  await expect(key).toBeAttached();
  const secret = await key.textContent();
  if (!secret) throw new Error("Authenticator setup did not return a key");
  if (previous && Date.now() % 30_000 > 27_000)
    await new Promise((resolve) =>
      setTimeout(resolve, 30_050 - (Date.now() % 30_000)),
    );
  const epoch = previous
    ? Math.floor(Date.now() / 30_000) * 30 - 30
    : undefined;
  await fillPrivate(
    page.getByLabel("Authenticator code"),
    generateSync({ secret, epoch }),
  );
  await page.getByRole("button", { name: "Confirm authenticator" }).click();
  await expect(
    page.getByRole("heading", { name: "Save your recovery codes" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Done saving codes" }).click();
  await expect(page.getByText(/Privileged verification expires/)).toBeVisible();
  return secret;
}
