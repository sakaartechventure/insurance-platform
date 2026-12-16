import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { browserSignIn, requireSignedInFixture } from "./security-fixtures";

const email = process.env.PHASE02_TEST_EMAIL;
const password = process.env.PHASE02_TEST_PASSWORD;

test("creates and transfers an employee in the responsive admin workspace", async ({
  page,
  request,
}) => {
  requireSignedInFixture(
    email && password && process.env.PHASE02_EMPLOYEE_UI === "1",
    "Requires a synthetic employee administrator",
  );
  test.setTimeout(240_000);
  page.setDefaultTimeout(25_000);
  const check = expect.configure({ timeout: 20_000 });
  const captures = join(
    "test-results",
    process.env.PLAYWRIGHT_EMPLOYEE_SCREEN_DIR ?? "employee-management",
  );
  await mkdir(captures, { recursive: true });
  const screenshot = (name: string) =>
    page.screenshot({ path: join(captures, name + ".png"), fullPage: true });
  const stamp = Date.now().toString(36).toUpperCase();
  const person = "Avery Meridian";
  const api = "http://127.0.0.1:4000/v1";
  const login = await request.post(api + "/session", {
    data: { email, password },
  });
  expect(login.ok()).toBe(true);
  const headers = {
    authorization: "Bearer " + (await login.json()).accessToken,
  };
  const companies = await request.get(api + "/organizations", { headers });
  expect(companies.ok()).toBe(true);
  const [company] = await companies.json();
  const branchName = "Commercial Training Branch " + stamp;
  const branchCode = "EMP-BR-" + stamp;
  const branch = await request.post(
    api + "/organizations/" + company.id + "/units",
    {
      headers,
      data: {
        name: branchName,
        code: branchCode,
        kind: "branch",
        parentId: null,
      },
    },
  );
  expect(branch.ok()).toBe(true);
  await page.goto("http://127.0.0.1:3003/");
  await browserSignIn(page, email!, password!);
  await page.getByRole("link", { name: "Employees", exact: true }).click();
  await check(
    page.getByRole("heading", { name: "Employees", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add employee" }).click();
  const form = page.getByRole("dialog", { name: "Add employee" });
  await check(form.getByLabel("Employee code")).toBeVisible();
  await screenshot("creation-desktop");
  await form.getByRole("button", { name: "Save employee" }).click();
  await check(form.getByText("First name is required.")).toBeVisible();
  await form.getByLabel("Employee code").fill("EMP-" + stamp);
  await form.getByLabel("First name").fill("Avery");
  await form.getByLabel("Last name").fill("Meridian");
  await form
    .getByLabel("Work email")
    .fill(
      "employee-commercial-client-services-" +
        stamp.toLowerCase() +
        "@example.invalid",
    );
  await form.getByLabel("Designation").fill("Commercial Operations Specialist");
  await form.getByLabel("Joining date").fill("2026-01-12");
  await form.getByRole("button", { name: "Save employee" }).click();
  await check(page.getByRole("heading", { name: person })).toBeVisible();
  const profileUrl = page.url();
  await screenshot("profile-desktop");
  await page.getByRole("button", { name: "Edit employee" }).click();
  const edit = page.getByRole("dialog", { name: "Edit employee" });
  await edit
    .getByLabel("Designation")
    .fill("Senior Commercial Operations Specialist");
  await edit.getByRole("button", { name: "Save employee" }).click();
  await check(
    page.getByText("Senior Commercial Operations Specialist"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Transfer" }).click();
  const transfer = page.getByRole("dialog", { name: "Transfer employee" });
  const units = transfer.getByRole("combobox", {
    name: "Branch or department",
  });
  await check.poll(() => units.locator("option").count()).toBeGreaterThan(1);
  await units.selectOption({ label: branchName + " · branch · " + branchCode });
  await transfer.getByRole("button", { name: "Save transfer" }).click();
  const history = page.getByRole("region", {
    name: "Employee assignment history",
  });
  await check(history.getByRole("row")).toHaveCount(3);
  await screenshot("history-desktop");
  await page
    .getByRole("button", { name: "Send invitation", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Send account invitation" })
    .getByRole("button", { name: "Confirm" })
    .click();
  await check(
    page.getByText("Invitation pending", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to employees" }).click();
  await page.getByLabel("Search employees").fill("EMP-" + stamp);
  const row = page.getByRole("row").filter({ hasText: "EMP-" + stamp });
  await check(row).toBeVisible();
  await screenshot("directory-desktop");

  await page.setViewportSize({ width: 390, height: 850 });
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
  await check.poll(fits).toBe(true);
  await screenshot("directory-mobile");
  await page.getByRole("button", { name: "Add employee" }).click();
  await check(form).toBeVisible();
  await screenshot("creation-mobile");
  await form.getByRole("button", { name: "Cancel" }).click();
  await row.getByRole("link", { name: person }).click();
  await check(page).toHaveURL(profileUrl);
  await check(page.getByRole("heading", { name: person })).toBeVisible();
  await check.poll(fits).toBe(true);
  await screenshot("profile-mobile");
  await history.scrollIntoViewIfNeeded();
  await screenshot("history-mobile");
});
