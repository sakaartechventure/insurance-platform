import { test } from "./security-fixtures";
import { expect } from "@playwright/test";

const pages = [
  [3001, "Partner portal"],
  [3003, "Business administration"],
] as const;

for (const [port, title] of pages) {
  test(`${title} shows its development status`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:${port}`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Development status" }),
    ).toBeVisible();
  });
}

test("customer account navigation works at a mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:3000");
  await expect(
    page.getByRole("heading", { name: "Find cover for what matters." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Menu" }).click();
  await page
    .getByRole("navigation", { name: "Customer navigation" })
    .getByRole("link", { name: "Customer account" })
    .click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(
    page.getByRole("heading", { name: "Your insurance account" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Insurance marketplace" }).click();
  await expect(
    page.getByRole("heading", { name: "Find cover for what matters." }),
  ).toBeVisible();
});

test("Employee CRM starts at its authenticated workspace", async ({ page }) => {
  await page.goto("http://127.0.0.1:3002");
  await expect(
    page.getByRole("heading", { name: "Employee CRM" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});
