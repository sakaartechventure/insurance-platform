const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@insurance/database");
const { developmentPassword, loginInput } = require("@insurance/validation");
const { createApi } = require("../dist/application");
const { hashPassword } = require("../dist/auth/credentials");
const { lockUser, revokeUserSessions } = require("../dist/auth/auth.service");
const { ConfigurationService } = require("../dist/configuration-service");
const {
  field,
  fixedKey,
  loadLocal,
  publicationActors,
  retirePublicationActors,
  settingsFor,
} = require("./marketplace-fixture.cjs");

const formKey = "motor_plan";
const directory = "mp_sample_regions";
const reasonVersion = "customer-synthetic-v1";

async function prepareDraftCatalog(
  db,
  config,
  org,
  productId,
  planId,
  fixtureActors = [],
) {
  const orgScope = "ORGANIZATION";
  const owner = { organizationId: org.id, scope: orgScope };
  const active = (family, subject) =>
    db.configurationVersion.findFirstOrThrow({
      where: {
        state: "PUBLISHED",
        stoppedAt: null,
        configuration: { ...owner, family, subject },
      },
      orderBy: { activatedFrom: "desc" },
    });
  const product = await db.insuranceProduct.findUniqueOrThrow({
    where: { id: productId },
    include: {
      category: { include: { parent: true } },
      plans: { orderBy: { code: "asc" } },
    },
  });
  // The original fixture inserted rows directly instead of using the catalog write API.
  // Backfill its exact current snapshot without altering the published catalog rows.
  await db.productVersion.createMany({
    data: {
      productId,
      version: product.version,
      snapshot: {
        ...product,
        effectiveDate: product.effectiveDate.toISOString().slice(0, 10),
        expiryDate: product.expiryDate?.toISOString().slice(0, 10) ?? null,
      },
    },
    skipDuplicates: true,
  });
  const workspace = await active("dynamic-forms", "workspace");
  const hasDraftQuestions = workspace.payload.fields.some(
    ({ key }) => key === "sample_route",
  );
  const fields = workspace.payload.fields.map((item) =>
    item.key === "internal_marker" ? { ...item, required: false } : item,
  );
  if (
    hasDraftQuestions &&
    !workspace.payload.fields.some(
      ({ key, required }) => key === "internal_marker" && required,
    )
  )
    return workspace;
  const actors = [];
  try {
    const { publish } = await publicationActors(
      db,
      config,
      org,
      randomUUID().slice(0, 8),
      actors,
    );
    if (hasDraftQuestions)
      return await publish(
        orgScope,
        "dynamic-forms",
        "workspace",
        { ...workspace.payload, fields },
        workspace.id,
      );
    const master =
      (await db.configurationVersion.findFirst({
        where: {
          state: "PUBLISHED",
          stoppedAt: null,
          configuration: {
            ...owner,
            family: "master-data",
            subject: directory,
          },
        },
      })) ??
      (await publish(orgScope, "master-data", directory, {
        label: "Fictional vehicle regions and routes",
        description: reasonVersion,
        items: [
          ["mp_north", "MP_NORTH", "Sample North", null],
          ["mp_south", "MP_SOUTH", "Sample South", null],
          ["mp_hills", "MP_HILLS", "Hill route", "mp_north"],
          ["mp_coast", "MP_COAST", "Coastal route", "mp_south"],
        ].map(([id, code, label, parentId], order) => ({
          id,
          code,
          label,
          parentId,
          order,
          description: "",
          retired: false,
          effectiveFrom: null,
          expiresAt: null,
          references: [],
        })),
      }));
    let requirements = await active("product-requirements", planId);
    if (requirements.payload.fields.some(({ type }) => type === "text")) {
      const ruleSet = {
        ...requirements.payload,
        fields: requirements.payload.fields.filter(
          ({ key }) => key !== "registered_state",
        ),
        questions: requirements.payload.questions.filter(
          ({ field }) => field !== "registered_state",
        ),
      };
      requirements = await publish(
        orgScope,
        "product-requirements",
        planId,
        ruleSet,
        requirements.id,
      );
    }
    const region = field(
      "registered_state",
      "Vehicle registration state",
      "Choose a fictional region for this sample vehicle.",
      {
        required: true,
        type: "single",
        master: { namespace: directory, versionIds: [master.id] },
      },
    );
    const location = field(
      "sample_route",
      "Sample driving route",
      "Routes depend on the fictional region you chose.",
      {
        type: "single",
        required: true,
        master: {
          namespace: directory,
          versionIds: [master.id],
          parentField: "registered_state",
        },
      },
    );
    const usage = field(
      "sample_usage_pattern",
      "Personal driving pattern",
      "Choose an example for a personally used vehicle.",
      {
        type: "single",
        options: [
          { key: "sample_weekend", label: "Weekend trips" },
          { key: "sample_daily", label: "Daily trips" },
        ],
      },
    );
    const when = { source: "vehicle_use", operator: "equals", value: true };
    const forms = workspace.payload.forms.map((form) =>
      form.key === formKey
        ? {
            ...form,
            product: {
              ...form.product,
              versionIds: [form.product.versionIds[0], requirements.id],
            },
            steps: [
              ...form.steps,
              {
                label: "Sample route",
                groups: [
                  {
                    label: "Sample cover information",
                    fields: [
                      { field: region.key },
                      { field: location.key },
                      {
                        field: usage.key,
                        visibleWhen: when,
                        requiredWhen: when,
                      },
                    ],
                  },
                ],
              },
            ],
          }
        : form,
    );
    return await publish(
      orgScope,
      "dynamic-forms",
      "workspace",
      {
        fields: [...fields, region, location, usage],
        forms,
      },
      workspace.id,
    );
  } finally {
    fixtureActors.push(...actors);
    await retirePublicationActors(db, actors);
  }
}

async function provision(
  db,
  org,
  email,
  password,
  reset = false,
  displayName = "Demo customer",
) {
  if (!email.endsWith("@example.invalid"))
    throw new Error("Use a synthetic example.invalid email.");
  const existing = await db.user.findUnique({
    where: { email },
    include: { customerAccount: true },
  });
  if (existing && existing.customerAccount?.organizationId !== org.id)
    throw new Error(
      "That identity already exists outside this synthetic customer organization.",
    );
  if (existing && !reset) return existing.customerAccount;
  const passwordHash = await hashPassword(developmentPassword.parse(password));
  return db.$transaction(async (tx) => {
    if (existing) {
      await lockUser(tx, existing.id);
      await tx.user.update({
        where: { id: existing.id },
        data: { passwordHash },
      });
      await revokeUserSessions(tx, existing.id);
      await tx.auditEvent.create({
        data: {
          organizationId: org.id,
          targetId: existing.customerAccount.id,
          action: "customer.local-credential-reset",
        },
      });
      return existing.customerAccount;
    }
    return tx.customerAccount.create({
      data: {
        displayName,
        organization: { connect: { id: org.id } },
        user: { create: { email, passwordHash } },
      },
    });
  });
}

async function run() {
  loadLocal();
  const db = new PrismaClient();
  const { app } = await createApi();
  try {
    const settings = settingsFor(fixedKey);
    const org = await db.organization.findUniqueOrThrow({
      where: { code: settings.MARKETPLACE_ORGANIZATION_CODE },
    });
    const plan = await db.insurancePlan.findFirstOrThrow({
      where: {
        code: "COMP",
        product: {
          code: "CAR",
          insurer: { identifier: "marketplace-" + fixedKey + "-brindle" },
        },
      },
    });
    await prepareDraftCatalog(
      db,
      app.get(ConfigurationService),
      org,
      plan.productId,
      plan.id,
    );
    const { email, password } = loginInput.parse({
      email:
        process.env.DEV_CUSTOMER_EMAIL ?? "customer-preview@example.invalid",
      password: process.env.DEV_CUSTOMER_PASSWORD,
    });
    try {
      await provision(
        db,
        org,
        email,
        password,
        process.env.DEV_CUSTOMER_RESET === "1",
      );
    } catch {
      throw new Error(
        "Synthetic credential provisioning failed. Check the private environment and account scope.",
      );
    }
    console.log("Synthetic customer account is ready:", email);
    console.log("Preview settings:", {
      ...settings,
      CUSTOMER_DRAFT_FORM_KEY: formKey,
    });
  } finally {
    await app.close();
    await db.$disconnect();
  }
}

module.exports = { prepareDraftCatalog, provision, formKey };
if (require.main === module)
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
