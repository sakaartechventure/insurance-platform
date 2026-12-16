import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import {
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
} from "./security-fixtures";

test("separates ordinary administrators from platform stewards", async ({
  browser,
  request,
  extraHTTPHeaders,
}) => {
  const admin = process.env.H1_ADMIN_EMAIL;
  const steward = process.env.H1_STEWARD_EMAIL;
  const password = process.env.H1_BROWSER_PASSWORD;
  requireSignedInFixture(
    admin && steward && password,
    "Requires two local synthetic authority fixtures",
  );
  test.setTimeout(90_000);
  const root = "http://127.0.0.1:3003";
  const api = "http://127.0.0.1:4000/v1";
  const login = await request.post(api + "/session", {
    data: { email: admin, password },
  });
  expect(login.status()).toBe(200);
  const headers = {
    Authorization: "Bearer " + (await login.json()).accessToken,
  };
  const selector = await request.get(api + "/organizations", { headers });
  expect(selector.status()).toBe(200);
  const organizations = await selector.json();
  expect(organizations).toHaveLength(1);
  for (const path of [
    "/profile",
    "/employees",
    "/access/roles",
    "/insurance-companies",
    "/insurance-catalog/products",
  ]) {
    const response = await request.get(
      api + "/organizations/" + organizations[0].id + path,
      { headers },
    );
    expect(response.status(), path).toBe(200);
  }
  await request.post(api + "/session/logout", { headers });

  for (const [email, canEdit] of [
    [admin!, false],
    [steward!, true],
  ] as const) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders,
    });
    try {
      await page.goto(root + "/insurance-products");
      await browserSignIn(page, email, password!);
      if (canEdit) {
        await expect(
          page.getByRole("heading", { name: "Insurance products" }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Add product" }),
        ).toHaveCount(0);
        await enrollBrowserAuthenticator(page, password!);
        await page.goto(root + "/insurance-products");
      }
      await expect(
        page.getByRole("heading", { name: "Insurance products" }),
      ).toBeVisible();
      const add = page.getByRole("link", { name: "Add product" });
      if (canEdit) {
        await add.click();
        await expect(
          page.getByRole("heading", { name: "Add insurance product" }),
        ).toBeVisible();
      } else {
        await expect(add).toHaveCount(0);
      }
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page
        .getByRole("link", { name: "Insurance companies", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Insurance companies" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Add insurance company" }),
      ).toHaveCount(canEdit ? 1 : 0);
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page
        .getByRole("link", { name: "Insurance categories", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Insurance categories" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add category" }),
      ).toHaveCount(canEdit ? 1 : 0);
      if (canEdit) {
        const code = "H1-" + Date.now().toString(36).toUpperCase();
        await page
          .getByRole("button", { name: "Add category", exact: true })
          .click();
        await page
          .getByLabel("Name", { exact: true })
          .fill("Synthetic stewardship " + code);
        await page.getByLabel("Internal code").fill(code);
        await page.getByRole("button", { name: "Save category" }).click();
        await expect(
          page.getByText("Category saved.", { exact: true }),
        ).toBeVisible();
      }
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
    } finally {
      await page.close();
    }
  }
});
