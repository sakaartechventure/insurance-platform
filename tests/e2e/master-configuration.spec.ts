import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  adminOrigin,
  browserHeaders,
  browserSignIn,
  enrollBrowserAuthenticator,
  requireSignedInFixture,
  test,
} from "./security-fixtures";
import {
  familySample,
  newField,
  sampleForms,
} from "../../apps/admin/app/dynamic-form-templates";
import {
  type FormBundle,
  type MasterDirectory,
  type ProductRequirements,
} from "../../packages/contracts/src";

const maker = process.env.E2_MAKER_EMAIL;
const checker = process.env.E2_REVIEWER_EMAIL;
const password = process.env.E2_BROWSER_PASSWORD;
const run = process.env.E2_CAPTURE_RUN ?? "local";
const directory = resolve("test-results", "master-configuration", run);
const exact = (name: string) => ({ name, exact: true });
const settings = (payload: unknown) => ({
  payload,
  reason: "Synthetic E2 browser verification",
  effectiveFrom: null,
  expiresAt: null,
  replacesVersionId: null,
});
type Version = { id: string; revision: number; digest: string };

async function api<T>(page: Page, path: string, body?: unknown) {
  const response = await page.request.fetch(adminOrigin + "/api" + path, {
    headers: browserHeaders,
    method: body === undefined ? "GET" : "POST",
    data: body,
  });
  const result = await response.json();
  expect(
    response.ok(),
    path + ": " + (response.ok() ? "" : JSON.stringify(result)),
  ).toBe(true);
  return result as T;
}

async function transition(
  page: Page,
  path: string,
  version: Version,
  act: string,
) {
  return api<Version>(page, path + "/" + version.id + "/" + act, {
    expectedRevision: version.revision,
    digest: version.digest,
    reason: "SYNTHETIC_VERIFICATION",
  });
}

async function publish(
  author: Page,
  reviewer: Page,
  path: string,
  version: Version,
) {
  const submitted = await transition(author, path, version, "submit");
  const approved = await transition(reviewer, path, submitted, "approve");
  return transition(reviewer, path, approved, "publish");
}

async function capture(page: Page, target: Locator, name: string) {
  for (const [viewport, width, height] of [
    ["desktop", 1280, 900],
    ["mobile", 390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(target).toBeVisible();
    await target.evaluate((node) => {
      node.scrollIntoView({ block: "start" });
      window.scrollBy(0, innerWidth >= 768 ? -75 : -18);
    });
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      suspects: [...document.querySelectorAll("main *")]
        .filter(
          (element) =>
            element.getBoundingClientRect().right >
            document.documentElement.clientWidth + 1,
        )
        .slice(0, 6)
        .map(
          (element) =>
            element.tagName +
            " " +
            (element.textContent ?? "").trim().slice(0, 65),
        ),
    }));
    expect(layout.width, layout.suspects.join(" | ")).toBeLessThanOrEqual(
      width,
    );
    await page.screenshot({
      path: resolve(directory, name + "-" + viewport + ".png"),
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("manages governed E2 configuration and exercises signed-in motor and health form previews on desktop and mobile", async ({
  page,
  browser,
  extraHTTPHeaders,
}) => {
  requireSignedInFixture(
    maker && checker && password,
    "E2 platform maker and reviewer are required",
  );
  test.setTimeout(220_000);
  await mkdir(directory, { recursive: true });
  const reviewContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    extraHTTPHeaders: extraHTTPHeaders && {
      ...extraHTTPHeaders,
      "X-Admin-Edge-IP": extraHTTPHeaders["X-Admin-Edge-IP"]!.replace(
        "198.18.",
        "198.19.",
      ),
    },
  });
  try {
    const review = await reviewContext.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(adminOrigin + "/business-configuration");
    await browserSignIn(page, maker!, password!);
    await enrollBrowserAuthenticator(page, password!, true);
    await review.goto(adminOrigin + "/business-configuration");
    await browserSignIn(review, checker!, password!);
    await enrollBrowserAuthenticator(review, password!, true);
    const org = (
      await api<{ id: string; code: string }[]>(page, "/v1/organizations")
    ).find(({ code }) => code.startsWith("h3-"))!;
    expect(org?.id).toBeTruthy();
    const prefix = "/v1/organizations/" + org.id;
    const cfg = prefix + "/business-configuration";
    const forms = cfg + "/ORGANIZATION/dynamic-forms/workspace/versions";
    const masters = (namespace: string) =>
      cfg + "/ORGANIZATION/master-data/" + namespace + "/versions";
    const requirements = (
      scope: "PLATFORM" | "ORGANIZATION",
      subject: string,
    ) => cfg + "/" + scope + "/product-requirements/" + subject + "/versions";

    await page.goto(adminOrigin + "/business-configuration");
    await page.getByRole("link", exact("Master data")).click();
    await page.getByLabel("Master namespace").selectOption("vehicles");
    await page.getByRole("button", exact("New master draft")).click();
    await page
      .getByLabel("Change reason")
      .fill("Verify the synthetic vehicle hierarchy");
    await page
      .getByRole("button", exact("Load synthetic master values"))
      .click();
    await page.getByLabel("Draft item").selectOption("model_a");
    await expect(page.getByLabel("Parent item")).toHaveValue("make_amber");
    await page
      .getByLabel("Item description")
      .fill("Fictional model used for dependent selection.");
    await capture(
      page,
      page.getByRole("group", exact("Master item")),
      "master-management",
    );
    await page.getByRole("button", exact("Validate and preview")).click();
    await expect(
      page.getByText("Draft validated.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", exact("Save configuration draft")).click();
    await expect(
      page.getByText("Draft version saved.", { exact: true }),
    ).toBeVisible();
    const [savedMaster] = await api<Version[]>(page, masters("vehicles"));
    const vehicleVersion = await publish(
      page,
      review,
      masters("vehicles"),
      savedMaster!,
    );
    await page.reload();
    await page.getByLabel("Master namespace").selectOption("vehicles");
    await page.getByLabel("Search master values").fill("Amber A");
    await expect(
      page.getByRole("region", exact("Published master values")),
    ).toContainText("Amber A");

    const docs: MasterDirectory = {
      label: "Synthetic evidence types",
      description: "",
      items: [
        {
          id: "sample_transfer",
          code: "SAMPLE_TRANSFER",
          label: "Sample vehicle transfer evidence",
          description: "",
          order: 1,
          parentId: null,
          effectiveFrom: null,
          expiresAt: null,
          retired: false,
          references: [],
        },
      ],
    };
    const docsVersion = await publish(
      page,
      review,
      masters("document_types"),
      await api<Version>(page, masters("document_types"), settings(docs)),
    );
    const insurer = await api<{ id: string }>(
      page,
      prefix + "/insurance-companies",
      {
        identifier: "E2-" + run,
        shortCode: "E2-" + run,
        name: "Synthetic E2 insurer " + run,
        legalName: "Synthetic E2 insurer " + run,
        classification: "GENERAL",
        status: "ACTIVE",
      },
    );
    const category = await api<{ id: string }>(
      page,
      prefix + "/insurance-catalog/categories",
      {
        code: "E2-" + run,
        name: "Synthetic E2 category " + run,
        parentId: null,
      },
    );
    const product = await api<{ id: string }>(
      page,
      prefix + "/insurance-catalog/products",
      {
        insurerId: insurer.id,
        categoryId: category.id,
        code: "E2-" + run,
        externalCode: null,
        name: "Synthetic Motor E2 " + run,
        classification: null,
        status: "DRAFT",
        effectiveDate: "2025-01-01",
        expiryDate: null,
      },
    );
    const base = requirements("PLATFORM", product.id);
    const local = requirements("ORGANIZATION", product.id);
    const baseRules: ProductRequirements = {
      productId: product.id,
      planId: null,
      allowOrganizationExtensions: true,
      channels: ["employeeAssisted"],
      fields: [
        {
          ...newField("insurer_confirmation", "Synthetic insurer confirmation"),
          type: "boolean",
          required: true,
        },
      ],
      questions: [{ field: "insurer_confirmation" }],
      documents: [],
    };
    const baseVersion = await publish(
      page,
      review,
      base,
      await api<Version>(page, base, settings(baseRules)),
    );
    await page.goto(adminOrigin + "/insurance-product-requirements");
    await page.getByLabel("Filter catalog").fill(run);
    await page.getByRole("button", exact("Search catalog")).click();
    await page.getByLabel("Catalog product").selectOption(product.id);
    await page
      .getByRole("button", exact("New product requirements draft"))
      .click();
    await page
      .getByLabel("Change reason")
      .fill("Synthetic conditional evidence");
    await page.getByLabel("Question key").fill("transfer_needed");
    await page.getByRole("button", exact("Add product question")).click();
    await page
      .getByLabel("Field label")
      .fill("Was the fictional vehicle transferred?");
    await page.getByLabel("Always required").check();
    await capture(
      page,
      page
        .getByRole("region", exact("Product question configuration"))
        .getByRole("heading", exact("Product questions")),
      "product-questions",
    );
    await page
      .getByRole("button", exact("Pin effective document types"))
      .click();
    await expect(
      page.getByLabel("Published document directory version IDs"),
    ).toHaveValue(docsVersion.id);
    await page.getByLabel("Checklist rule key").fill("transfer_evidence");
    await page.getByRole("button", exact("Add document requirement")).click();
    await page.getByLabel("Document type ID").fill("sample_transfer");
    const when = page.getByRole("group", exact("Require document when"));
    await when.getByLabel("Condition source").selectOption("transfer_needed");
    await when.getByLabel("Comparison value").selectOption("true");
    await capture(
      page,
      page.getByRole("region", exact("Document checklist configuration")),
      "document-requirements",
    );
    await page.getByRole("button", exact("Validate and preview")).click();
    await expect(
      page.getByText("Draft validated.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", exact("Save configuration draft")).click();
    await expect(
      page.getByText("Draft version saved.", { exact: true }),
    ).toBeVisible();
    const [rules] = await api<Version[]>(page, local);
    const localVersion = await publish(page, review, local, rules!);

    const bundle: FormBundle = structuredClone(sampleForms);
    const parentFields: Record<string, string | undefined> = {
      vehicle_category: undefined,
      vehicle_make: "vehicle_category",
      vehicle_model: "vehicle_make",
      vehicle_variant: "vehicle_model",
    };
    bundle.fields = bundle.fields.map((field) =>
      Object.hasOwn(parentFields, field.key)
        ? {
            ...field,
            options: [],
            master: {
              namespace: "vehicles",
              versionIds: [vehicleVersion.id],
              parentField: parentFields[field.key],
            },
          }
        : field,
    );
    bundle.fields.push(...familySample.fields.slice(1));
    bundle.forms.push(...familySample.forms);
    const motor = bundle.forms.find(({ key }) => key === "motor_enquiry")!;
    motor.product = {
      versionIds: [baseVersion.id, localVersion.id],
      channel: "employeeAssisted",
    };
    await publish(
      page,
      review,
      forms,
      await api<Version>(page, forms, settings(bundle)),
    );
    await page.goto(adminOrigin + "/business-configuration/forms");
    await page.getByRole("button", exact("Motor insurance enquiry")).click();
    await page.getByRole("button", exact("Resolve governed preview")).click();
    const motorPreview = page.getByRole(
      "region",
      exact("Motor insurance enquiry"),
    );
    await motorPreview
      .getByLabel(/Vehicle category/)
      .selectOption("sample_car");
    await motorPreview.getByLabel(/Make reference/).selectOption("make_amber");
    await motorPreview.getByLabel(/Model reference/).selectOption("model_a");
    await motorPreview
      .getByLabel(/Variant reference/)
      .selectOption("variant_a");
    await motorPreview
      .getByLabel(/Vehicle category/)
      .selectOption("sample_cycle");
    await expect(motorPreview.getByLabel(/Make reference/)).toHaveValue("");
    await expect(motorPreview.getByLabel(/Model reference/)).toHaveValue("");
    await motorPreview.getByLabel(/Make reference/).selectOption("make_cobalt");
    await motorPreview.getByLabel(/Model reference/).selectOption("model_b");
    await motorPreview
      .getByLabel(/Variant reference/)
      .selectOption("variant_b");
    await motorPreview
      .getByLabel(/fictional vehicle transferred/)
      .selectOption("true");
    await expect(
      motorPreview.getByRole("region", exact("Required documents")),
    ).toContainText("Sample vehicle transfer evidence");
    await capture(
      page,
      motorPreview.getByRole("group", exact("Vehicle references")),
      "dependent-dropdowns",
    );

    await page.getByRole("button", exact("Published forms")).click();
    await page
      .getByRole("button", exact("Start Synthetic health family enquiry"))
      .click();
    const health = page.getByRole(
      "region",
      exact("Synthetic health family enquiry"),
    );
    await health.getByLabel(/Include family members/).selectOption("true");
    await health.getByLabel(/Synthetic data only/).selectOption("true");
    await health.getByRole("button", exact("Add member")).click();
    const first = health.getByRole("group", exact("Member 1"));
    await first.getByLabel(/Relationship/).selectOption("child");
    await first.getByLabel(/Age in years/).fill("12");
    await first
      .getByLabel(/Student in this fictional scenario/)
      .selectOption("true");
    await health.getByRole("button", exact("Add member")).click();
    await health.getByRole("button", exact("Remove member 2")).click();
    await capture(
      page,
      health.getByRole("group", exact("Household members")),
      "health-family-form",
    );
    await page.getByRole("button", exact("Save response draft")).click();
    await expect(
      page.getByText("Synthetic draft saved.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", exact("Submit synthetic response")).click();
    await expect(
      page.getByText("Synthetic response submitted.", { exact: true }),
    ).toBeVisible();
  } finally {
    await reviewContext.close();
  }
});
