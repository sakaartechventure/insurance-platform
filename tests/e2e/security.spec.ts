import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { generateSync } from "otplib";
import {
  adminOrigin,
  browserHeaders,
  browserSignIn,
  enrollBrowserAuthenticator,
  fillPrivate,
  openSecuritySettings,
  requireSignedInFixture,
} from "./security-fixtures";

test("manages authenticators and browser sessions without exposing credentials", async ({
  page,
  request,
}) => {
  const email = process.env.H2_BROWSER_EMAIL;
  const password = process.env.H2_BROWSER_PASSWORD;
  requireSignedInFixture(
    email && password,
    "Requires a new synthetic security fixture",
  );
  test.setTimeout(90_000);
  const securityUrl = adminOrigin + "/security";
  const browserApi = adminOrigin + "/api/v1/session";
  const api = "http://127.0.0.1:4000/v1/session";
  const out = join("test-results", process.env.H2_CAPTURE_DIR ?? "h2-security");
  await mkdir(out, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(adminOrigin);
  await browserSignIn(page, email!, password!);
  const secret = await enrollBrowserAuthenticator(page, password!, true);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Account security" }),
  ).toBeVisible();
  await expect(page.getByText(/Authenticator enrolled/)).toBeVisible();
  await expect(page.getByText("Browser · This session")).toBeVisible();
  expect(await page.evaluate(() => localStorage.length)).toBe(0);

  const failure = await page.request.post(browserApi + "/logout", {
    headers: { ...browserHeaders, Origin: "https://unrelated.invalid" },
  });
  expect(failure.status()).toBe(403);
  if (process.env.PLAYWRIGHT_SIGNED_IN_REQUIRED === "1") {
    const publicHeaders = {
      ...browserHeaders,
      "X-Admin-Edge-IP": "198.18.1.2",
      "X-Forwarded-For": "198.18.1.3",
      "X-Admin-Edge-Proof": "not-a-proxy-proof",
    };
    const spoofed = await page.request.post(browserApi + "/logout", {
      headers: publicHeaders,
    });
    expect(spoofed.status()).toBe(403);
    expect(
      (
        await page.request.get(browserApi, { headers: browserHeaders })
      ).status(),
    ).toBe(200);
  }
  expect(
    (
      await page.request.post(browserApi + "/logout", {
        headers: { Origin: adminOrigin },
      })
    ).status(),
  ).toBe(403);

  const other = await request.post(api, { data: { email, password } });
  expect(other.status()).toBe(200);
  const headers = {
    Authorization: "Bearer " + (await other.json()).accessToken,
  };
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Revoke session", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Revoke session", exact: true })
    .click();
  await expect(page.getByText("Session signed out.")).toBeVisible();
  expect((await request.get(api, { headers })).status()).toBe(401);

  await page.getByRole("button", { name: "Replace recovery codes" }).click();
  const codePanel = page.getByRole("heading", {
    name: "Save your recovery codes",
  });
  await expect(codePanel).toBeVisible();
  await page.getByRole("button", { name: "Done saving codes" }).click();
  await expect(codePanel).toHaveCount(0);
  await expect(page.getByLabel("Authenticator setup key")).toHaveCount(0);
  await page.screenshot({
    path: join(out, "account-security-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  await page.screenshot({
    path: join(out, "account-security-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });

  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto(adminOrigin);
  await browserSignIn(page, email!, password!);
  await expect(
    page.getByRole("heading", { name: "Verify your authenticator" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Verify with authenticator" }).click();
  await fillPrivate(
    page.getByLabel("Authenticator code"),
    generateSync({ secret }),
  );
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(
    page.getByRole("heading", { name: "Company profile" }),
  ).toBeVisible();
  await openSecuritySettings(page);
  await expect(page).toHaveURL(securityUrl);
  await page.getByLabel("Account menu").click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});
