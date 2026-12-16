const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { PrismaClient } = require("@insurance/database");
const { createApi } = require("../dist/application");
const { ConfigurationService } = require("../dist/configuration-service");
const { LocalSimulatorProvider } = require("../dist/simulator-provider");
const { prepareHealthCatalog } = require("./health-fixture.cjs");
const { prepareMotorCatalog } = require("./motor-fixture.cjs");
const {
  prepareDraftCatalog,
  provision,
  formKey,
} = require("./customer-fixture.cjs");
const {
  cleanup,
  loadLocal,
  seedMarketplace,
  settingsFor,
} = require("./marketplace-fixture.cjs");
const { publishSimulatorDataset } = require("./simulator-publication.cjs");

const simulator = "http://127.0.0.1:4010";
describe("003-E local simulator and private quotation runtime", () => {
  const key = randomUUID().slice(0, 8);
  const origin = "http://127.0.0.1:3104";
  const password = randomUUID();
  const settings = {
    ...settingsFor(key),
    CUSTOMER_BROWSER_ORIGIN: origin,
    CUSTOMER_DRAFT_FORM_KEY: formKey,
    INSURANCE_SIMULATOR_ORIGIN: simulator,
    INSURANCE_SIMULATOR_DATA: process.env.SIMULATOR_TEST_DATA,
  };
  const prior = Object.fromEntries(
    Object.keys(settings).map((name) => [name, process.env[name]]),
  );
  let app,
    db,
    fixture,
    publication,
    bundle,
    ownerCookie,
    peerCookie,
    outsideCookie;
  const customers = [];
  const email = (role) => `quote-${key}-${role}@example.invalid`;

  async function failure(endpoint, mode, times) {
    const response = await fetch(simulator + "/_admin/failures", {
      method: "POST",
      headers: {
        "x-simulator-admin-key": process.env.SIMULATOR_TEST_ADMIN_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ endpoint, mode, times }),
    });
    expect(response.status).toBeLessThan(300);
  }

  function invoke(method, path, cookie, payload) {
    return app.inject({
      method,
      url: "/v1/customer/" + path,
      payload,
      remoteAddress: "127.91.3.42",
      headers: { "x-customer-browser": "1", origin, ...(cookie && { cookie }) },
    });
  }

  async function call(method, path, cookie, payload, expected = 200) {
    const response = await invoke(method, path, cookie, payload);
    expect({
      status: response.statusCode,
      response: response.statusCode !== expected ? response.body : undefined,
    }).toEqual({ status: expected, response: undefined });
    expect(response.headers["cache-control"]).toBe("no-store");
    return response.json();
  }

  async function login(role) {
    const result = await invoke("POST", "login", undefined, {
      email: email(role),
      password,
    });
    expect(result.statusCode).toBe(200);
    return result.headers["set-cookie"].split(";")[0];
  }

  beforeAll(async () => {
    loadLocal();
    if (
      new URL(process.env.DATABASE_URL).pathname !== "/insurance_test" ||
      !settings.INSURANCE_SIMULATOR_DATA ||
      !process.env.SIMULATOR_TEST_ADMIN_KEY
    )
      throw new Error(
        "Use insurance_test, the reviewed data directory and the local simulator test credential.",
      );
    const response = await fetch(simulator + "/health");
    expect(response.headers.get("x-simulator-mode")).toBe("SIMULATED");
    expect(response.ok).toBe(true);
    const { digest } = JSON.parse(
      readFileSync(
        resolve(settings.INSURANCE_SIMULATOR_DATA, "staged-manifest.json"),
      ),
    );
    bundle = JSON.parse(
      readFileSync(
        resolve(settings.INSURANCE_SIMULATOR_DATA, digest + ".json"),
      ),
    );
    Object.assign(process.env, settings);
    db = new PrismaClient();
    ({ app } = await createApi());
    await app.init();
    const config = app.get(ConfigurationService);
    fixture = await seedMarketplace(db, config, key);
    await prepareDraftCatalog(
      db,
      config,
      fixture.org,
      fixture.carCover.id,
      fixture.carPlan.id,
      fixture.userIds,
    );
    await prepareMotorCatalog(db, config, fixture.org, key, fixture.userIds);
    await prepareHealthCatalog(db, config, fixture.org, key, fixture.userIds);
    publication = await publishSimulatorDataset(
      db,
      config,
      fixture.org,
      settings.INSURANCE_SIMULATOR_DATA,
      digest,
      fixture.userIds,
    );
    expect(
      await publishSimulatorDataset(
        db,
        config,
        fixture.org,
        settings.INSURANCE_SIMULATOR_DATA,
        digest,
        fixture.userIds,
      ),
    ).toBe(publication);
    for (const role of ["owner", "peer", "outside"]) {
      customers.push(
        await provision(
          db,
          role === "outside" ? { id: fixture.hidden.otherOrg } : fixture.org,
          email(role),
          password,
        ),
      );
    }
    ownerCookie = await login("owner");
    peerCookie = await login("peer");
    await db.session.create({
      data: {
        userId: customers[2].userId,
        customerAccountId: customers[2].id,
        tokenDigest: require("../dist/auth/credentials").sessionDigest(
          "x".repeat(43),
        ),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    outsideCookie = "insurance-customer-local=" + "x".repeat(43);
  }, 90_000);

  afterAll(async () => {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try {
      if (fixture) {
        const customerId = { in: customers.map(({ id }) => id) };
        const userId = { in: customers.map(({ userId }) => userId) };
        await db.$transaction([
          db.customerQuotation.deleteMany({ where: { customerId } }),
          db.customerConsent.deleteMany({ where: { customerId } }),
          db.customerDraft.deleteMany({ where: { customerId } }),
          db.session.deleteMany({ where: { userId } }),
          db.customerAccount.deleteMany({ where: { id: customerId } }),
          db.auditEvent.deleteMany({ where: { actorId: userId } }),
          db.user.deleteMany({ where: { id: userId } }),
          db.productVersion.deleteMany({
            where: {
              product: {
                insurerId: {
                  in: [fixture.brindle.company.id, fixture.lantern.company.id],
                },
              },
            },
          }),
        ]);
        await cleanup(db, fixture);
      }
    } finally {
      await app?.close();
      await db?.$disconnect();
    }
  }, 30_000);

  async function start(line, options) {
    const { notice } = await call(
      "POST",
      line + "/selection",
      ownerCookie,
      line === "motor"
        ? { category: options.category }
        : { entry: options.entry },
    );
    const draftId = randomUUID();
    await call(
      "POST",
      line + "/drafts",
      ownerCookie,
      { ...options, draftId, synthetic: true, noticeVersion: notice.version },
      201,
    );
    return "drafts/" + draftId;
  }

  async function edit(path, record, step, values, groups) {
    return call("PATCH", path, ownerCookie, {
      revision: record.revision,
      step,
      clear: [],
      values,
      groups,
    });
  }

  function ratingRequest(record) {
    return {
      revision: record.revision,
      requestId: randomUUID(),
      synthetic: true,
    };
  }

  function checkQuotes(result, expected) {
    expect(result.status).toBe("quoted");
    expect(result.outcomes).toHaveLength(expected);
    expect(new Set(result.outcomes.map(({ insurer }) => insurer)).size).toBe(
      expected,
    );
    for (const quote of result.outcomes) {
      expect(quote.id).toMatch(/^qte_/);
      expect(quote.totalMinor).toBe(quote.netMinor + quote.taxMinor);
      expect(quote.pricingVersion).toBe(bundle.manifest.pricingVersion);
    }
  }

  test("looks up verified aliases, falls back to manual entry, retries and preserves private Motor results", async () => {
    const where = { organizationId: fixture.org.id };
    const crmBefore = await db.crmWork.count({ where });
    await call("GET", "simulator/health", undefined, undefined, 401);
    expect(await call("GET", "simulator/health", ownerCookie)).toEqual({
      status: "available",
    });
    const path = await start("motor", {
      category: "car",
      entry: "registered",
      registration: "ZZ01AB1234",
    });
    const first = await call("GET", path, ownerCookie);
    await call(
      "POST",
      path + "/registration",
      ownerCookie,
      { registration: "DL1GF2026", synthetic: true },
      400,
    );
    await call(
      "POST",
      path + "/registration",
      peerCookie,
      { registration: "ZZ01AB1234", synthetic: true },
      404,
    );
    expect(
      await call("POST", path + "/registration", ownerCookie, {
        registration: "ZZ01XX9999",
        synthetic: true,
      }),
    ).toEqual({ status: "not-found" });
    const rc = await call("POST", path + "/registration", ownerCookie, {
      registration: "ZZ01AB1234",
      synthetic: true,
    });
    expect(rc.status).toBe("found");
    expect(Object.keys(rc.answers)).toHaveLength(9);
    const next = await edit(path, first, 1, rc.answers);
    const cover = await edit(path, next, 2, {
      motor_has_policy: false,
      motor_transfer: false,
    });
    const reviewed = await edit(path, cover, 3, {
      motor_cover: "comprehensive",
      motor_idv: "standard",
      motor_deductible: "standard",
      motor_addons: ["roadside"],
    });
    expect(reviewed.complete).toBe(true);
    await failure("quotes.motor", "timeout", 1);
    const request = ratingRequest(reviewed);
    const result = await call("POST", path + "/quotes", ownerCookie, request);
    checkQuotes(result, 3);
    expect(await call("POST", path + "/quotes", ownerCookie, request)).toEqual(
      result,
    );
    expect(
      await call(
        "POST",
        path + "/quotes",
        ownerCookie,
        ratingRequest(reviewed),
      ),
    ).toEqual(result);
    await call(
      "GET",
      path + "/quotes/" + result.id,
      peerCookie,
      undefined,
      404,
    );
    await call(
      "GET",
      path + "/quotes/" + result.id,
      outsideCookie,
      undefined,
      401,
    );
    const persisted = await db.customerQuotation.findUniqueOrThrow({
      where: { id: result.id },
    });
    expect(persisted.configuration).toMatchObject({
      mappingVersion: publication,
      formVersion: reviewed.motor.readiness.request.configuration.formVersion,
      rateVersion: bundle.manifest.pricingVersion,
      insurerProduct: "MOTOR_COMP",
    });
    const expired = result.outcomes.map((offer) => ({
      ...offer,
      expiresAt: "2020-01-01T00:00:00.000Z",
    }));
    await db.customerQuotation.update({
      where: { id: result.id },
      data: { outcomes: expired },
    });
    expect(
      (await call("GET", path + "/quotes/" + result.id, ownerCookie)).status,
    ).toBe("expired");
    const renewed = await call(
      "POST",
      path + "/quotes",
      ownerCookie,
      ratingRequest(reviewed),
    );
    checkQuotes(renewed, 3);
    expect(renewed.id).not.toBe(result.id);
    const change = await edit(path, reviewed, 3, {
      motor_cover: "third_party",
    });
    expect(
      (await call("GET", path + "/quotes/" + renewed.id, ownerCookie)).status,
    ).toBe("superseded");
    await call(
      "POST",
      path + "/quotes",
      ownerCookie,
      ratingRequest(reviewed),
      409,
    );
    const changed = await call(
      "POST",
      path + "/quotes",
      ownerCookie,
      ratingRequest(change),
    );
    checkQuotes(changed, 2);
    expect(
      changed.outcomes.every(
        ({ insuredAmountMinor }) => insuredAmountMinor === 0,
      ),
    ).toBe(true);
    expect(await db.crmWork.count({ where })).toBe(crmBefore);

    const manualPath = await start("motor", {
      category: "bike",
      entry: "manual",
    });
    const manual = await call("GET", manualPath, ownerCookie);
    const variant = bundle.runtime.variants.find(
      ({ category }) => category === "bike",
    );
    const rto = bundle.runtime.rtos[0];
    const manualDetails = await edit(manualPath, manual, 1, {
      motor_make: variant.make,
      motor_model: variant.model,
      motor_variant: variant.variant,
      motor_fuel: variant.fuel,
      motor_manufacture_year: 2022,
      motor_location: rto.place,
      motor_rto: rto.key,
    });
    const manualCover = await edit(manualPath, manualDetails, 2, {
      motor_has_policy: false,
      motor_transfer: false,
    });
    const manualReview = await edit(manualPath, manualCover, 3, {
      motor_cover: "third_party",
    });
    checkQuotes(
      await call(
        "POST",
        manualPath + "/quotes",
        ownerCookie,
        ratingRequest(manualReview),
      ),
      2,
    );
  }, 45_000);

  async function readyHealth(entry) {
    const path = await start("health", { entry });
    const draft = await call("GET", path, ownerCookie);
    const adult = {
      rowId: randomUUID(),
      values: {
        health_relationship: "self",
        health_age: 34,
        health_scenario: "with_details",
        health_condition: "condition_a",
        health_smoking: false,
      },
    };
    const child = {
      rowId: randomUUID(),
      values: {
        health_relationship: "child",
        health_child_age: 8,
        health_scenario: "standard",
      },
    };
    const rows = {
      health_members:
        entry === "family"
          ? [adult, child, { ...child, rowId: randomUUID() }]
          : [adult],
    };
    const place = bundle.runtime.healthLocations[0];
    const review = await edit(
      path,
      draft,
      5,
      {
        health_state: place.state,
        health_city: place.city,
        health_pin: place.pin,
        health_sum: "five_lakh",
        health_tenure: "one_year",
        health_history: false,
      },
      rows,
    );
    expect(review.health.readiness.state).toBe("ready-for-quotation");
    return { path, review };
  }

  test("prices individual and repeat-child family Health with partial failure isolation", async () => {
    const individual = await readyHealth("individual");
    const individualResult = await call(
      "POST",
      individual.path + "/quotes",
      ownerCookie,
      ratingRequest(individual.review),
    );
    checkQuotes(individualResult, 3);
    const quote = individualResult.outcomes[0];
    const providerQuote = await (
      await fetch(simulator + "/v1/quotes/" + quote.id)
    ).json();
    expect(providerQuote.input.members).toEqual([
      { relationship: "self", age: 32, preExisting: true, smoker: false },
    ]);
    expect(providerQuote.customerId).toBeNull();
    const family = await readyHealth("family");
    await failure("quotes.health", "rate_limit", 1);
    const request = ratingRequest(family.review);
    const partial = await call(
      "POST",
      family.path + "/quotes",
      ownerCookie,
      request,
    );
    expect(partial.status).toBe("partial");
    expect(partial.outcomes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: "failed", error: "rate-limited" }),
        expect.objectContaining({
          status: "quoted",
          insuredAmountMinor: 50_000_000,
        }),
      ]),
    );
    const successful = partial.outcomes.find(
      ({ status }) => status === "quoted",
    );
    const familyProvider = await (
      await fetch(simulator + "/v1/quotes/" + successful.id)
    ).json();
    expect(
      familyProvider.input.members.map(({ relationship, age }) => [
        relationship,
        age,
      ]),
    ).toEqual([
      ["self", 32],
      ["child", 10],
      ["child", 10],
    ]);
    const another = await readyHealth("family");
    checkQuotes(
      await call(
        "POST",
        another.path + "/quotes",
        ownerCookie,
        ratingRequest(another.review),
      ),
      2,
    );
  }, 35_000);

  test("aborts a stalled response and retries once with the same idempotency key", async () => {
    const provider = new LocalSimulatorProvider({
      NODE_ENV: "test",
      PROVIDER_ENVIRONMENT: "MOCK",
      DATABASE_URL: process.env.DATABASE_URL,
      INSURANCE_SIMULATOR_ORIGIN: simulator,
      INSURANCE_SIMULATOR_DATA: settings.INSURANCE_SIMULATOR_DATA,
    });
    const liveFetch = global.fetch;
    const keys = [];
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation((url, options) => {
        keys.push(options.headers["idempotency-key"]);
        if (keys.length > 1) return liveFetch(url, options);
        return new Promise((_, reject) =>
          options.signal.addEventListener(
            "abort",
            () => reject(options.signal.reason),
            { once: true },
          ),
        );
      });
    try {
      const quote = await provider.quote(
        {
          line: "motor",
          body: {
            variantId: bundle.runtime.variants[0].id,
            manufacturingYear: 2023,
            zoneTier: 1,
            addOns: [],
            deductible: 0,
            ncbPercent: 0,
          },
        },
        {
          productCode: bundle.policy.motor.products.comprehensive,
          insurerId: bundle.runtime.products.find(
            ({ code }) => code === bundle.policy.motor.products.comprehensive,
          ).insurerIds[0],
        },
        randomUUID(),
        {
          dataVersion: bundle.manifest.dataVersion,
          pricingVersion: bundle.manifest.pricingVersion,
        },
      );
      expect(quote.id).toMatch(/^qte_/);
      expect(quote.premium.currency).toBe("INR");
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
    } finally {
      fetchSpy.mockRestore();
    }
  }, 10_000);
});
