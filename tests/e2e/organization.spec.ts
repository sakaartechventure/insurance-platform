import { test } from "./security-fixtures";
import { expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fillPrivate, requireSignedInFixture } from "./security-fixtures";

const email = process.env.PHASE02_TEST_EMAIL;
const password = process.env.PHASE02_TEST_PASSWORD;
const manager = process.env.PHASE02_TEST_MANAGER;

test("manages organization records using the live admin API", async ({
  page,
}) => {
  requireSignedInFixture(
    email && password && manager,
    "Requires two synthetic local organization managers",
  );
  test.setTimeout(240_000);
  page.setDefaultTimeout(25_000);
  const check = expect.configure({ timeout: 20_000 });
  const captures = join(
    "test-results",
    process.env.PLAYWRIGHT_ORGANIZATION_SCREEN_DIR ?? "admin-ui-refinement",
  );
  await mkdir(captures, { recursive: true });
  await page.goto("http://127.0.0.1:3003");
  await page.getByLabel("Email").fill(email!);
  await fillPrivate(page.getByLabel("Password"), password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await check(
    page.getByRole("heading", { name: "Company profile" }),
  ).toBeVisible();
  const dialog = page.getByRole("dialog");
  const notice = (message: string) =>
    page.getByRole("status").filter({ hasText: message });
  const editProfile = page.getByRole("button", { name: "Edit profile" });
  await editProfile.click();
  await dialog.getByRole("button", { name: "Save profile" }).click();
  await check(notice("Company profile updated.")).toBeVisible();
  await check(editProfile).toBeVisible();
  await page.screenshot({
    path: join(captures, "company.png"),
    fullPage: true,
  });
  const stamp = Date.now().toString(36).toUpperCase();
  const branchName =
    "Field Operations and Commercial Insurance Customer Service Coordination " +
    stamp;
  await page.getByRole("link", { name: "Branches", exact: true }).click();
  await page.getByRole("button", { name: "Add branch" }).click();
  await check(dialog.getByLabel("Name", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Save branch" }).click();
  await check(dialog.locator("input[name=name]:invalid")).toBeVisible();
  await page.screenshot({ path: join(captures, "create-branch.png") });
  await dialog.getByLabel("Name", { exact: true }).fill(branchName);
  await dialog.getByLabel("Code", { exact: true }).fill("BR-" + stamp);
  await dialog.getByLabel("Email").fill("branch@example.invalid");
  await dialog.getByRole("button", { name: "Save branch" }).click();
  await check(notice("New branch created.")).toBeVisible();
  await page.getByLabel("Search units").fill(branchName);
  const branch = page.getByRole("row", { name: new RegExp(branchName) });
  await check(branch).toBeVisible();
  await branch.getByLabel("Unit actions").press("Enter");
  await branch.getByRole("button", { name: "Edit" }).click();
  await dialog.getByLabel("Email").fill("updated-branch@example.invalid");
  await dialog.getByLabel("Phone").fill("+91 555 0100");
  await dialog.getByRole("button", { name: "Save branch" }).click();
  await check(notice("Changes saved.")).toBeVisible();
  await check(branch).toContainText("updated-branch@example.invalid");
  await page.screenshot({
    path: join(captures, "branches.png"),
    fullPage: true,
  });

  await page.getByRole("link", { name: "Departments & units" }).click();
  await page.getByRole("button", { name: "Add unit" }).click();
  const desk = "Service Desk " + stamp;
  await dialog.getByLabel("Name", { exact: true }).fill(desk);
  await dialog.getByLabel("Code", { exact: true }).fill("SD-" + stamp);
  await dialog
    .getByLabel("Parent unit")
    .selectOption({ label: branchName + " · BR-" + stamp });
  await dialog.getByRole("button", { name: "Save unit" }).click();
  await check(notice("New unit created.")).toBeVisible();
  await page.getByLabel("Search units").fill(desk);
  await check(page.getByRole("row", { name: new RegExp(desk) })).toBeVisible();
  await page.screenshot({ path: join(captures, "units.png"), fullPage: true });

  await page.getByRole("link", { name: "Hierarchy", exact: true }).click();
  await check(page.getByText(desk, { exact: true })).toBeVisible();
  await page.screenshot({
    path: join(captures, "hierarchy.png"),
    fullPage: true,
  });

  await page.getByRole("link", { name: "Assignments", exact: true }).click();
  await page.getByLabel("Search assignments").fill(email!);
  await page
    .getByRole("row")
    .filter({ hasText: email! })
    .getByLabel("Assignment actions")
    .press("Enter");
  await page
    .getByRole("row")
    .filter({ hasText: email! })
    .getByRole("button", { name: "Change" })
    .click();
  await dialog
    .getByRole("combobox", { name: "Unit", exact: true })
    .selectOption({ label: desk + " · SD-" + stamp });
  await dialog.getByLabel("Find manager").fill(manager!);
  await dialog
    .getByLabel("Manager", { exact: true })
    .selectOption({ label: manager! });
  await dialog.getByRole("button", { name: "Save assignment" }).click();
  await check(notice("Assignment saved.")).toBeVisible();
  await check(page.getByRole("row").filter({ hasText: email! })).toContainText(
    desk,
  );
  await page.getByLabel("Assignment history").selectOption("history");
  await check(page.getByRole("row").filter({ hasText: email! })).toContainText(
    "Company level",
  );
  await page.getByLabel("Assignment history").selectOption("current");
  await check(page.getByRole("row").filter({ hasText: email! })).toContainText(
    manager!,
  );
  await page.screenshot({
    path: join(captures, "assignments.png"),
    fullPage: true,
  });
  await page.getByLabel(email!, { exact: true }).press("Enter");
  await check(
    page
      .locator(".email-value[open]")
      .getByText(email!, { exact: true })
      .last(),
  ).toBeVisible();
  await page
    .getByLabel("Search assignments")
    .fill("no-matching-user@example.invalid");
  await check(page.getByText("No current assignments match.")).toBeVisible();
  await page.getByLabel("Search assignments").fill(email!);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await check(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await page.getByLabel("Account menu").press("Enter");
  await check(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.getByLabel("Account menu").press("Enter");
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page.getByRole("button", { name: "Open navigation" }).press("Enter");
    await check(
      page.getByRole("dialog", { name: "Administration navigation" }),
    ).toBeVisible();
    if (width === 390)
      await page.screenshot({ path: join(captures, "mobile-navigation.png") });
    await page.keyboard.press("Escape");
    await check(
      page.getByRole("dialog", { name: "Administration navigation" }),
    ).toBeHidden();
    for (const name of [
      "Company profile",
      "Branches",
      "Departments & units",
      "Hierarchy",
      "Assignments",
    ]) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page
        .getByRole("dialog", { name: "Administration navigation" })
        .getByRole("link", { name, exact: true })
        .click();
      await check(
        page.getByRole("main").getByRole("heading", { level: 1 }),
      ).toBeVisible();
      await check(
        page.getByRole("status").filter({ hasText: "Loading…" }),
      ).toHaveCount(0);
      await check
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        )
        .toBe(true);
      if (width === 390 && name === "Assignments")
        await page.screenshot({
          path: join(captures, "assignments-mobile.png"),
          fullPage: true,
        });
    }
  }
  await page.getByLabel("Account menu").press("Enter");
  await page.getByRole("button", { name: "Sign out" }).click();
  await check(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});
