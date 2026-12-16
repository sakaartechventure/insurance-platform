import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fillPrivate, requireSignedInFixture } from "./security-fixtures";

test("administers scoped access and verifies mobile employee controls", async ({
  page,
}) => {
  const email = process.env.PHASE02_TEST_EMAIL;
  const password = process.env.PHASE02_TEST_PASSWORD;
  const target = process.env.PHASE02_TEST_MANAGER;
  requireSignedInFixture(
    email && password && target && process.env.PHASE02_ROLES_UI === "1",
    "Requires synthetic access administrators",
  );
  test.setTimeout(260_000);
  page.setDefaultTimeout(24_000);
  const check = expect.configure({ timeout: 20_000 });
  const capture = join(
    "test-results",
    process.env.PLAYWRIGHT_ROLE_SCREEN_DIR ?? "roles-permissions",
  );
  await mkdir(capture, { recursive: true });
  const screenshot = (name: string) =>
    page.screenshot({ path: join(capture, name + ".png"), fullPage: true });
  const stamp = Date.now().toString(36);
  const roleName = "Underwriting branch reader " + stamp;
  const mobile = { width: 390, height: 850 };
  const desktop = { width: 1280, height: 800 };
  const nav = async (name: string, small = false) => {
    if (small)
      await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("link", { name, exact: true }).click();
    await check(page.getByRole("heading", { name, exact: true })).toBeVisible();
  };
  await page.setViewportSize(desktop);
  await page.goto("http://127.0.0.1:3003");
  await page.getByLabel("Email", { exact: true }).fill(email!);
  await fillPrivate(page.getByLabel("Password", { exact: true }), password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await nav("Roles");
  await check(
    page.getByRole("region", { name: "Role directory" }),
  ).toBeVisible();
  await screenshot("roles-desktop");

  await page.getByRole("button", { name: "Create role" }).click();
  const editor = page.getByRole("dialog", { name: "Create role" });
  await editor.getByLabel("Role name").fill(roleName);
  await editor.getByLabel("Role code").fill("branch-reader-" + stamp);
  await editor
    .getByRole("checkbox", { name: /organization.units.read/ })
    .check();
  await screenshot("permission-editor-desktop");
  await editor.getByRole("button", { name: "Save role" }).click();
  await check(page.getByText("Role saved.")).toBeVisible();
  await page.getByLabel("Search roles").fill(roleName);
  await check(
    page.getByRole("row").filter({ hasText: roleName }),
  ).toBeVisible();

  await page.getByLabel("Actions for " + roleName, { exact: true }).click();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  const copy = page.getByRole("dialog", { name: "Duplicate role" });
  await check(
    copy.getByRole("checkbox", { name: /organization.units.read/ }),
  ).toBeChecked();
  await copy.getByLabel("Role code").fill("branch-reader-copy-" + stamp);
  await copy.getByRole("button", { name: "Save role" }).click();
  await check(copy).toBeHidden();
  await check(
    page.getByRole("row").filter({ hasText: "branch-reader-copy-" + stamp }),
  ).toBeVisible();
  await nav("Permission catalog");
  await check(
    page.getByText("organization.units.read", { exact: true }),
  ).toBeVisible();
  await screenshot("catalog-desktop");

  await nav("Role assignments");
  await page.getByRole("button", { name: "Assign role", exact: true }).click();
  const grant = page.getByRole("dialog", { name: "Assign role" });
  await grant.getByLabel("Find user").fill(target!);
  await grant
    .getByRole("combobox", { name: "User", exact: true })
    .selectOption({ label: target! });
  await grant.getByLabel("Find role").fill(roleName);
  await grant
    .getByRole("combobox", { name: "Role", exact: true })
    .selectOption({ label: roleName });
  await grant
    .getByRole("combobox", { name: "Scope", exact: true })
    .selectOption("descendants");
  const unit = grant.getByRole("combobox", { name: "Organizational unit" });
  await check.poll(() => unit.locator("option").count()).toBeGreaterThan(1);
  const [choice] = await unit
    .locator("option")
    .evaluateAll((elements) =>
      elements
        .slice(1, 2)
        .map((element) => (element as HTMLOptionElement).value),
    );
  await unit.selectOption(choice!);
  await grant.getByRole("button", { name: "Assign role", exact: true }).click();
  await check(page.getByText("Role assigned.")).toBeVisible();
  await page.getByLabel("Search assignments").fill(roleName);
  const granted = page.getByRole("row").filter({ hasText: roleName });
  await check(granted).toContainText("Unit and descendants");
  await screenshot("assignments-desktop");

  await nav("Effective access");
  await page.getByLabel("Find user").fill(target!);
  await page
    .getByRole("combobox", { name: "User", exact: true })
    .selectOption({ label: target! });
  await page
    .getByRole("combobox", { name: "Inspect at" })
    .selectOption(choice!);
  await page.getByRole("button", { name: "Inspect access" }).click();
  await check(
    page.getByText(roleName + " · Unit and descendants · Effective", {
      exact: true,
    }),
  ).toBeVisible();
  await screenshot("effective-access-desktop");
  await page.setViewportSize(mobile);
  const subjectHeading = page.getByRole("heading", {
    name: target!,
    exact: true,
  });
  await check
    .poll(() =>
      subjectHeading.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    )
    .toBe(true);
  await check
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await screenshot("effective-access-mobile");

  await nav("Roles", true);
  await check(
    page.getByRole("region", { name: "Role directory" }),
  ).toBeVisible();
  await screenshot("roles-mobile");
  await page.getByRole("button", { name: "Create role" }).click();
  await check(
    editor.getByRole("checkbox", { name: /organization.units.read/ }),
  ).toBeVisible();
  await screenshot("permission-editor-mobile");
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();

  await nav("Role assignments", true);
  await page.getByLabel("Search assignments").fill(roleName);
  await check(granted).toBeVisible();
  await screenshot("assignments-mobile");
  await granted.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Confirm revocation" }).click();
  await check(page.getByText("Role assignment revoked.")).toBeVisible();
  await page.getByLabel("Role assignment history").selectOption("history");
  await check(granted).toBeVisible();

  await nav("Employees", true);
  const directory = page.getByRole("region", { name: "Employee directory" });
  await check(directory).toBeVisible();
  await check
    .poll(() =>
      directory.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    )
    .toBe(true);
  await directory.focus();
  await page.keyboard.press("ArrowRight");
  await check
    .poll(() => directory.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await directory.evaluate((element) => {
    element.scrollLeft = 0;
  });
  await check
    .poll(() =>
      page.locator(".topbar").evaluate((e) => getComputedStyle(e).position),
    )
    .toBe("static");
  await check
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await screenshot("employee-directory-mobile");
  await page.getByRole("button", { name: "Add employee" }).click();
  const employeeForm = page.getByRole("dialog", { name: "Add employee" });
  await check(
    employeeForm.getByRole("button", { name: "Save employee" }),
  ).toBeInViewport();
  await check(
    employeeForm.getByRole("button", { name: "Cancel" }),
  ).toBeInViewport();
  await employeeForm.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await check(
    employeeForm.getByRole("button", { name: "Save employee" }),
  ).toBeInViewport();
  await screenshot("employee-dialog-mobile");
  await employeeForm.getByRole("button", { name: "Cancel" }).click();
  await directory.getByRole("row").nth(1).getByRole("link").first().click();
  await check(
    page.getByRole("heading", { name: "Assignment history" }),
  ).toBeVisible();
  await check(
    page.getByRole("heading", { name: "Role assignments" }),
  ).toBeVisible();
  await screenshot("employee-profile-mobile");
});
