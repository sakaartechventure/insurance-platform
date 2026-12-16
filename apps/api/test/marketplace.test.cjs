const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@insurance/database");
const { createApi } = require("../dist/application");
const { ConfigurationService } = require("../dist/configuration-service");
const {
  cleanup,
  loadLocal,
  seedMarketplace,
  settingsFor,
} = require("./marketplace-fixture.cjs");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
integration("003-A public synthetic marketplace", () => {
  const key = randomUUID().slice(0, 8);
  const settings = settingsFor(key);
  const previous = {};
  let app, db, fixture;

  beforeAll(async () => {
    loadLocal();
    for (const [key, value] of Object.entries(settings)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    db = new PrismaClient();
    ({ app } = await createApi());
    await app.init();
    fixture = await seedMarketplace(db, app.get(ConfigurationService), key);
  }, 45_000);

  afterAll(async () => {
    for (const key of Object.keys(settings)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    try {
      if (fixture) await cleanup(db, fixture);
    } finally {
      await app?.close();
      await db?.$disconnect();
    }
  }, 30_000);

  async function read(path, status = 200, options = {}) {
    const response = await app.inject({
      method: "GET",
      remoteAddress: "127.90.2.12",
      url: "/v1/marketplace/" + path,
      ...options,
    });
    expect(response.statusCode).toBe(status);
    return response.json();
  }
  const productPath = (id) => `products/${id}`;
  const planPath = (product, plan) => `${productPath(product)}/plans/${plan}`;

  test("projects only the deployment catalog and published presentation", async () => {
    const catalog = await read(
      `catalog?organizationId=${fixture.hidden.otherOrg}&channel=employeeAssisted&at=2099-01-01`,
    );
    expect(catalog.brand).toEqual({ label: "Coverlane", accent: "teal" });
    expect(catalog.notice.text).toContain("fictional examples");
    expect(catalog.products.map(({ name }) => name)).toEqual([
      "Citystride Bike Cover",
      "Everyday Health Cover",
      "Fleetway Goods Vehicle Cover",
      "Open Road Car Cover",
    ]);
    expect(
      catalog.products.find(({ id }) => id === fixture.healthCover.id).plans[0]
        .id,
    ).toBe(fixture.healthPlan.id);
    expect(
      catalog.products.find(({ id }) => id === fixture.carCover.id).plans,
    ).toHaveLength(2);
    expect(JSON.stringify(catalog)).not.toMatch(
      /organizationId|newSalesEnabled|partnership|legalName|capabilities|registrationReference|retentionPolicy|Internal fixture/,
    );
  });

  test("denies direct lookup of drafts, retired products, expired and future products, blocked channels, and another organization's products", async () => {
    for (const kind of [
      "DRAFT",
      "DISCONTINUED",
      "FUTURE",
      "EXPIRED",
      "CHANNEL",
      "OTHER",
    ])
      await read(productPath(fixture.hidden[kind]), 404);
    for (const plan of [
      fixture.hidden.inactivePlan,
      fixture.hidden.variantOfInactive,
      fixture.healthPlan.id,
    ])
      await read(planPath(fixture.carCover.id, plan), 404);
    await read("products/not-an-id", 404);
  });

  test("checks both partnership channel and effective dates", async () => {
    const where = { id: fixture.lantern.partnership.id };
    try {
      for (const patch of [
        { channels: { b2c: false }, expiryDate: null },
        { channels: { b2c: true }, expiryDate: new Date("2020-01-03") },
      ]) {
        await db.insurerPartnership.update({ where, data: patch });
        await read(productPath(fixture.healthCover.id), 404);
      }
    } finally {
      await db.insurerPartnership.update({
        where,
        data: {
          channels: fixture.lantern.partnership.channels,
          expiryDate: null,
        },
      });
    }
  });

  test("resolves the exact published plan form and public requirements with version references", async () => {
    const product = await read(productPath(fixture.carCover.id));
    const selection = await read(
      planPath(fixture.carCover.id, fixture.carPlan.id),
    );
    expect(product.preview.versions.requirements).toHaveLength(1);
    expect(selection.preview.versions).toEqual({
      form: fixture.form.id,
      requirements: expect.arrayContaining(
        product.preview.versions.requirements,
      ),
    });
    expect(selection.preview.versions.requirements).toHaveLength(2);
    expect(
      selection.preview.steps
        .flatMap(({ questions }) => questions)
        .map(({ label }) => label),
    ).toEqual([
      "Vehicle use",
      "Previous insurance",
      "Vehicle registration state",
    ]);
    expect(selection.preview.documents.map(({ label }) => label)).toEqual([
      "Vehicle registration certificate",
      "Previous insurance policy",
    ]);
    expect(JSON.stringify(selection)).not.toMatch(
      /Internal underwriting marker|synthetic_confirmation|makerId|approvedDigest/,
    );
    expect(
      (await read(planPath(fixture.healthCover.id, fixture.healthPlan.id)))
        .preview,
    ).toBeNull();
  });

  test("drops stopped form publications and exposes no intake mutation", async () => {
    await db.configurationVersion.update({
      where: { id: fixture.form.id },
      data: { stoppedAt: new Date(), stopAction: "disable" },
    });
    expect(
      (await read(planPath(fixture.carCover.id, fixture.carPlan.id))).preview,
    ).toBeNull();
    await read("drafts", 404, { method: "POST" });
  });
});
