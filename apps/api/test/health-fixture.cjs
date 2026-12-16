const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@insurance/database");
const {
  healthFormKey,
  healthMembers,
  healthEntry,
  mandatoryField,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const { ConfigurationService } = require("../dist/configuration-service");
const {
  field,
  fixedKey,
  loadLocal,
  publicationActors,
  retirePublicationActors,
  settingsFor,
} = require("./marketplace-fixture.cjs");

const entries = [
  ["individual", "Individual health insurance"],
  ["family", "Family floater"],
  ["parents", "Parents and senior citizens"],
  ["renewal", "Existing policy renewal"],
  ["portability", "Policy portability"],
  ["top_up", "Top-up"],
  ["super_top_up", "Super top-up"],
];
const locations = [
  ["cedar", "Cedar State"],
  ["harbour", "Harbour State"],
  ["cedar_central", "Cedar Central", "cedar"],
  ["cedar_hills", "Cedar Hills", "cedar"],
  ["harbour_east", "Harbour East", "harbour"],
  ["cedar_sample_1", "000101 · Cedar Central", "cedar_central"],
  ["cedar_sample_2", "000201 · Cedar Hills", "cedar_hills"],
  ["harbour_sample_1", "000301 · Harbour East", "harbour_east"],
];
const sampleInsurers = [
  ["brindle_sample", "Brindle Grove Assurance"],
  ["lantern_sample", "Lantern Vale Insurance"],
  ["another_sample", "Another fictional insurer"],
];
function directory(label, data) {
  return {
    label,
    description:
      "Coverlane 003-D fictional teaching data authored for this local preview.",
    items: data.map(([id, label, parentId = null], order) => ({
      id,
      label,
      parentId,
      order,
      code: id.toUpperCase(),
      description: "",
      retired: false,
      effectiveFrom: null,
      expiresAt: null,
      references: [],
    })),
  };
}

function questionnaire(location, insurer, enabledEntries) {
  const keyOf = (key) => "health_" + key;
  const question = (key, label, help, extra = {}) =>
    field(keyOf(key), label, help, { required: true, ...extra });
  const privateField = {
    classification: "RESTRICTED",
    read: "protected",
    write: "protected",
    export: "deny",
  };
  const options = (pairs) => pairs.map(([key, label]) => ({ key, label }));
  const select = (key, label, help, pairs, extra = {}) =>
    question(key, label, help, {
      type: "single",
      options: options(pairs),
      ...extra,
    });
  const master = (key, label, help, namespace, version, parent, extra) =>
    select(key, label, help, [], {
      master: {
        namespace,
        versionIds: [version.id],
        ...(parent && { parentField: keyOf(parent) }),
      },
      ...extra,
    });
  const locationField = (key, label, parent) =>
    master(key, label, "", "mp_health_locations", location, parent);
  const match = (source, value, operator = "equals") => ({
    source: keyOf(source),
    value,
    operator,
  });
  const place = (key, visibleWhen) => ({
    field: keyOf(key),
    ...(visibleWhen && { visibleWhen }),
  });
  const step = (label, ...fields) => ({ label, groups: [{ label, fields }] });
  const existing = match("history", true);
  const fields = [
    select(
      "entry",
      "Health insurance journey",
      "",
      entries.filter(([key]) => enabledEntries.includes(key)),
    ),
    question("layered", "Top-up preference", "", { type: "boolean" }),
    select("relationship", "Relationship", "", [
      ["self", "Self"],
      ["spouse", "Spouse"],
      ["child", "Child"],
      ["parent", "Parent"],
      ["other", "Other adult"],
    ]),
    question("age", "Age in years", "Use a fictional age from 18 to 100.", {
      type: "integer",
      min: 18,
      max: 100,
      ...privateField,
    }),
    question(
      "child_age",
      "Age in years",
      "Use a fictional age from 0 to 17. For a baby under one year, use 0.",
      { type: "integer", min: 0, max: 17, ...privateField },
    ),
    locationField("state", "State"),
    locationField("city", "City", "state"),
    locationField("pin", "PIN code", "city"),
    select("coverage", "Coverage preference", "", [
      ["individual", "Individual"],
      ["family", "Family floater"],
    ]),
    select(
      "sum",
      "Preferred sum insured",
      "Choose the cover amount you want to explore.",
      [
        ["five_lakh", "₹5 lakh"],
        ["ten_lakh", "₹10 lakh"],
        ["twenty_lakh", "₹20 lakh"],
      ],
    ),
    select("tenure", "Policy tenure", "", [
      ["one_year", "1 year"],
      ["two_years", "2 years"],
    ]),
    select(
      "deductible",
      "Preferred deductible",
      "The amount above which you want top-up cover to apply.",
      [
        ["three_lakh", "₹3 lakh"],
        ["five_lakh", "₹5 lakh"],
      ],
    ),
    select(
      "benefits",
      "Optional benefits",
      "Save the benefits you’d like to explore.",
      [
        ["room_flexibility", "Room choice flexibility"],
        ["restoration", "Restoration of cover"],
        ["outpatient", "Outpatient benefit"],
      ],
      { type: "multiple", required: false },
    ),
    question(
      "history",
      "Use an existing policy example?",
      "Choose a fictional policy scenario.",
      { type: "boolean" },
    ),
    master(
      "prior_insurer",
      "Previous insurer",
      "",
      "mp_health_prior_insurers",
      insurer,
      null,
      privateField,
    ),
    select(
      "prior_cover",
      "Previous cover",
      "",
      [
        ["five_lakh", "₹5 lakh"],
        ["ten_lakh", "₹10 lakh"],
        ["other_slab", "Another cover amount"],
      ],
      privateField,
    ),
    select(
      "prior_intent",
      "What would you like to do with the previous policy?",
      "",
      [
        ["renewal", "Renew"],
        ["portability", "Explore portability"],
        ["exploring", "Explore new cover"],
      ],
      privateField,
    ),
    question("claims", "Any previous claims in this example?", "", {
      type: "boolean",
      ...privateField,
    }),
    select(
      "scenario",
      "Medical declaration example",
      "Choose a fictional scenario for this member.",
      [
        ["standard", "Example A · No pre-existing condition"],
        ["with_details", "Example B · With a sample condition"],
      ],
    ),
    select(
      "condition",
      "Pre-existing condition example",
      "Select a provided example. Use fictional information only.",
      [
        ["condition_a", "Sample condition A"],
        ["condition_b", "Sample condition B"],
      ],
      privateField,
    ),
    question("smoking", "Tobacco use in this example?", "", {
      type: "boolean",
      ...privateField,
    }),
  ];
  const steps = [
    step("Who needs cover?", place("entry"), place("layered"), {
      field: mandatoryField.key,
    }),
    step("Member information"),
    step(
      "Location and cover",
      place("state"),
      place("city"),
      place("pin"),
      place("coverage"),
      place("sum"),
      place("tenure"),
      place("deductible", match("layered", true)),
      place("benefits"),
    ),
    step(
      "Existing insurance",
      place("history"),
      place("prior_insurer", existing),
      place("prior_cover", existing),
      place("prior_intent", existing),
      place("claims", existing),
    ),
    step("Medical questions"),
  ];
  const repeating = [
    {
      key: healthMembers,
      label: "Insured members",
      minRows: 1,
      maxRows: 6,
      fields: [
        place("relationship"),
        place("age", match("relationship", "child", "differs")),
        place("child_age", match("relationship", "child")),
        place("scenario"),
        place("condition", match("scenario", "with_details")),
        place("smoking", match("relationship", "child", "differs")),
      ],
    },
  ];
  return { fields, steps, repeating };
}

async function prepareHealthCatalog(
  db,
  config,
  org,
  key,
  fixtureActors = [],
  enabledEntries = healthEntry.options,
) {
  const active = (scope, family, subject) =>
    db.configurationVersion.findFirst({
      where: {
        state: "PUBLISHED",
        stoppedAt: null,
        configuration: {
          scope,
          family,
          subject,
          organizationId: scope === "ORGANIZATION" ? org.id : null,
        },
      },
      orderBy: { activatedFrom: "desc" },
    });
  const scope = "ORGANIZATION";
  const workspace = await active(scope, "dynamic-forms", "workspace");
  if (!workspace) throw new Error("Run the marketplace fixture first.");
  if (workspace.payload.forms.some(({ key }) => key === healthFormKey)) return;
  const actors = [];
  try {
    const { publish } = await publicationActors(
      db,
      config,
      org,
      randomUUID().slice(0, 8),
      actors,
    );
    const master = async (subject, payload) =>
      (await active(scope, "master-data", subject)) ??
      publish(scope, "master-data", subject, payload);
    const location = await master(
      "mp_health_locations",
      directory("Fictional Health locations", locations),
    );
    const insurers = await master(
      "mp_health_prior_insurers",
      directory("Fictional previous Health insurers", sampleInsurers),
    );
    const product = await db.insuranceProduct.findFirstOrThrow({
      where: {
        code: "HEALTH",
        insurer: { identifier: `marketplace-${key}-lantern` },
      },
      include: { plans: true },
    });
    const plan = product.plans.find(({ code }) => code === "HOSP");
    await db.productVersion.createMany({
      data: {
        productId: product.id,
        version: product.version,
        snapshot: {
          ...product,
          effectiveDate: product.effectiveDate.toISOString().slice(0, 10),
          expiryDate: null,
        },
      },
      skipDuplicates: true,
    });
    const baseline = {
      productId: product.id,
      planId: null,
      channels: ["b2c"],
      allowOrganizationExtensions: true,
      fields: [],
      questions: [],
      documents: [],
    };
    const productRules =
      (await active("PLATFORM", "product-requirements", product.id)) ??
      (await publish("PLATFORM", "product-requirements", product.id, baseline));
    const planRules =
      (await active(scope, "product-requirements", plan.id)) ??
      (await publish(scope, "product-requirements", plan.id, {
        ...baseline,
        planId: plan.id,
      }));
    const { fields, steps, repeating } = questionnaire(
      location,
      insurers,
      enabledEntries,
    );
    await publish(
      scope,
      "dynamic-forms",
      "workspace",
      {
        fields: [...workspace.payload.fields, ...fields],
        forms: [
          ...workspace.payload.forms,
          {
            key: healthFormKey,
            label: "Health cover preferences",
            retired: false,
            steps,
            repeating,
            product: {
              versionIds: [productRules.id, planRules.id],
              channel: "b2c",
            },
          },
        ],
      },
      workspace.id,
    );
  } finally {
    fixtureActors.push(...actors);
    await retirePublicationActors(db, actors);
  }
}

async function run() {
  loadLocal();
  const db = new PrismaClient();
  const { app } = await createApi();
  try {
    const org = await db.organization.findUniqueOrThrow({
      where: { code: settingsFor(fixedKey).MARKETPLACE_ORGANIZATION_CODE },
    });
    await prepareHealthCatalog(
      db,
      app.get(ConfigurationService),
      org,
      fixedKey,
    );
    console.log("Guided Health sample configuration is ready.");
  } finally {
    await app.close();
    await db.$disconnect();
  }
}

module.exports = { prepareHealthCatalog };
if (require.main === module)
  run().catch((error) => {
    console.error(error.response ?? error.message);
    process.exitCode = 1;
  });
