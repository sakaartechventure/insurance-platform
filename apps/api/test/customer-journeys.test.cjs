const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@insurance/database");
const { createApi } = require("../dist/application");
const { ConfigurationService } = require("../dist/configuration-service");
const {
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");
const {
  healthQuotationRequest,
  fieldDecision,
  formFieldPolicy,
  motorQuotationRequest,
} = require("@insurance/contracts");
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
  publicationActors,
  retirePublicationActors,
  seedMarketplace,
  settingsFor,
} = require("./marketplace-fixture.cjs");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

integration("003-B through 003-D private customer journeys", () => {
  const key = randomUUID().slice(0, 8);
  const origin = "http://127.0.0.1:3101";
  const settings = {
    ...settingsFor(key),
    CUSTOMER_BROWSER_ORIGIN: origin,
    CUSTOMER_DRAFT_FORM_KEY: formKey,
  };
  const prior = Object.fromEntries(
    Object.keys(settings).map((name) => [name, process.env[name]]),
  );
  const password = randomUUID();
  const email = (role) => `customer-${key}-${role}@example.invalid`;
  const created = [];
  let app, db, fixture, owner, peer, outsider;

  beforeAll(async () => {
    loadLocal();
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
    owner = await provision(db, fixture.org, email("owner"), password);
    peer = await provision(db, fixture.org, email("peer"), password);
    outsider = await provision(
      db,
      { id: fixture.hidden.otherOrg },
      email("other"),
      password,
    );
    created.push(owner, peer, outsider);
  }, 60_000);

  afterAll(async () => {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try {
      if (fixture) {
        const customerId = { in: created.map(({ id }) => id) };
        const userId = { in: created.map(({ userId }) => userId) };
        await db.$transaction([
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

  function invoke(
    method,
    path,
    { cookie, payload, headers, ip = "127.91.2.21" } = {},
  ) {
    return app.inject({
      method,
      url: "/v1/customer/" + path,
      remoteAddress: ip,
      headers: {
        "x-customer-browser": "1",
        origin,
        ...(cookie && { cookie }),
        ...headers,
      },
      payload,
    });
  }
  async function call(method, path, settings, status = 200) {
    const response = await invoke(method, path, settings);
    expect({
      status: response.statusCode,
      error: response.statusCode >= 500 ? response.body : undefined,
    }).toEqual({ status, error: undefined });
    expect(response.headers["cache-control"]).toBe("no-store");
    return response.json();
  }
  async function login(role, cookie, ip) {
    const response = await invoke("POST", "login", {
      cookie,
      ip,
      payload: { email: email(role), password },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty("accessToken");
    expect(response.headers["set-cookie"]).toMatch(
      /HttpOnly; SameSite=Strict; Max-Age=/,
    );
    return response.headers["set-cookie"].split(";")[0];
  }
  const digest = (cookie) => sessionDigest(cookie.split("=")[1]);

  test("validates origin, isolates session audiences, rotates, enforces expiry, revokes on logout and rate limits", async () => {
    const credentials = { email: email("owner"), password };
    await call(
      "POST",
      "login",
      { payload: credentials, headers: { origin: "http://127.0.0.1:3003" } },
      403,
    );
    await call(
      "POST",
      "login",
      { payload: credentials, headers: { "x-customer-browser": "0" } },
      403,
    );
    const original = await login("owner");
    const rotated = await login("owner", original);
    expect(rotated).not.toBe(original);
    await call("GET", "account", { cookie: original }, 401);
    await call("GET", "account", { cookie: rotated });
    await call("GET", "account", { cookie: rotated + "; " + rotated }, 401);

    const token = rotated.split("=")[1];
    for (const request of [
      { url: "/v1/session", headers: { authorization: "Bearer " + token } },
      {
        url: "/v1/organizations",
        headers: {
          "x-admin-browser": "1",
          cookie: "insurance-admin-local=" + token,
        },
      },
      {
        url: "/v1/crm/organizations",
        headers: {
          "x-crm-browser": "1",
          cookie: "insurance-crm-local=" + token,
        },
      },
    ]) {
      const response = await app.inject(request);
      expect(response.statusCode).toBe(401);
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/session",
          payload: credentials,
        })
      ).statusCode,
    ).toBe(401);

    await db.session.update({
      where: { tokenDigest: digest(rotated) },
      data: { idleExpiresAt: new Date(0) },
    });
    await call("GET", "account", { cookie: rotated }, 401);
    const expired = await login("owner");
    await db.session.update({
      where: { tokenDigest: digest(expired) },
      data: { expiresAt: new Date(0) },
    });
    await call("GET", "account", { cookie: expired }, 401);
    const active = await login("owner");
    const logout = await invoke("POST", "logout", {
      cookie: active,
      payload: {},
    });
    expect(logout.statusCode).toBe(200);
    expect(logout.headers["set-cookie"]).toContain("Max-Age=0");
    await call("GET", "account", { cookie: active }, 401);
    expect(
      (await db.session.findUnique({ where: { tokenDigest: digest(active) } }))
        .revokedAt,
    ).not.toBeNull();

    const invalid = { email: email("rate"), password };
    for (let attempt = 0; attempt < 8; attempt++)
      await call("POST", "login", { payload: invalid, ip: "127.91.2.22" }, 401);
    await call("POST", "login", { payload: invalid, ip: "127.91.2.23" }, 429);
  }, 35_000);

  test("keeps drafts private, validates composed forms, persists consent and pins historical requirements without CRM effects", async () => {
    const cookie = await login("owner");
    const peerCookie = await login("peer");
    await call(
      "POST",
      "login",
      { payload: { email: email("other"), password } },
      401,
    );
    const payload = {
      productId: fixture.carCover.id,
      planId: fixture.carPlan.id,
    };
    const selection = await call("POST", "selection", { cookie, payload });
    const consent = {
      ...payload,
      draftId: randomUUID(),
      noticeVersion: selection.notice.version,
      synthetic: true,
    };
    const crmBefore = await db.crmWork.count({
      where: { organizationId: fixture.org.id },
    });
    const outboxBefore = await db.crmAutomationEvent.count({
      where: { organizationId: fixture.org.id },
    });
    await call(
      "POST",
      "drafts",
      { cookie, payload: { ...consent, noticeVersion: randomUUID() } },
      409,
    );
    const { id } = await call(
      "POST",
      "drafts",
      { cookie, payload: consent },
      201,
    );
    expect(
      await call("POST", "drafts", { cookie, payload: consent }, 201),
    ).toMatchObject({ id });
    const path = "drafts/" + id;
    expect(
      (await call("GET", "account", { cookie: peerCookie })).journeyCount,
    ).toBe(0);
    await call("GET", path, { cookie: peerCookie }, 404);
    await call(
      "PATCH",
      path,
      {
        cookie: peerCookie,
        payload: { revision: 1, values: {}, clear: [], step: 0 },
      },
      404,
    );
    await call(
      "POST",
      path + "/cancel",
      { cookie: peerCookie, payload: { revision: 1 } },
      404,
    );

    // Construct a correctly scoped customer session for a different organization.
    const outsiderToken =
      require("../dist/auth/credentials").createSessionToken();
    await db.session.create({
      data: {
        userId: outsider.userId,
        customerAccountId: outsider.id,
        browser: true,
        tokenDigest: sessionDigest(outsiderToken),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await call(
      "GET",
      path,
      { cookie: "insurance-customer-local=" + outsiderToken },
      401,
    );

    const first = await call("GET", path, { cookie });
    expect(first.questionnaire.form.steps).toHaveLength(2);
    expect(
      first.questionnaire.bundle.fields.map(({ key }) => key),
    ).not.toContain("internal_marker");
    const edit = (revision, values, step = 0, status = 200) =>
      call(
        "PATCH",
        path,
        { cookie, payload: { revision, values, clear: [], step } },
        status,
      );
    expect((await edit(1, {}, 1, 400)).issues.length).toBeGreaterThan(0);
    await edit(1, { internal_marker: true }, 0, 400);
    await edit(1, { sample_usage_pattern: "sample_weekend" }, 0, 400);
    await edit(1, { registered_state: "real-registration" }, 0, 400);
    const saved = await edit(
      1,
      {
        synthetic_confirmation: true,
        vehicle_use: true,
        previous_cover: false,
      },
      1,
    );
    await edit(1, { previous_cover: true }, 1, 409);
    await edit(
      saved.revision,
      { registered_state: "mp_north", sample_route: "mp_coast" },
      1,
      400,
    );
    const complete = await edit(
      saved.revision,
      {
        registered_state: "mp_north",
        sample_route: "mp_hills",
        sample_usage_pattern: "sample_weekend",
      },
      2,
    );
    expect(complete.complete).toBe(true);
    const before = await db.customerDraft.findUnique({ where: { id } });
    expect(before.formVersionId).toBeTruthy();
    expect(before.noticeVersionId).toBe(selection.notice.version);
    expect(before.productVersion).toBe(fixture.carCover.version);

    const preference = { noticeVersion: selection.notice.version };
    await call("PATCH", "preferences", {
      cookie,
      payload: { ...preference, enabled: true },
    });
    await call("PATCH", "preferences", {
      cookie,
      payload: { ...preference, enabled: false },
    });
    const account = await call("GET", "account", { cookie });
    expect(
      account.history.map(({ purpose, decision }) => [purpose, decision]),
    ).toEqual([
      ["optional-updates", "WITHDRAWN"],
      ["optional-updates", "GRANTED"],
      ["private-draft", "GRANTED"],
    ]);
    expect(account.journeyCount).toBe(1);
    expect(account).not.toHaveProperty("passwordHash");

    const workspace = await db.configurationVersion.findUniqueOrThrow({
      where: { id: before.formVersionId },
    });
    const actorIds = [];
    try {
      const { publish } = await publicationActors(
        db,
        app.get(ConfigurationService),
        fixture.org,
        randomUUID().slice(0, 8),
        actorIds,
      );
      const next = await publish(
        "ORGANIZATION",
        "dynamic-forms",
        "workspace",
        {
          ...workspace.payload,
          fields: workspace.payload.fields.map((field) =>
            field.key === "vehicle_use" ? { ...field, required: false } : field,
          ),
        },
        workspace.id,
      );
      expect(next.id).not.toBe(workspace.id);
      const pinned = await call("GET", path, { cookie });
      expect(pinned).toMatchObject({
        readOnly: true,
        answers: complete.answers,
      });
      expect(
        pinned.questionnaire.bundle.fields.find(
          ({ key }) => key === "vehicle_use",
        ).required,
      ).toBe(true);
      await edit(complete.revision, {}, 1, 409);
    } finally {
      fixture.userIds.push(...actorIds);
      await retirePublicationActors(db, actorIds);
    }
    await db.insuranceProduct.update({
      where: { id: payload.productId },
      data: { status: "DISCONTINUED" },
    });
    const retired = await call("GET", path, { cookie });
    expect(retired).toMatchObject({
      readOnly: true,
      step: 2,
      answers: complete.answers,
    });
    await edit(complete.revision, {}, 1, 409);
    await call("POST", "selection", { cookie, payload }, 404);
    expect(
      (await db.customerDraft.findUnique({ where: { id } })).formVersionId,
    ).toBe(before.formVersionId);
    await call("POST", path + "/cancel", {
      cookie,
      payload: { revision: complete.revision },
    });
    await call("GET", path, { cookie }, 404);
    expect((await call("GET", "account", { cookie })).journeyCount).toBe(0);
    expect(
      await db.crmWork.count({ where: { organizationId: fixture.org.id } }),
    ).toBe(crmBefore);
    expect(
      await db.crmAutomationEvent.count({
        where: { organizationId: fixture.org.id },
      }),
    ).toBe(outboxBefore);
    const replacementPassword = randomUUID();
    await provision(db, fixture.org, email("peer"), replacementPassword, true);
    await call("GET", "account", { cookie: peerCookie }, 401);
    await call(
      "POST",
      "login",
      { payload: { email: email("peer"), password } },
      401,
    );
    await call("POST", "login", {
      payload: { email: email("peer"), password: replacementPassword },
    });
    const audit = await db.auditEvent.findMany({ where: { targetId: id } });
    expect(audit.every(({ details }) => details === null)).toBe(true);
  }, 35_000);

  test("governs existing, new, manual and renewal Motor drafts and projects a validated quotation contract", async () => {
    await prepareMotorCatalog(
      db,
      app.get(ConfigurationService),
      fixture.org,
      key,
      fixture.userIds,
    );
    created.push(await provision(db, fixture.org, email("motor"), password));
    const cookie = await login("motor", undefined, "127.91.2.23");
    const another = await login("owner", undefined, "127.91.2.23");
    const crmWhere = { organizationId: fixture.org.id };
    const crmBefore = await db.crmWork.count({ where: crmWhere });
    const eventsBefore = await db.crmAutomationEvent.count({ where: crmWhere });
    const availability = await app.inject({
      method: "GET",
      url: "/v1/marketplace/motor",
    });
    expect(availability.json()).toEqual(["car", "bike", "commercial"]);

    async function start(category, entry, registration, invalid) {
      const { notice } = await call("POST", "motor/selection", {
        cookie,
        payload: { category },
      });
      const id = randomUUID();
      const payload = {
        draftId: id,
        category,
        entry,
        registration,
        noticeVersion: notice.version,
        synthetic: true,
      };
      await call(
        "POST",
        "motor/drafts",
        { cookie, payload },
        invalid ? 400 : 201,
      );
      if (invalid) return;
      await call("POST", "motor/drafts", { cookie, payload }, 201);
      const path = "drafts/" + id;
      const get = () => call("GET", path, { cookie });
      const edit = (revision, step, values, status = 200) =>
        call(
          "PATCH",
          path,
          { cookie, payload: { revision, step, values, clear: [] } },
          status,
        );
      const cancel = (revision) =>
        call("POST", path + "/cancel", { cookie, payload: { revision } });
      return { path, get, edit, cancel, id };
    }
    const car = {
      motor_make: "alder",
      motor_model: "brook",
      motor_variant: "brook_tour",
      motor_fuel: "tour_hybrid",
      motor_manufacture_year: 2021,
      motor_registration_year: 2022,
      motor_location: "cedar_state",
      motor_rto: "cedar_central",
    };
    await start("car", "registered", "KA01AB1234", true);
    await start("car", "new", "ZZ01AB1234", true);
    const existing = await start("car", "registered", "zz-01 ab1234");
    const first = await existing.get();
    expect(first).toMatchObject({
      answers: { motor_registration: "ZZ01AB1234" },
      motor: {
        readiness: { state: "incomplete" },
        registrationLookup: { state: "provider-unavailable" },
        quotationProvider: { state: "provider-unavailable" },
      },
    });
    await call("GET", existing.path, { cookie: another }, 404);
    await existing.edit(
      first.revision,
      1,
      { ...car, motor_variant: "dune_trail" },
      400,
    );
    await existing.edit(
      first.revision,
      1,
      { ...car, motor_fuel: "city_petrol" },
      400,
    );
    await existing.edit(
      first.revision,
      1,
      { ...car, motor_rto: "harbour_east" },
      400,
    );
    await existing.edit(
      first.revision,
      1,
      { ...car, motor_registration_year: 2019 },
      400,
    );
    await existing.edit(
      first.revision,
      0,
      { motor_registration: "ZZ123" },
      400,
    );
    await existing.edit(first.revision, 0, { motor_entry: "new" }, 400);
    const payload = {
      revision: first.revision,
      step: 1,
      values: car,
      clear: [],
    };
    const competing = await Promise.all(
      [0, 1].map(() => invoke("PATCH", existing.path, { cookie, payload })),
    );
    expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    let saved = await existing.get();
    await existing.edit(
      saved.revision,
      2,
      { motor_has_policy: true, motor_transfer: false },
      400,
    );
    await existing.edit(
      saved.revision,
      2,
      { motor_has_policy: false, motor_policy_expiry: "2025-01-01" },
      400,
    );
    saved = await existing.edit(saved.revision, 2, {
      motor_has_policy: true,
      motor_previous_cover: "comprehensive",
      motor_previous_insurer: "brindle_sample",
      motor_policy_expiry: "2025-01-01",
      motor_claims: false,
      motor_ncb: "ncb20",
      motor_transfer: false,
    });
    await existing.edit(
      saved.revision,
      3,
      { motor_cover: "third_party", motor_addons: ["engine"] },
      400,
    );
    await existing.edit(
      saved.revision,
      3,
      { motor_cover: "own_damage", motor_idv: "invented" },
      400,
    );
    const review = await existing.edit(saved.revision, 3, {
      motor_cover: "own_damage",
      motor_idv: "standard",
      motor_addons: ["roadside"],
      motor_deductible: "standard",
    });
    const quote = motorQuotationRequest.parse(review.motor.readiness.request);
    expect(review.motor.readiness.state).toBe("ready-for-quotation");
    expect(quote).toMatchObject({
      entry: "registered",
      vehicle: {
        category: "car",
        variant: "brook_tour",
        registration: "ZZ01AB1234",
        verification: "customer-declared",
      },
      previousInsurance: {
        hasPolicy: true,
        claims: false,
        ncb: "ncb20",
        breakIn: true,
        verification: "customer-declared",
      },
      coverage: { type: "own_damage", addOns: ["roadside"] },
      configuration: {
        formKey: "guided_motor_car",
        noticeVersion: expect.any(String),
      },
    });
    const pinned = await db.customerDraft.findUniqueOrThrow({
      where: { id: existing.id },
    });
    expect(quote.configuration.formVersion).toBe(pinned.formVersionId);
    expect(quote.configuration.masterVersions).toHaveLength(3);
    expect(quote.configuration.requirements).toHaveLength(2);

    const fresh = await start("car", "new");
    const freshDetails = { ...car };
    delete freshDetails.motor_registration_year;
    const newReady = await fresh.edit(1, 3, {
      ...freshDetails,
      motor_cover: "comprehensive",
      motor_idv: "higher",
      motor_deductible: "higher",
    });
    expect(newReady.motor.readiness).toMatchObject({
      state: "ready-for-quotation",
      request: { entry: "new" },
    });
    expect(
      newReady.motor.readiness.request.vehicle.registration,
    ).toBeUndefined();
    expect(newReady.motor.readiness.request.previousInsurance).toBeUndefined();
    await fresh.cancel(newReady.revision);
    const manual = await start("bike", "manual");
    await manual.edit(1, 1, freshDetails, 400);
    const bike = await manual.edit(1, 3, {
      ...freshDetails,
      motor_make: "lark",
      motor_model: "swiftlet",
      motor_variant: "swiftlet_125",
      motor_fuel: "swiftlet_petrol",
      motor_has_policy: false,
      motor_transfer: true,
      motor_cover: "third_party",
    });
    expect(bike.motor.readiness).toMatchObject({
      state: "ready-for-quotation",
      request: {
        entry: "manual",
        previousInsurance: { hasPolicy: false },
        configuration: { formKey: "guided_motor_bike" },
      },
    });
    await manual.cancel(bike.revision);
    await call("GET", manual.path, { cookie }, 404);
    const renewal = await start("commercial", "renewal");
    expect((await renewal.get()).answers.motor_entry).toBe("renewal");
    await renewal.cancel(1);

    const form = await db.configurationVersion.findUniqueOrThrow({
      where: { id: pinned.formVersionId },
    });
    const actors = [];
    try {
      const { publish } = await publicationActors(
        db,
        app.get(ConfigurationService),
        fixture.org,
        randomUUID().slice(0, 8),
        actors,
      );
      await publish(
        "ORGANIZATION",
        "dynamic-forms",
        "workspace",
        {
          ...form.payload,
          forms: form.payload.forms.map((item) =>
            item.key === "guided_motor_car"
              ? { ...item, label: "Car · updated publication" }
              : item,
          ),
        },
        form.id,
      );
      expect(await existing.get()).toMatchObject({
        readOnly: true,
        answers: review.answers,
        motor: { readiness: { state: "invalid" } },
      });
      await existing.edit(review.revision, 1, {}, 409);
    } finally {
      fixture.userIds.push(...actors);
      await retirePublicationActors(db, actors);
    }
    await existing.cancel(review.revision);
    expect(await db.crmWork.count({ where: crmWhere })).toBe(crmBefore);
    expect(await db.crmAutomationEvent.count({ where: crmWhere })).toBe(
      eventsBefore,
    );
  }, 65_000);
  test("validates private household Health drafts and pins a provider-independent quotation request", async () => {
    const config = app.get(ConfigurationService);
    await prepareHealthCatalog(db, config, fixture.org, key, fixture.userIds, [
      "individual",
      "family",
      "parents",
      "portability",
      "renewal",
      "top_up",
    ]);
    created.push(
      await provision(db, fixture.org, email("health-owner"), password),
    );
    created.push(
      await provision(db, fixture.org, email("health-peer"), password),
    );
    const cookie = await login("health-owner", undefined, "127.91.2.24");
    const peerCookie = await login("health-peer", undefined, "127.91.2.24");
    const availability = await app.inject({
      method: "GET",
      url: "/v1/marketplace/health",
    });
    expect(availability.json()).toEqual([
      "individual",
      "family",
      "parents",
      "renewal",
      "portability",
      "top_up",
    ]);
    await call(
      "POST",
      "health/selection",
      { cookie, payload: { entry: "super_top_up" } },
      404,
    );

    const where = { organizationId: fixture.org.id };
    const crmBefore = await db.crmWork.count({ where });
    const eventsBefore = await db.crmAutomationEvent.count({ where });
    let address = 30;
    async function start(entry) {
      const ip = "127.91.2." + address++;
      const { notice } = await call("POST", "health/selection", {
        cookie,
        ip,
        payload: { entry },
      });
      const id = randomUUID();
      const payload = {
        entry,
        noticeVersion: notice.version,
        synthetic: true,
        draftId: id,
      };
      await call("POST", "health/drafts", { cookie, ip, payload }, 201);
      await call("POST", "health/drafts", { cookie, ip, payload }, 201);
      const path = "drafts/" + id;
      return {
        id,
        path,
        get: () => call("GET", path, { cookie, ip }),
        edit: (revision, step, values, groups, status = 200) =>
          call(
            "PATCH",
            path,
            {
              cookie,
              ip,
              payload: { revision, step, values, groups, clear: [] },
            },
            status,
          ),
        cancel: (revision) =>
          call("POST", path + "/cancel", { cookie, ip, payload: { revision } }),
      };
    }
    const members = (...health_members) => ({ health_members });
    const row = (values) => ({ rowId: randomUUID(), values });
    const base = {
      health_state: "cedar",
      health_city: "cedar_central",
      health_pin: "cedar_sample_1",
      health_sum: "ten_lakh",
      health_tenure: "one_year",
      health_benefits: ["restoration"],
    };
    const adult = row({
      health_relationship: "parent",
      health_age: 64,
      health_scenario: "with_details",
      health_condition: "condition_a",
      health_smoking: false,
    });
    const child = row({
      health_relationship: "child",
      health_child_age: 0,
      health_scenario: "standard",
    });
    const olderChild = row({ ...child.values, health_child_age: 12 });
    const individual = await start("individual");
    const initial = await individual.get();
    expect(initial.health.readiness.state).toBe("incomplete");
    await individual.edit(1, 1, {}, members(adult, child), 400);
    await individual.edit(
      1,
      1,
      {},
      members({ ...adult, values: { ...adult.values, health_age: 17 } }),
      400,
    );
    await individual.edit(
      1,
      1,
      {},
      members({ ...child, values: { ...child.values, health_child_age: 18 } }),
      400,
    );
    await individual.edit(
      1,
      1,
      {},
      members({
        ...adult,
        values: { ...adult.values, health_scenario: "standard" },
      }),
      400,
    );
    await individual.edit(
      1,
      1,
      {},
      members({
        ...adult,
        values: { ...adult.values, motor_registration: "ZZ01AB1234" },
      }),
      400,
    );
    await individual.edit(
      1,
      5,
      { ...base, health_history: false, health_city: "harbour_east" },
      members(adult),
      400,
    );
    await individual.edit(
      1,
      5,
      { ...base, health_history: false, health_pin: "harbour_sample_1" },
      members(adult),
      400,
    );
    await individual.edit(
      1,
      5,
      { ...base, health_history: false, health_sum: "invented" },
      members(adult),
      400,
    );
    await individual.edit(
      1,
      5,
      { ...base, health_history: false, health_deductible: "five_lakh" },
      members(adult),
      400,
    );
    const competing = await Promise.all(
      [0, 1].map(() =>
        invoke("PATCH", individual.path, {
          cookie,
          payload: {
            revision: 1,
            step: 1,
            values: {},
            clear: [],
            groups: members(adult),
          },
        }),
      ),
    );
    expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    const resumed = await individual.get();
    expect(resumed.groupAnswers).toEqual(members(adult));
    const review = await individual.edit(resumed.revision, 5, {
      ...base,
      health_history: false,
    });
    expect(review.health).toMatchObject({
      readiness: { state: "ready-for-quotation" },
      quotationProvider: { state: "provider-unavailable" },
    });
    const quote = healthQuotationRequest.parse(review.health.readiness.request);
    expect(quote.members).toEqual([
      {
        memberId: adult.rowId,
        relationship: "parent",
        age: 64,
        medical: { preExisting: true, condition: "condition_a", smoker: false },
      },
    ]);
    expect(quote.configuration.masterVersions).toHaveLength(2);
    expect(quote.configuration.requirements).toHaveLength(2);
    expect(quote.configuration.formVersion).toBe(
      (
        await db.customerDraft.findUniqueOrThrow({
          where: { id: individual.id },
        })
      ).formVersionId,
    );
    expect(quote.configuration.productVersion).toBeGreaterThan(0);
    expect(quote).not.toHaveProperty("premium");
    expect(
      healthQuotationRequest.safeParse({ ...quote, premium: 500 }).success,
    ).toBe(false);
    const sensitive = review.questionnaire.bundle.fields.find(
      ({ key }) => key === "health_condition",
    );
    expect(
      fieldDecision(
        formFieldPolicy(sensitive),
        "read",
        new Set(["read.standard"]),
      ),
    ).toBe("deny");
    expect(
      fieldDecision(
        formFieldPolicy(sensitive),
        "export",
        new Set(["export.standard", "read.protected"]),
      ),
    ).toBe("deny");
    await call("GET", individual.path, { cookie: peerCookie }, 404);
    await call(
      "PATCH",
      individual.path,
      {
        cookie: peerCookie,
        payload: {
          revision: review.revision,
          values: {},
          clear: [],
          step: 0,
          groups: members(),
        },
      },
      404,
    );
    await call("GET", individual.path, {}, 401);
    const otherToken = createSessionToken();
    await db.session.create({
      data: {
        userId: outsider.userId,
        customerAccountId: outsider.id,
        browser: true,
        tokenDigest: sessionDigest(otherToken),
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    await call(
      "GET",
      individual.path,
      { cookie: "insurance-customer-local=" + otherToken },
      401,
    );
    expect(
      JSON.stringify(await call("GET", "account", { cookie })),
    ).not.toContain("condition_a");
    expect(
      JSON.stringify(
        await db.auditEvent.findMany({ where: { targetId: individual.id } }),
      ),
    ).not.toContain("condition_a");

    const family = await start("family");
    const self = row({ ...adult.values, health_relationship: "self" });
    await family.edit(
      1,
      1,
      {},
      members(self, { ...self, rowId: randomUUID() }),
      400,
    );
    await family.edit(
      1,
      1,
      {},
      members(adult, { ...child, rowId: adult.rowId }),
      400,
    );
    await family.edit(1, 1, {}, members(adult), 400);
    await family.edit(
      1,
      1,
      {},
      members(...Array.from({ length: 7 }, () => row(child.values))),
      400,
    );
    const current = await family.edit(
      1,
      5,
      {
        ...base,
        health_history: true,
        health_prior_intent: "portability",
        health_claims: true,
        health_prior_cover: "five_lakh",
        health_prior_insurer: "brindle_sample",
      },
      members(adult, child, olderChild),
    );
    const familyQuote = healthQuotationRequest.parse(
      current.health.readiness.request,
    );
    expect(familyQuote.members.map(({ memberId }) => memberId)).toEqual([
      adult.rowId,
      child.rowId,
      olderChild.rowId,
    ]);
    expect(familyQuote.existingInsurance).toMatchObject({
      hasPolicy: true,
      intent: "portability",
      claims: true,
    });
    expect(familyQuote.coverage.type).toBe("family");
    const cleared = await family.edit(current.revision, 3, {
      health_state: "harbour",
      health_history: false,
    });
    expect(cleared.answers).not.toHaveProperty("health_city");
    expect(cleared.answers).not.toHaveProperty("health_pin");
    expect(cleared.answers).not.toHaveProperty("health_prior_insurer");
    await family.cancel(cleared.revision);
    await call("GET", family.path, { cookie }, 404);
    const portability = await start("portability");
    const port = await portability.get();
    expect(port.answers).toMatchObject({
      health_history: true,
      health_prior_intent: "portability",
    });
    await portability.edit(
      port.revision,
      0,
      { health_prior_intent: "renewal" },
      undefined,
      400,
    );
    const topup = await start("top_up");
    await topup.edit(
      1,
      5,
      { ...base, health_history: false, health_coverage: "individual" },
      members(adult),
      400,
    );
    const topQuote = await topup.edit(
      1,
      5,
      {
        ...base,
        health_history: false,
        health_coverage: "individual",
        health_deductible: "five_lakh",
      },
      members(adult),
    );
    expect(topQuote.health.readiness.request.coverage.deductible).toBe(
      "five_lakh",
    );

    const pinned = await db.configurationVersion.findUniqueOrThrow({
      where: { id: quote.configuration.formVersion },
    });
    const actors = [];
    try {
      const { publish } = await publicationActors(
        db,
        config,
        fixture.org,
        randomUUID().slice(0, 8),
        actors,
      );
      await publish(
        "ORGANIZATION",
        "dynamic-forms",
        "workspace",
        {
          ...pinned.payload,
          fields: pinned.payload.fields.map((field) =>
            field.key === "health_age" ? { ...field, max: 98 } : field,
          ),
        },
        pinned.id,
      );
      expect(await individual.get()).toMatchObject({
        readOnly: true,
        groupAnswers: members(adult),
        health: { readiness: { state: "invalid" } },
      });
      await individual.edit(review.revision, 0, {}, undefined, 409);
    } finally {
      fixture.userIds.push(...actors);
      await retirePublicationActors(db, actors);
    }
    await individual.cancel(review.revision);
    expect(await db.crmWork.count({ where })).toBe(crmBefore);
    expect(await db.crmAutomationEvent.count({ where })).toBe(eventsBefore);
  }, 75_000);
});
