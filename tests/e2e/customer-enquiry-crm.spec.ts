import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { generateSync } from "otplib";
import { fillPrivate, requireSignedInFixture } from "./security-fixtures";

const crm = "http://127.0.0.1:3002";

for (const [name, width, height, index] of [
  ["desktop", 1280, 900, 0],
  ["mobile", 390, 844, 1],
] as const) {
  test(
    "signed-in customer, enquiry, lead and pipeline workflow on " + name,
    async ({ page, request }) => {
      test.setTimeout(60_000);
      const users = JSON.parse(
        process.env.CRM_BROWSER_USERS ?? "[]",
      ) as string[];
      const secrets = JSON.parse(
        process.env.CRM_BROWSER_SECRETS ?? "[]",
      ) as string[];
      const password = process.env.CRM_BROWSER_PASSWORD;
      const sample = JSON.parse(process.env.CRM_BROWSER_SAMPLE ?? "null") as {
        customer: { id: string };
        lead: { id: string };
      } | null;
      const run = process.env.CRM_CAPTURE_RUN;
      requireSignedInFixture(
        users[index] && secrets[index] && password && sample && run,
        "CRM browser fixture",
      );
      if (!users[index] || !secrets[index] || !password || !sample || !run)
        return;
      const captures = join("test-results", "customer-enquiry-crm", run);
      await mkdir(captures, { recursive: true });
      await page.setViewportSize({ width, height });
      const screenshot = async (view: string) => {
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        await page.screenshot({
          path: join(captures, view + "-" + name + ".png"),
          fullPage: true,
          animations: "disabled",
        });
      };
      await page.goto(crm);
      const api = await request.get(crm + "/api/v1/crm/organizations", {
        headers: { "x-crm-browser": "1" },
      });
      expect(api.status()).toBe(401);
      const offOrigin = await request.post(crm + "/api/v1/session/logout", {
        headers: { "x-crm-browser": "1", origin: "http://127.0.0.1:3003" },
      });
      expect(offOrigin.status()).toBe(403);
      await page.getByLabel("Email", { exact: true }).fill(users[index]);
      await fillPrivate(page.getByLabel("Password", { exact: true }), password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const code = page.getByLabel("Authenticator code", { exact: true });
      await expect(code).toBeVisible();
      await fillPrivate(code, generateSync({ secret: secrets[index] }));
      await page.getByRole("button", { name: "Verify", exact: true }).click();
      const directory = page.getByRole("heading", {
        name: "Customer directory",
      });
      await expect(directory).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Synthetic Avery" }),
      ).toBeVisible();
      const cookies = await page.context().cookies(crm);
      expect(
        cookies.find(({ name }) => name === "insurance-crm-local"),
      ).toMatchObject({ httpOnly: true, sameSite: "Strict" });
      await screenshot("customer-directory");
      await page.getByRole("link", { name: "Synthetic Avery" }).click();
      await expect(
        page.getByRole("heading", { name: "Synthetic Avery" }),
      ).toBeVisible();
      await expect(
        page.getByText("Customer 360", { exact: true }),
      ).toBeVisible();
      await screenshot("customer-360");
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Customers", exact: true })
        .click();
      await page.getByRole("link", { name: "New customer" }).click();
      const nameInput =
        name === "desktop"
          ? "Synthetic Desktop Prospect"
          : "Synthetic Mobile Prospect";
      await page.getByLabel("Display name").fill(nameInput);
      if (name === "mobile")
        await page
          .getByRole("combobox", { name: "Customer type", exact: true })
          .selectOption("CORPORATE");
      await page.getByRole("button", { name: "Save customer" }).click();
      await expect(
        page.getByRole("heading", { name: nameInput }),
      ).toBeVisible();
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Enquiries", exact: true })
        .click();
      await page.getByRole("link", { name: "New enquiry" }).click();
      await expect(
        page.getByRole("heading", { name: "New enquiry", exact: true }),
      ).toBeVisible();
      await page.getByLabel("Find customer or prospect").fill(nameInput);
      await page.getByRole("button", { name: nameInput, exact: true }).click();
      await page
        .getByRole("combobox", { name: "Product category", exact: true })
        .selectOption({ label: "Synthetic Motor" });
      await page
        .getByRole("combobox", { name: "Requirement", exact: true })
        .selectOption("New cover");
      await page
        .getByRole("combobox", { name: "Pinned form", exact: true })
        .selectOption("cover_intake");
      await screenshot("enquiry-creation");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(
        page.getByRole("heading", { name: "Edit enquiry" }),
      ).toBeVisible();
      await page
        .getByRole("combobox", { name: /Synthetic data only/ })
        .selectOption("true");
      await page.getByRole("button", { name: "Save as open" }).click();
      await expect(
        page.getByRole("heading", { name: "Enquiry detail" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Convert to lead" }).click();
      await expect(
        page.getByRole("heading", { name: "Lead detail" }),
      ).toBeVisible();
      await page.getByLabel("Due date and time").fill("2026-12-22T10:00");
      await page.getByRole("button", { name: "Add follow-up" }).click();
      await expect(
        page.getByRole("button", { name: "Complete task" }),
      ).toBeVisible();
      const transition = page.getByRole("combobox", {
        name: "Move to stage",
        exact: true,
      });
      await transition.selectOption("contacted");
      await page
        .getByRole("button", { name: "Move stage", exact: true })
        .click();
      await expect(
        transition.getByRole("option", { name: "Qualified", exact: true }),
      ).toHaveCount(1);
      await screenshot("lead-detail");
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Follow-ups", exact: true })
        .click();
      await expect(
        page.getByRole("link", { name: "Follow up", exact: true }).first(),
      ).toBeVisible();
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Assignments", exact: true })
        .click();
      const selectedLead = page.getByRole("checkbox", {
        name: "Select " + nameInput,
        exact: true,
      });
      await selectedLead.check();
      await page
        .getByRole("combobox", { name: "Employee", exact: true })
        .selectOption({ label: "Synthetic Assigned" });
      await page.getByRole("button", { name: "Assign", exact: true }).click();
      await expect(selectedLead).not.toBeChecked();
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Leads", exact: true })
        .click();
      await expect(page.getByText(nameInput, { exact: true })).toBeVisible();
      await screenshot("lead-directory");
      await page
        .getByRole("navigation")
        .getByRole("link", { name: "Sales pipeline", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Current pipeline" }),
      ).toBeVisible();
      await screenshot("sales-pipeline");
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Sign in", exact: true }),
      ).toBeVisible();
    },
  );
}
