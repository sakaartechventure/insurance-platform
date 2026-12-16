import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  adminOrigin,
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
  test,
} from "./security-fixtures";

const maker = process.env.E1_MAKER_EMAIL;
const checker = process.env.E1_REVIEWER_EMAIL;
const password = process.env.E1_BROWSER_PASSWORD;
const capture = resolve(
  "test-results",
  "dynamic-forms",
  process.env.E1_CAPTURE_RUN ?? "local",
);
const link = "Forms and Custom Fields";
const url = adminOrigin + "/business-configuration/forms";
const exact = (name: string) => ({ name, exact: true });

async function screenshot(page: Page, target: Locator, name: string) {
  await expect(target).toBeVisible();
  await target.evaluate((element) => {
    element.scrollIntoView({ block: "start" });
    window.scrollBy(0, window.innerWidth >= 768 ? -80 : -16);
  });
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const overflowing =
      scrollWidth <= width
        ? []
        : [...document.querySelectorAll("main *")]
            .filter((element) => element.getBoundingClientRect().right > width)
            .slice(0, 8)
            .map(
              (element) =>
                element.tagName +
                " " +
                (element.textContent ?? "").trim().slice(0, 60),
            );
    return { scrollWidth, overflowing };
  });
  expect(
    layout.scrollWidth,
    layout.overflowing.join(" · "),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({
    path: resolve(capture, name + ".png"),
    animations: "disabled",
  });
}
async function decision(page: Page, name: string) {
  await page.getByRole("button", exact(name)).click();
  await page
    .getByLabel("Decision reason")
    .selectOption("SYNTHETIC_VERIFICATION");
  await page
    .getByRole("button", exact("Confirm " + name.toLowerCase()))
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Version history updated." }),
  ).toBeVisible();
}

test("builds, previews, independently publishes and resumes synthetic forms across desktop and mobile", async ({
  page,
  browser,
  extraHTTPHeaders,
}) => {
  requireSignedInFixture(
    maker && checker && password,
    "Synthetic form maker and reviewer are required",
  );
  test.setTimeout(150_000);
  await mkdir(capture, { recursive: true });
  const reviewerContext = await browser.newContext({
    extraHTTPHeaders,
    viewport: { width: 1280, height: 900 },
  });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(adminOrigin + "/business-configuration");
    await browserSignIn(page, maker!, password!);
    await page.getByRole("link", exact(link)).click();
    await expect(page.getByRole("heading", exact(link))).toBeVisible();
    await page.getByRole("button", exact("New form bundle draft")).click();
    await page
      .getByRole("button", exact("Add motor and health templates"))
      .click();
    await page.getByRole("button", exact("Custom fields")).click();
    await page.getByLabel("New field key").fill("test_distance");
    await page.getByRole("button", exact("Add custom field")).click();
    await page.getByLabel("Field label").fill("Synthetic distance");
    await page.getByLabel("Field type").selectOption("decimal");
    await page.getByLabel("Minimum value").fill("0");
    await page.getByLabel("Search fields").fill("distance");
    const registry = page.getByRole("heading", exact("Field registry"));
    await expect(
      page.getByRole("button", exact("Synthetic distance")),
    ).toBeVisible();
    await screenshot(page, registry, "field-registry-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel("Maximum value").fill("9999");
    await screenshot(page, registry, "field-registry-mobile");
    await page.getByRole("button", exact("Form builder")).click();

    const structure = page.getByRole("region", exact("Form structure editor"));
    await page.getByRole("button", exact("Mobile preview")).click();
    await structure
      .getByRole("button", exact("Move Vehicle category up"))
      .click();
    await expect(
      structure.getByRole("button", exact("Move Vehicle category up")),
    ).toBeDisabled();
    await structure
      .getByRole("button", exact("Move Vehicle category down"))
      .click();
    await screenshot(page, structure, "form-builder-mobile");

    await structure
      .getByRole("button", exact("Rules for Previous policy reference"))
      .click();
    const rules = page.getByRole("region", exact("Conditional rule editor"));
    await expect(
      rules
        .getByRole("group", exact("Visibility rule"))
        .getByLabel("Condition source"),
    ).toHaveValue("previous_insurance");
    await rules
      .getByRole("group", exact("Visibility rule"))
      .getByLabel("Comparison value")
      .selectOption("false");
    await rules
      .getByRole("group", exact("Visibility rule"))
      .getByLabel("Comparison value")
      .selectOption("true");
    await screenshot(page, rules, "condition-editor-mobile");

    const motor = page.getByRole("region", exact("Motor insurance enquiry"));
    await expect(motor.getByLabel(/Vehicle registration number/)).toBeVisible();
    await expect(motor.getByLabel(/Coverage type/)).toHaveCount(0);
    await screenshot(page, motor, "motor-preview-mobile");
    await motor.getByRole("button", exact("Insurance")).click();
    await expect(motor.getByLabel(/Previous policy reference/)).toHaveCount(0);
    await motor.getByLabel(/Previous insurance available/).selectOption("true");
    await expect(motor.getByLabel(/Previous policy reference/)).toBeVisible();

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", exact("Desktop preview")).click();
    await screenshot(page, structure, "form-builder-desktop");
    await screenshot(page, rules, "condition-editor-desktop");
    await motor.getByRole("button", exact("Vehicle")).click();
    await screenshot(page, motor, "motor-preview-desktop");

    await page.getByRole("button", exact("Health insurance enquiry")).click();
    const health = page.getByRole("region", exact("Health insurance enquiry"));
    await expect(health.getByLabel(/Coverage type/)).toBeVisible();
    await expect(health.getByLabel(/Vehicle registration number/)).toHaveCount(
      0,
    );
    await health.getByLabel(/Coverage type/).selectOption("family");
    await expect(health.getByLabel(/Relationship to applicant/)).toBeVisible();
    await screenshot(page, health, "health-preview-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", exact("Mobile preview")).click();
    await screenshot(page, health, "health-preview-mobile");
    await health.getByRole("button", exact("Insurance")).click();
    await health.getByLabel(/Existing health insurance/).selectOption("true");
    await expect(
      health.getByLabel(/Fictional prior condition disclosure/),
    ).toBeVisible();

    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByRole("button", exact("Cancel editing")).click();
    await expect(
      page.getByRole("heading", exact("Edit form bundle")),
    ).toBeVisible();
    await page
      .getByLabel("Change reason")
      .fill("Verify motor and health synthetic forms");
    await page.getByRole("button", exact("Validate and compare")).click();
    await expect(
      page.getByRole("region", exact("Version comparison")),
    ).toBeVisible();
    await page.getByRole("button", exact("Save form bundle draft")).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Draft version saved." }),
    ).toBeVisible();
    await decision(page, "Submit for review");

    const reviewer = await reviewerContext.newPage();
    await reviewer.goto(url);
    await browserSignIn(reviewer, checker!, password!);
    await reviewer.getByRole("button", exact("Versions and approval")).click();
    await reviewer.getByRole("button", exact("Version 1 · submitted")).click();
    await expect(
      reviewer.getByRole("button", exact("Approve version")),
    ).toHaveCount(0);
    await enrollBrowserAuthenticator(reviewer, password!);
    await reviewer.goto(url);
    await reviewer.getByRole("button", exact("Versions and approval")).click();
    await reviewer.getByRole("button", exact("Version 1 · submitted")).click();
    await decision(reviewer, "Approve version");
    await decision(reviewer, "Publish version");
    await expect(
      reviewer.getByRole("button", exact("Version 1 · Effective")),
    ).toBeVisible();

    await page.reload();
    await page.getByRole("button", exact("Published forms")).click();
    await page
      .getByRole("button", exact("Start Motor insurance enquiry"))
      .click();
    await page.getByRole("button", exact("Submit synthetic response")).click();
    await expect(
      page.getByRole("region", exact("Validation summary")),
    ).toBeVisible();
    await page.getByLabel(/Vehicle registration number/).fill("SYNTHETIC-101");
    await page.getByRole("button", exact("Save response draft")).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Synthetic draft saved." }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole("button", exact("Published forms")).click();
    await page
      .getByRole("button", { name: /Resume draft · motor_enquiry/ })
      .click();
    await expect(page.getByLabel(/Vehicle registration number/)).toHaveValue(
      "SYNTHETIC-101",
    );
    await page
      .getByRole("button", exact("Start Health insurance enquiry"))
      .click();
    await expect(page.getByLabel(/Coverage type/)).toBeVisible();
    await expect(page.getByLabel(/Vehicle registration number/)).toHaveCount(0);
  } finally {
    await reviewerContext.close();
  }
});
