const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@insurance/database");
const { motorFormKey } = require("@insurance/contracts");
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

const categories = {
  car: "Car",
  bike: "Bike",
  commercial: "Commercial vehicle",
};
const vehicleTree = [
  ["car", "Car"],
  ["bike", "Bike"],
  ["commercial", "Commercial vehicle"],
  ["alder", "Alder Motors", "car"],
  ["tamarind", "Tamarind Auto", "car"],
  ["lark", "Lark Cycles", "bike"],
  ["granite", "Granite Utility", "commercial"],
  ["brook", "Brook", "alder"],
  ["dune", "Dune", "alder"],
  ["grove", "Grove", "tamarind"],
  ["swiftlet", "Swiftlet", "lark"],
  ["porter", "Porter", "granite"],
  ["brook_city", "City", "brook"],
  ["brook_tour", "Tour", "brook"],
  ["dune_trail", "Trail", "dune"],
  ["grove_e", "Electric", "grove"],
  ["swiftlet_125", "125", "swiftlet"],
  ["porter_1t", "1 tonne", "porter"],
  ["city_petrol", "Petrol", "brook_city"],
  ["tour_petrol", "Petrol", "brook_tour"],
  ["tour_hybrid", "Hybrid", "brook_tour"],
  ["trail_diesel", "Diesel", "dune_trail"],
  ["grove_electric", "Electric", "grove_e"],
  ["swiftlet_petrol", "Petrol", "swiftlet_125"],
  ["porter_diesel", "Diesel", "porter_1t"],
];
const locations = [
  ["cedar_state", "Cedar State"],
  ["harbour_state", "Harbour State"],
  ["cedar_central", "ZZ01 · Cedar Central", "cedar_state"],
  ["cedar_hills", "ZZ02 · Cedar Hills", "cedar_state"],
  ["harbour_east", "ZZ03 · Harbour East", "harbour_state"],
];
const directory = (label, rows) => ({
  label,
  description:
    "Coverlane 003-C fictional teaching data, authored for local preview.",
  items: rows.map(([id, label, parentId = null], order) => ({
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
});

function questionnaire(vehicleVersion, locationVersion, insurerVersion) {
  const motor = (key, label, help, extra = {}) =>
    field("motor_" + key, label, help, { required: true, ...extra });
  const select = (key, label, help, options, extra) =>
    motor(key, label, help, {
      type: "single",
      options: options.map(([key, label]) => ({ key, label })),
      ...extra,
    });
  const master = (key, label, help, namespace, version, parentField) =>
    select(key, label, help, [], {
      master: {
        namespace,
        versionIds: [version.id],
        ...(parentField && { parentField: "motor_" + parentField }),
      },
    });
  const vehicle = (key, label, help, parent) =>
    master(key, label, help, "mp_motor_vehicles", vehicleVersion, parent);
  const location = (key, label, help, parent) =>
    master(key, label, help, "mp_motor_locations", locationVersion, parent);
  const year = (key, label, help, required) =>
    motor(key, label, help, {
      type: "integer",
      min: 1980,
      max: 2099,
      required,
    });
  const condition = (source, value, operator = "equals") => ({
    source: "motor_" + source,
    value,
    operator,
  });
  const existing = condition("entry", "new", "differs");
  const hasPolicy = condition("has_policy", true);
  const damage = condition("cover", "third_party", "differs");
  const covers = [
    ["comprehensive", "Comprehensive"],
    ["third_party", "Third-party"],
    ["own_damage", "Standalone own damage"],
  ];
  const fields = [
    vehicle(
      "category",
      "Vehicle category",
      "The category selected when you started.",
    ),
    select("entry", "Journey type", "", [
      ["registered", "Existing vehicle"],
      ["new", "New vehicle"],
      ["renewal", "Policy renewal"],
      ["manual", "Manual entry"],
    ]),
    motor(
      "registration",
      "Vehicle registration number",
      "Use a fictional number such as ZZ01AB1234.",
      { type: "text", required: false },
    ),
    vehicle("make", "Manufacturer", "", "category"),
    vehicle("model", "Model", "", "make"),
    vehicle("variant", "Variant", "", "model"),
    vehicle("fuel", "Fuel type", "", "variant"),
    year("manufacture_year", "Manufacturing year", "", true),
    year(
      "registration_year",
      "Registration year",
      "Shown in the registration record.",
      false,
    ),
    location(
      "location",
      "Registration location",
      "For a new vehicle, choose where you expect to register it.",
    ),
    location(
      "rto",
      "Registration office (RTO)",
      "Choose the fictional RTO for that location.",
      "location",
    ),
    motor(
      "has_policy",
      "Do you have a previous policy?",
      "Include expired policies. Policy details are customer declarations.",
    ),
    select("previous_cover", "Previous coverage", "", covers),
    master(
      "previous_insurer",
      "Previous insurer",
      "Choose a fictional insurer.",
      "mp_motor_prior_insurers",
      insurerVersion,
    ),
    motor(
      "policy_expiry",
      "Previous policy expiry",
      "An expiry before today indicates a possible break in cover.",
      { type: "date" },
    ),
    motor(
      "claims",
      "Any claims on the previous policy?",
      "Declare claims made during the previous period.",
    ),
    select(
      "ncb",
      "Declared No Claim Bonus",
      "Choose what your previous records show. This declaration is unverified.",
      [
        ["none", "0%"],
        ["ncb20", "20%"],
        ["ncb25", "25%"],
        ["ncb35", "35%"],
        ["ncb45", "45%"],
        ["ncb50", "50%"],
        ["unknown", "Unsure"],
      ],
    ),
    motor(
      "transfer",
      "Has ownership changed?",
      "Choose Yes if the vehicle changed owners.",
    ),
    select(
      "cover",
      "Preferred cover",
      "Comprehensive combines liability and own damage. Third-party covers liabilities to others. Standalone own damage covers your vehicle for specified events and excludes third-party liability.",
      covers,
    ),
    select(
      "idv",
      "Insured Declared Value preference",
      "IDV is the vehicle value used for covered total loss or theft, subject to policy terms.",
      [
        ["standard", "Standard value"],
        ["higher", "Explore a higher permitted value"],
        ["lower", "Explore a lower permitted value"],
        ["unsure", "Unsure"],
      ],
    ),
    select(
      "addons",
      "Add-ons you’d like to explore",
      "Add-ons extend specific benefits when a policy offers them.",
      [
        ["roadside", "Roadside assistance"],
        ["depreciation", "Depreciation cover"],
        ["engine", "Engine protection"],
      ],
      { type: "multiple", required: false },
    ),
    select(
      "deductible",
      "Deductible preference",
      "A deductible is the amount you pay toward a covered claim.",
      [
        ["standard", "Standard deductible"],
        ["higher", "Consider an additional voluntary deductible"],
        ["unsure", "Unsure"],
      ],
    ),
  ];
  const placement = (key, visibleWhen, requiredWhen) => ({
    field: "motor_" + key,
    ...(visibleWhen && { visibleWhen }),
    ...(requiredWhen && { requiredWhen }),
  });
  const step = (label, fields) => ({ label, groups: [{ label, fields }] });
  return {
    fields,
    steps: [
      step("Vehicle details", [
        { field: "synthetic_confirmation" },
        placement("category"),
        placement("entry"),
        placement(
          "registration",
          existing,
          condition("entry", "manual", "differs"),
        ),
        ...["make", "model", "variant", "fuel", "manufacture_year"].map((key) =>
          placement(key),
        ),
        placement(
          "registration_year",
          existing,
          condition("entry", "manual", "differs"),
        ),
        placement("location"),
        placement("rto"),
      ]),
      step("Previous insurance", [
        placement("has_policy", existing),
        ...[
          "previous_cover",
          "previous_insurer",
          "policy_expiry",
          "claims",
          "ncb",
        ].map((key) => placement(key, hasPolicy)),
        placement("transfer", existing),
      ]),
      step("Coverage preferences", [
        placement("cover"),
        ...["idv", "addons", "deductible"].map((key) => placement(key, damage)),
      ]),
    ],
  };
}

async function carSample(db, source, org) {
  return db.$transaction(async (tx) => {
    const found = await tx.insuranceProduct.findFirst({
      where: { code: "CAR-JOURNEY", insurerId: source.insurerId },
      include: { plans: true },
    });
    if (found) return found;
    const partnership = await tx.insurerPartnership.findFirstOrThrow({
      where: { organizationId: org.id, insurerId: source.insurerId },
    });
    const product = await tx.insuranceProduct.create({
      data: {
        code: "CAR-JOURNEY",
        name: "Vehicle Cover Preferences",
        description:
          "A fictional car insurance sample for exploring cover preferences.",
        insurerId: source.insurerId,
        categoryId: source.categoryId,
        status: "PUBLISHED",
        effectiveDate: new Date("2020-01-01"),
        plans: {
          create: { code: "PREFERENCES", name: "Car cover preferences" },
        },
      },
      include: { plans: true },
    });
    await tx.productAvailability.create({
      data: {
        productId: product.id,
        insurerId: source.insurerId,
        partnershipId: partnership.id,
        channels: { b2c: true, posp: false, employeeAssisted: false },
        newSalesEnabled: false,
      },
    });
    return product;
  });
}

async function prepareMotorCatalog(db, config, org, key, fixtureActors = []) {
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
  const orgScope = "ORGANIZATION";
  const workspace = await active(orgScope, "dynamic-forms", "workspace");
  if (!workspace) throw new Error("Run the 003-A marketplace fixture first.");
  if (
    Object.keys(categories).every((key) =>
      workspace.payload.forms.some(
        ({ key: form }) => form === motorFormKey(key),
      ),
    )
  )
    return;
  const actors = [];
  try {
    const { publish } = await publicationActors(
      db,
      config,
      org,
      randomUUID().slice(0, 8),
      actors,
    );
    const master = async (subject, data) =>
      (await active(orgScope, "master-data", subject)) ??
      publish(orgScope, "master-data", subject, data);
    const vehicle = await master(
      "mp_motor_vehicles",
      directory("Fictional vehicle tree", vehicleTree),
    );
    const location = await master(
      "mp_motor_locations",
      directory("Fictional RTO locations", locations),
    );
    const insurers = await master(
      "mp_motor_prior_insurers",
      directory("Fictional previous insurers", [
        ["brindle_sample", "Brindle Grove Assurance"],
        ["lantern_sample", "Lantern Vale Insurance"],
        ["other_sample", "Another fictional insurer"],
      ]),
    );
    const { fields, steps } = questionnaire(vehicle, location, insurers);
    const source = (code, insurer) =>
      db.insuranceProduct.findFirstOrThrow({
        where: {
          code,
          insurer: { identifier: `marketplace-${key}-${insurer}` },
        },
        include: { plans: true },
      });
    const products = {
      car: await carSample(db, await source("CAR", "brindle"), org),
      bike: await source("BIKE", "lantern"),
      commercial: await source("FLEET", "brindle"),
    };
    const forms = [];
    for (const [category, product] of Object.entries(products)) {
      const [plan] = product.plans;
      await db.productVersion.createMany({
        data: {
          productId: product.id,
          version: product.version,
          snapshot: {
            ...product,
            effectiveDate: product.effectiveDate.toISOString().slice(0, 10),
            expiryDate: product.expiryDate?.toISOString().slice(0, 10) ?? null,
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
        (await publish(
          "PLATFORM",
          "product-requirements",
          product.id,
          baseline,
        ));
      const planRules =
        (await active(orgScope, "product-requirements", plan.id)) ??
        (await publish(orgScope, "product-requirements", plan.id, {
          ...baseline,
          planId: plan.id,
        }));
      forms.push({
        key: motorFormKey(category),
        label: categories[category],
        retired: false,
        product: {
          versionIds: [productRules.id, planRules.id],
          channel: "b2c",
        },
        steps,
      });
    }
    await publish(
      orgScope,
      "dynamic-forms",
      "workspace",
      {
        fields: [...workspace.payload.fields, ...fields],
        forms: [...workspace.payload.forms, ...forms],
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
    await prepareMotorCatalog(db, app.get(ConfigurationService), org, fixedKey);
    console.log("Guided Motor sample configurations are ready.");
  } finally {
    await app.close();
    await db.$disconnect();
  }
}

module.exports = { prepareMotorCatalog };
if (require.main === module)
  run().catch((error) => {
    console.error(error.response ?? error.message);
    process.exitCode = 1;
  });
