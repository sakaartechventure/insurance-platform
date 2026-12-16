const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { PrismaClient } = require("@insurance/database");
const { readEnvironment } = require("@insurance/config");
const {
  configurationPermissions,
  mandatoryField,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const { localFoundation } = require("../dist/document-storage");
const { ConfigurationService } = require("../dist/configuration-service");

const fixedKey = "003a003a";
const channels = { b2c: true, posp: false, employeeAssisted: false };
const employeeChannel = { b2c: false, posp: false, employeeAssisted: true };
const past = new Date("2020-01-01");
const expired = new Date("2020-01-02");
const future = new Date("2099-01-01");

const settingsFor = (key) => ({
  MARKETPLACE_ORGANIZATION_CODE: "h3-" + key,
  MARKETPLACE_INSURER_IDENTIFIERS: ["brindle", "lantern"]
    .map((name) => `marketplace-${key}-${name}`)
    .join(","),
});
function loadLocal() {
  const local = parseEnv(
    readFileSync(resolve(__dirname, "../../../.env"), "utf8"),
  );
  for (const [key, value] of Object.entries(local)) process.env[key] ??= value;
  if (!localFoundation(readEnvironment()))
    throw new Error(
      "The marketplace fixture requires a local synthetic MOCK database",
    );
}

function field(key, label, help, extra) {
  return {
    ...mandatoryField,
    key,
    label,
    help,
    description: "",
    classification: "PUBLIC",
    ...extra,
  };
}

async function publicationActors(db, config, org, key, userIds) {
  const makeActor = async (code) => {
    const user = await db.user.create({
      data: { email: `mp-${key}-${code}@example.invalid` },
    });
    userIds.push(user.id);
    for (const permissionCode of Object.values(configurationPermissions))
      await db.permission.upsert({
        where: { code: permissionCode },
        update: {},
        create: {
          code: permissionCode,
          requiresMfa: permissionCode === configurationPermissions.govern,
        },
      });
    const role = await db.role.create({
      data: {
        organizationId: org.id,
        code: code + "-" + key,
        name: "Synthetic publication " + code,
        permissions: {
          create: Object.values(configurationPermissions).map(
            (permissionCode) => ({ permissionCode }),
          ),
        },
      },
    });
    await db.roleGrant.create({
      data: { userId: user.id, organizationId: org.id, roleId: role.id },
    });
    const factor = await db.authenticator.create({
      data: {
        userId: user.id,
        encryptedSecret: "synthetic-marketplace-test-assurance",
        lastCounter: 0,
      },
    });
    const expiresAt = new Date(Date.now() + 3_600_000);
    const session = await db.session.create({
      data: {
        userId: user.id,
        tokenDigest: randomUUID(),
        expiresAt,
        mfaFactorId: factor.id,
        mfaVerifiedAt: new Date(),
      },
    });
    await db.masterStewardGrant.create({
      data: { userId: user.id, expiresAt },
    });
    return {
      userId: user.id,
      sessionId: session.id,
      tokenDigest: session.tokenDigest,
    };
  };
  const maker = await makeActor("maker");
  const reviewer = await makeActor("reviewer");
  const draft = (scope, family, subject, payload, replacesVersionId = null) =>
    config.save(
      maker,
      org.id,
      { scope, family, subject },
      {
        payload,
        reason: "Synthetic marketplace example",
        effectiveFrom: null,
        expiresAt: null,
        replacesVersionId,
      },
    );
  async function publish(
    scope,
    family,
    subject,
    payload,
    replacesVersionId = null,
  ) {
    const key = { scope, family, subject };
    const action = (actor, record, action) =>
      config.transition(actor, org.id, key, record.id, action, {
        digest: record.digest,
        expectedRevision: record.revision,
        reason: "SYNTHETIC_VERIFICATION",
      });
    const created = await draft(
      scope,
      family,
      subject,
      payload,
      replacesVersionId,
    );
    const submitted = await action(maker, created, "submit");
    const approved = await action(reviewer, submitted, "approve");
    return action(reviewer, approved, "publish");
  }
  return { draft, publish };
}

async function retirePublicationActors(db, userIds) {
  await db.masterStewardGrant.deleteMany({
    where: { userId: { in: userIds } },
  });
  await db.session.deleteMany({ where: { userId: { in: userIds } } });
  await db.authenticator.deleteMany({ where: { userId: { in: userIds } } });
}

async function seedMarketplace(db, config, key) {
  const settings = settingsFor(key);
  const fixed = key === fixedKey;
  const org = await db.organization.create({
    data: {
      code: settings.MARKETPLACE_ORGANIZATION_CODE,
      name: "Coverlane preview",
    },
  });
  const userIds = [];
  const cat = async (code, name, parentId) =>
    db.insuranceCategory.create({
      data: {
        code: fixed ? "mp-" + code : `mp-${key}-${code}`,
        name,
        parentId,
      },
    });
  const motor = await cat("motor", "Motor insurance");
  const car = await cat("car", "Car insurance", motor.id);
  const bike = await cat("bike", "Bike insurance", motor.id);
  const commercial = await cat(
    "commercial",
    "Commercial vehicle insurance",
    motor.id,
  );
  const health = await cat("health", "Health insurance");
  const categoryIds = [motor, car, bike, commercial, health].map(
    ({ id }) => id,
  );
  async function insurer(slug, name, orgId = org.id, overrides = {}) {
    const identifier = `marketplace-${key}-${slug}`;
    const company = await db.insuranceCompany.create({
      data: {
        identifier,
        shortCode: `M${key}${slug}`,
        name,
        legalName: name + " (fictional)",
        classification: "GENERAL",
        status: "ACTIVE",
      },
    });
    const partnership = await db.insurerPartnership.create({
      data: {
        organizationId: orgId,
        insurerId: company.id,
        status: "ACTIVE",
        effectiveDate: past,
        channels,
        contacts: {},
        capabilities: {},
        newSalesEnabled: false,
        ...overrides,
      },
    });
    return { company, partnership };
  }
  const brindle = await insurer("brindle", "Brindle Grove Assurance");
  const lantern = await insurer("lantern", "Lantern Vale Insurance");
  async function product(
    provider,
    category,
    code,
    name,
    description,
    overrides = {},
    available = channels,
  ) {
    const product = await db.insuranceProduct.create({
      data: {
        insurerId: provider.company.id,
        categoryId: category.id,
        code,
        name,
        description,
        effectiveDate: past,
        status: "PUBLISHED",
        ...overrides,
      },
    });
    await db.productAvailability.create({
      data: {
        productId: product.id,
        insurerId: provider.company.id,
        partnershipId: provider.partnership.id,
        channels: available,
        newSalesEnabled: false,
      },
    });
    return product;
  }
  async function plan(product, code, name, description, overrides = {}) {
    return db.insurancePlan.create({
      data: { productId: product.id, code, name, description, ...overrides },
    });
  }
  const carCover = await product(
    brindle,
    car,
    "CAR",
    "Open Road Car Cover",
    "Sample cover for private cars. Explore third-party liability and a package with own-damage benefits.",
  );
  const carPlan = await plan(
    carCover,
    "COMP",
    "Comprehensive Cover",
    "Illustrates third-party liability and specified damage to your car from accidents, theft or fire. Routine wear is excluded in this sample.",
  );
  await plan(
    carCover,
    "THIRD",
    "Third-Party Cover",
    "Illustrates liability for injury or property damage to others. Own-vehicle damage is outside this sample cover.",
  );
  const bikeCover = await product(
    lantern,
    bike,
    "BIKE",
    "Citystride Bike Cover",
    "Sample cover for everyday two-wheelers, including a third-party liability option.",
  );
  await plan(
    bikeCover,
    "THIRD",
    "Two-Wheeler Liability Cover",
    "Illustrates liability to others for privately used scooters and motorcycles.",
  );
  const fleetCover = await product(
    brindle,
    commercial,
    "FLEET",
    "Fleetway Goods Vehicle Cover",
    "A sample for small goods vehicles used for local deliveries.",
  );
  await plan(
    fleetCover,
    "FLEET",
    "Goods Vehicle Liability",
    "Illustrates third-party liability for a selected class of goods vehicle. Cargo is outside this sample cover.",
  );
  const healthCover = await product(
    lantern,
    health,
    "HEALTH",
    "Everyday Health Cover",
    "A sample health plan summary covering eligible inpatient hospital stays under example conditions.",
  );
  const healthPlan = await plan(
    healthCover,
    "HOSP",
    "Hospital Stay Cover",
    "Illustrates hospital room and inpatient treatment benefits. This sample provides no prices or claim commitments.",
  );

  const { draft, publish } = await publicationActors(
    db,
    config,
    org,
    key,
    userIds,
  );
  const hidden = {};
  try {
    const docs = await publish(
      "ORGANIZATION",
      "master-data",
      "document_types",
      {
        label: "Sample vehicle documents",
        description: "Fictional checklist for discovery.",
        items: [
          {
            id: "mp_vehicle_registration",
            code: "MP_VEHICLE_REGISTRATION",
            label: "Vehicle registration certificate",
          },
          {
            id: "mp_previous_policy",
            code: "MP_PREVIOUS_POLICY",
            label: "Previous insurance policy",
          },
        ].map((item, order) => ({
          ...item,
          order,
          description: "",
          parentId: null,
          retired: false,
          effectiveFrom: null,
          expiresAt: null,
          references: [],
        })),
      },
    );
    const now = new Date();
    const platformDocs = await db.configurationVersion.findMany({
      where: {
        state: "PUBLISHED",
        activatedFrom: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ stoppedAt: null }, { stoppedAt: { gt: now } }] },
        ],
        configuration: {
          scope: "PLATFORM",
          family: "master-data",
          subject: "document_types",
        },
      },
      select: { id: true },
    });
    const renewal = field(
      "previous_cover",
      "Previous insurance",
      "Whether the vehicle has a previous policy.",
      { required: true },
    );
    const variant = field(
      "registered_state",
      "Vehicle registration state",
      "The state or union territory shown on the registration certificate.",
      { type: "text", required: true, maxLength: 65 },
    );
    const rules = {
      productId: carCover.id,
      planId: null,
      channels: ["b2c"],
      allowOrganizationExtensions: true,
      fields: [renewal],
      questions: [{ field: renewal.key }],
      documents: [],
    };
    const baseline = await publish(
      "PLATFORM",
      "product-requirements",
      carCover.id,
      rules,
    );
    const planRules = await publish(
      "ORGANIZATION",
      "product-requirements",
      carPlan.id,
      {
        ...rules,
        planId: carPlan.id,
        fields: [variant],
        questions: [{ field: variant.key }],
        documentTypes: [...platformDocs.map(({ id }) => id), docs.id],
        documents: [
          { key: "registration", typeId: "mp_vehicle_registration" },
          { key: "previous_policy", typeId: "mp_previous_policy" },
        ],
      },
    );
    const usage = field(
      "vehicle_use",
      "Vehicle use",
      "Whether the car is used for personal travel.",
      { required: true },
    );
    const internal = field(
      "internal_marker",
      "Internal underwriting marker",
      "",
      { classification: "INTERNAL" },
    );
    function makeForm(key, label, versionIds) {
      return {
        key,
        label,
        retired: false,
        product: { versionIds, channel: "b2c" },
        steps: [
          {
            label: "About the vehicle",
            groups: [
              {
                label: "Vehicle details",
                fields: [mandatoryField, usage, internal].map(({ key }) => ({
                  field: key,
                })),
              },
            ],
          },
        ],
      };
    }
    const form = await publish("ORGANIZATION", "dynamic-forms", "workspace", {
      fields: [mandatoryField, usage, internal],
      forms: [
        makeForm("motor_product", "Motor preparation checklist", [baseline.id]),
        makeForm("motor_plan", "Comprehensive cover checklist", [
          baseline.id,
          planRules.id,
        ]),
      ],
    });
    await publish("ORGANIZATION", "organization-presentation", "workspace", {
      displayLabel: "Coverlane",
      accent: "teal",
    });
    await publish("ORGANIZATION", "privacy-policy", "synthetic-foundation", {
      notice:
        "Product discovery uses fictional examples. Please do not enter personal information or upload documents.",
      retentionPolicy: "synthetic-marketplace",
    });
    if (!fixed) {
      const other = await db.organization.create({
        data: { code: "other-" + key, name: "Other synthetic marketplace" },
      });
      hidden.otherOrg = other.id;
      const otherPartnership = await db.insurerPartnership.create({
        data: {
          organizationId: other.id,
          insurerId: brindle.company.id,
          effectiveDate: past,
          status: "ACTIVE",
          channels,
          contacts: {},
          capabilities: {},
        },
      });
      const delisted = [
        ["DRAFT", { status: "DRAFT" }],
        ["DISCONTINUED", { status: "DISCONTINUED" }],
        ["FUTURE", { effectiveDate: future }],
        ["EXPIRED", { expiryDate: expired }],
        ["CHANNEL", {}, employeeChannel],
        [
          "OTHER",
          {},
          channels,
          { company: brindle.company, partnership: otherPartnership },
        ],
      ];
      for (const [code, overrides, access, provider] of delisted) {
        const row = await product(
          provider ?? brindle,
          car,
          code,
          `Hidden ${code}`,
          "Internal fixture",
          overrides,
          access,
        );
        await plan(row, code, "Hidden plan", "Internal fixture");
        hidden[code] = row.id;
      }
      hidden.inactivePlan = (
        await plan(carCover, "INACTIVE", "Hidden retired plan", null, {
          active: false,
        })
      ).id;
      hidden.variantOfInactive = (
        await plan(
          carCover,
          "RETIRED-CHILD",
          "Hidden variant of retired plan",
          null,
          { parentId: hidden.inactivePlan },
        )
      ).id;
      await publish("PLATFORM", "product-requirements", healthCover.id, {
        ...rules,
        productId: healthCover.id,
        channels: ["b2c", "employeeAssisted"],
        fields: [],
        questions: [],
      });
      await draft("PLATFORM", "product-requirements", healthPlan.id, {
        ...rules,
        productId: healthCover.id,
        planId: healthPlan.id,
        channels: ["employeeAssisted"],
        fields: [],
        questions: [],
      });
    }
    return {
      org,
      userIds,
      categoryIds,
      hidden,
      carCover,
      carPlan,
      healthCover,
      healthPlan,
      form,
      brindle,
      lantern,
    };
  } finally {
    await retirePublicationActors(db, userIds);
  }
}

async function cleanup(db, fixture) {
  const orgs = [fixture.org.id, fixture.hidden.otherOrg].filter(Boolean);
  const insurers = [fixture.brindle.company.id, fixture.lantern.company.id];
  const where = { organizationId: { in: orgs } };
  const configurations = {
    OR: [where, { versions: { some: { makerId: { in: fixture.userIds } } } }],
  };
  await db.$transaction([
    db.auditEvent.deleteMany({ where }),
    db.configurationVersion.deleteMany({
      where: { configuration: configurations },
    }),
    db.businessConfiguration.deleteMany({ where: configurations }),
    db.productAvailability.deleteMany({
      where: { insurerId: { in: insurers } },
    }),
    db.insurancePlan.deleteMany({
      where: { product: { insurerId: { in: insurers } } },
    }),
    db.insuranceProduct.deleteMany({ where: { insurerId: { in: insurers } } }),
    db.insurerPartnership.deleteMany({ where }),
    db.insuranceCompany.deleteMany({ where: { id: { in: insurers } } }),
    db.insuranceCategory.deleteMany({
      where: { id: { in: fixture.categoryIds } },
    }),
    db.roleGrant.deleteMany({ where }),
    db.rolePermission.deleteMany({ where: { role: where } }),
    db.role.deleteMany({ where }),
    db.user.deleteMany({ where: { id: { in: fixture.userIds } } }),
    db.organization.deleteMany({ where: { id: { in: orgs } } }),
  ]);
}

async function run() {
  loadLocal();
  const db = new PrismaClient();
  const { app } = await createApi();
  try {
    const settings = settingsFor(fixedKey);
    const existing = await db.organization.findUnique({
      where: { code: settings.MARKETPLACE_ORGANIZATION_CODE },
    });
    if (existing) {
      const published = await db.configurationVersion.count({
        where: {
          state: "PUBLISHED",
          configuration: {
            organizationId: existing.id,
            family: "privacy-policy",
          },
        },
      });
      if (!published)
        throw new Error(
          "A marketplace sample organization already exists without a completed seed",
        );
    } else {
      await seedMarketplace(db, app.get(ConfigurationService), fixedKey);
    }
    console.log("Marketplace sample is ready.");
    console.log(settings);
  } finally {
    await app.close();
    await db.$disconnect();
  }
}

module.exports = {
  cleanup,
  field,
  fixedKey,
  loadLocal,
  publicationActors,
  retirePublicationActors,
  seedMarketplace,
  settingsFor,
};
if (require.main === module)
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
