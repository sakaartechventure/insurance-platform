const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { PrismaClient } = require("@insurance/database");
const {
  configurationPermissions: config,
  foundationPermissions: privacy,
  formBundle,
  masterDirectory,
  mandatoryField,
  valueError,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const {
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");

const field = (key, type, options = {}) => ({
  ...mandatoryField,
  key,
  type,
  label: key,
  required: false,
  ...options,
});
const condition = (source, value) => ({ source, operator: "equals", value });
const sample = (optionLabel = "Old cover label") => ({
  fields: [
    mandatoryField,
    field("has_policy", "boolean", { defaultValue: false, export: "standard" }),
    field("policy", "text", { minLength: 12 }),
    field("cover", "single", {
      options: [{ key: "standard", label: optionLabel }],
      required: true,
      export: "standard",
    }),
    field("protected", "boolean", {
      classification: "RESTRICTED",
      read: "protected",
      write: "protected",
      mask: true,
    }),
  ],
  forms: [
    {
      key: "motor",
      label: "Synthetic motor",
      retired: false,
      steps: [
        {
          label: "Details",
          groups: [
            {
              label: "Fields",
              fields: [
                { field: "has_policy" },
                {
                  field: "policy",
                  visibleWhen: condition("has_policy", true),
                  requiredWhen: condition("has_policy", true),
                },
                { field: "cover" },
                { field: "protected" },
                { field: mandatoryField.key },
              ],
            },
          ],
        },
      ],
    },
  ],
});
const baseline = (payload, replacesVersionId = null) => ({
  payload,
  replacesVersionId,
  effectiveFrom: null,
  expiresAt: null,
  reason: "Verify synthetic forms",
});
const issues = (input) =>
  formBundle.safeParse(input).error?.issues.map(({ message }) => message);
const post = (version) => ({
  reason: "SYNTHETIC_VERIFICATION",
  digest: version.digest,
  expectedRevision: version.revision,
});

test("rejects duplicate keys, unknown references, cycles, incompatible rules and changes to mandatory policy", () => {
  expect(formBundle.safeParse(sample()).success).toBe(true);
  const duplicate = sample();
  duplicate.fields.push(duplicate.fields[1]);
  expect(issues(duplicate)).toContain("Duplicate field key");
  const circular = sample();
  const placements = circular.forms[0].steps[0].groups[0].fields;
  placements[0].visibleWhen = condition("policy", "SYNTHETIC-101");
  expect(issues(circular)).toContain("Cyclic field dependency");
  placements[0].visibleWhen = condition("unknown", true);
  expect(issues(circular)).toContain(
    "Invalid condition on has_policy using unknown",
  );
  placements[1].visibleWhen = condition("has_policy", "true");
  expect(issues(circular)).toContain(
    "Invalid condition on policy using has_policy",
  );
  placements[0].visibleWhen = condition("protected", true);
  expect(issues(circular)).toContain(
    "Invalid condition on has_policy using protected",
  );
  const mandatory = sample();
  mandatory.fields[0] = { ...mandatoryField, required: false };
  expect(issues(mandatory)).toContain(
    "The platform-owned confirmation cannot be replaced, retired or weakened",
  );
  const removed = sample();
  removed.forms[0].steps[0].groups[0].fields.pop();
  expect(issues(removed)).toContain(
    "The platform-owned confirmation must be unconditional",
  );
});

test.each([
  ["text", "SYNTHETIC-101", "Person name"],
  ["multiline", "SYNTHETIC-101\nSYNTHETIC-102", "Actual details"],
  ["integer", 5, 5.5],
  ["decimal", 3.56, "3.56"],
  ["currency", 10050, 10.5],
  ["date", "2024-02-29", "2025-02-29"],
  ["boolean", false, 1],
  ["single", "one", "other"],
  ["multiple", ["one", "two"], ["one", "one"]],
])("validates %s answers", (type, valid, invalid) => {
  const candidate = field("input", type, {
    options: [{ key: "one" }, { key: "two" }],
  });
  expect(valueError(candidate, valid)).toBeUndefined();
  expect(valueError(candidate, invalid)).toEqual(expect.any(String));
  if (type === "date") {
    expect(valueError({ ...candidate, minDate: "2024-03-01" }, valid)).toBe(
      "Date is outside the allowed range",
    );
  }
});

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
integration("002-E1 governed synthetic forms", () => {
  let app, db, org, other, maker, reviewer, renter, peer;
  const users = [];
  const organizations = [];
  const platformSubjects = [];
  const fixtureCatalog = {};
  const subnet = [
    Math.floor(Math.random() * 254) + 1,
    Math.floor(Math.random() * 254) + 1,
  ];

  async function createActor(organization, codes, assured = false) {
    const user = await db.user.create({
      data: { email: randomUUID() + "@example.invalid" },
    });
    users.push(user.id);
    const role = await db.role.create({
      data: {
        code: randomUUID(),
        name: "Synthetic form verification",
        organizationId: organization.id,
        permissions: {
          create: codes.map((permissionCode) => ({ permissionCode })),
        },
      },
    });
    await db.roleGrant.create({
      data: {
        userId: user.id,
        roleId: role.id,
        organizationId: organization.id,
      },
    });
    let factor;
    if (assured)
      factor = await db.authenticator.create({
        data: {
          userId: user.id,
          encryptedSecret: "synthetic-session-assurance",
          lastCounter: 0,
        },
      });
    const token = createSessionToken();
    await db.session.create({
      data: {
        userId: user.id,
        tokenDigest: sessionDigest(token),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaFactorId: factor?.id,
        mfaVerifiedAt: factor ? new Date() : null,
      },
    });
    return {
      userId: user.id,
      token,
      roleId: role.id,
      ip: `127.${subnet.join(".")}.${users.length}`,
    };
  }

  beforeAll(async () => {
    const local = parseEnv(
      readFileSync(resolve(__dirname, "../../../.env"), "utf8"),
    );
    for (const [key, value] of Object.entries(local))
      process.env[key] ??= value;
    const database = new URL(process.env.DATABASE_URL);
    if (
      process.env.NODE_ENV === "production" ||
      process.env.PROVIDER_ENVIRONMENT !== "MOCK" ||
      !["localhost", "127.0.0.1"].includes(database.hostname) ||
      !["/insurance_dev", "/insurance_test"].includes(database.pathname)
    )
      throw new Error("Synthetic forms tests require a local MOCK database");
    process.env.NODE_ENV = "test";
    db = new PrismaClient();
    for (const name of [
      "Synthetic Form Tenant",
      "Isolated Synthetic Form Tenant",
    ]) {
      organizations.push(
        await db.organization.create({
          data: { code: "h3-" + randomUUID().slice(0, 8), name },
        }),
      );
    }
    [org, other] = organizations;
    maker = await createActor(
      org,
      [
        config.read,
        config.draft,
        config.govern,
        privacy.privacyRead,
        privacy.privacyWrite,
      ],
      true,
    );
    reviewer = await createActor(org, [config.read, config.govern], true);
    renter = await createActor(other, [config.read, config.draft], true);
    peer = await createActor(org, [config.read, config.draft]);
    ({ app } = await createApi());
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (!db) return;
    const orgIds = { in: organizations.map(({ id }) => id) };
    const userIds = { in: users };
    try {
      const ownedPlatform = await db.businessConfiguration.findMany({
        where: {
          scope: "PLATFORM",
          subject: { in: platformSubjects },
          versions: { some: { makerId: userIds }, every: { makerId: userIds } },
        },
        select: { id: true },
      });
      const configurations = {
        OR: [
          { organizationId: orgIds },
          { id: { in: ownedPlatform.map(({ id }) => id) } },
        ],
      };
      await db.$transaction([
        db.syntheticFormResponse.deleteMany({
          where: { organizationId: orgIds },
        }),
        db.auditEvent.deleteMany({
          where: { OR: [{ organizationId: orgIds }, { actorId: userIds }] },
        }),
        db.configurationVersion.deleteMany({
          where: { configuration: configurations },
        }),
        db.businessConfiguration.deleteMany({
          where: configurations,
        }),
        db.masterStewardGrant.deleteMany({ where: { userId: userIds } }),
        db.session.deleteMany({ where: { userId: userIds } }),
        db.authenticator.deleteMany({ where: { userId: userIds } }),
        db.roleGrant.deleteMany({ where: { organizationId: orgIds } }),
        db.role.deleteMany({ where: { organizationId: orgIds } }),
        db.user.deleteMany({ where: { id: userIds } }),
        db.organization.deleteMany({ where: { id: orgIds } }),
      ]);
      if (fixtureCatalog.product) {
        await db.insurancePlan.deleteMany({
          where: { productId: fixtureCatalog.product.id },
        });
        await db.insuranceProduct.delete({
          where: { id: fixtureCatalog.product.id },
        });
      }
      if (fixtureCatalog.category)
        await db.insuranceCategory.delete({
          where: { id: fixtureCatalog.category.id },
        });
      if (fixtureCatalog.insurer)
        await db.insuranceCompany.delete({
          where: { id: fixtureCatalog.insurer.id },
        });
    } finally {
      await db.$disconnect();
    }
  }, 30_000);

  const versions =
    "/business-configuration/ORGANIZATION/dynamic-forms/workspace/versions";
  const runtime = "/synthetic-forms";
  async function request(
    actor,
    method,
    path,
    payload,
    status,
    organization = org,
  ) {
    const response = await app.inject({
      method,
      url: "/v1/organizations/" + organization.id + path,
      payload,
      remoteAddress: actor?.ip ?? "127.0.0.1",
      headers: actor ? { authorization: "Bearer " + actor.token } : {},
    });
    const result = response.json();
    expect({
      status: response.statusCode,
      unexpectedError:
        response.statusCode !== status ? result.message : undefined,
    }).toEqual({ status, unexpectedError: undefined });
    return result;
  }
  const act = (actor, version, action, status = 201, path = versions) =>
    request(
      actor,
      "POST",
      path + "/" + version.id + "/" + action,
      post(version),
      status,
    );
  async function publish(version, path = versions) {
    const submitted = await act(maker, version, "submit", 201, path);
    await act(maker, submitted, "approve", 403, path);
    const approved = await act(reviewer, submitted, "approve", 201, path);
    await act(maker, approved, "publish", 403, path);
    return act(reviewer, approved, "publish", 201, path);
  }
  async function patch(record, values, status, options = {}) {
    return request(
      maker,
      "PATCH",
      runtime + "/responses/" + record.id,
      {
        versionId: record.versionId,
        expectedRevision: record.revision,
        values,
        clear: [],
        submit: false,
        ...options,
      },
      status,
    );
  }

  test("reviews typed forms, pins historical responses, protects answer access and rejects concurrent changes", async () => {
    const starting = await request(
      maker,
      "POST",
      versions,
      baseline(sample()),
      201,
    );
    const correctionPath = versions + "/" + starting.id;
    const edits = [
      app.inject({
        method: "PATCH",
        url: "/v1/organizations/" + org.id + correctionPath,
        remoteAddress: maker.ip,
        headers: { authorization: "Bearer " + maker.token },
        payload: {
          ...baseline(sample("Corrected option")),
          expectedRevision: starting.revision,
        },
      }),
      app.inject({
        method: "PATCH",
        url: "/v1/organizations/" + org.id + correctionPath,
        remoteAddress: maker.ip,
        headers: { authorization: "Bearer " + maker.token },
        payload: {
          ...baseline(sample("Corrected option")),
          expectedRevision: starting.revision,
        },
      }),
    ];
    const editsResults = await Promise.all(edits);
    expect(editsResults.map(({ statusCode }) => statusCode).sort()).toEqual([
      200, 409,
    ]);
    const version = await publish(
      editsResults.find((response) => response.statusCode === 200).json(),
    );
    const directory = await request(maker, "GET", runtime, undefined, 200);
    expect(directory.versionId).toBe(version.id);
    await request(renter, "GET", runtime, undefined, 403);
    expect(
      (await request(renter, "GET", runtime, undefined, 200, other)).forms,
    ).toEqual([]);

    let response = await request(
      maker,
      "POST",
      runtime + "/responses",
      { versionId: version.id, formKey: "motor" },
      201,
    );
    expect(response.values).toEqual({ has_policy: false });
    const storedPath = runtime + "/responses/" + response.id;
    await request(peer, "GET", storedPath, undefined, 404);
    await request(renter, "GET", storedPath, undefined, 404, other);
    const injected = await patch(response, { policy: "SYNTHETIC-101" }, 400);
    expect(injected.issues).toContainEqual({
      field: "policy",
      message: "Field is hidden or cannot be changed",
    });
    const missing = await patch(response, { has_policy: true }, 400, {
      submit: true,
    });
    expect(missing.issues.map(({ field }) => field)).toEqual(
      expect.arrayContaining(["policy", "cover", mandatoryField.key]),
    );
    response = await patch(
      response,
      {
        has_policy: true,
        policy: "SYNTHETIC-101",
        cover: "standard",
        protected: true,
        [mandatoryField.key]: true,
      },
      200,
    );
    await patch({ ...response, revision: response.revision - 1 }, {}, 409);
    await patch(response, {}, 409, { versionId: randomUUID() });
    const versionTwo = await publish(
      await request(
        maker,
        "POST",
        versions,
        baseline(sample("New option label"), version.id),
        201,
      ),
    );
    await request(
      maker,
      "POST",
      runtime + "/responses",
      { versionId: version.id, formKey: "motor" },
      409,
    );
    expect(
      (
        await request(
          maker,
          "GET",
          storedPath + "/migration-preview",
          undefined,
          200,
        )
      ).targetVersionId,
    ).toBe(versionTwo.id);
    response = await patch(response, {}, 200, { submit: true });
    expect(response.versionId).toBe(version.id);
    expect(response.fields.find(({ key }) => key === "cover").options).toEqual([
      { key: "standard", label: "Corrected option" },
    ]);
    expect(
      (await request(maker, "GET", storedPath + "/export", undefined, 200))
        .values,
    ).toEqual({ has_policy: true, cover: "standard" });
    await patch(response, { cover: "standard" }, 409);

    const current = await request(
      maker,
      "POST",
      runtime + "/responses",
      { versionId: versionTwo.id, formKey: "motor" },
      201,
    );
    const currentDraft = await patch(current, { protected: true }, 200);
    await db.rolePermission.deleteMany({
      where: {
        roleId: maker.roleId,
        permissionCode: { in: [privacy.privacyRead, privacy.privacyWrite] },
      },
    });
    const masked = await request(maker, "GET", storedPath, undefined, 200);
    expect(masked.values).not.toHaveProperty("protected");
    expect(masked.masked).toEqual([{ key: "protected", label: "protected" }]);
    const forbidden = await patch(currentDraft, { protected: false }, 400);
    expect(forbidden.issues).toContainEqual({
      field: "protected",
      message: "Field is hidden or cannot be changed",
    });
    await db.rolePermission.createMany({
      data: [privacy.privacyRead, privacy.privacyWrite].map(
        (permissionCode) => ({ roleId: maker.roleId, permissionCode }),
      ),
    });
    expect(
      (
        await request(
          maker,
          "GET",
          runtime + "/responses/" + current.id,
          undefined,
          200,
        )
      ).values.protected,
    ).toBe(true);
  }, 90_000);

  test("governs master and insurer versions, validates household and dependent values, and migrates only compatible drafts", async () => {
    const suffix = randomUUID().slice(0, 8);
    const namespace = "vehicles_" + suffix;
    const configuration = "/business-configuration";
    const path = (scope, family, key) =>
      configuration + "/" + scope + "/" + family + "/" + key + "/versions";
    const master = path("ORGANIZATION", "master-data", namespace);
    const platformMaster = path("PLATFORM", "master-data", namespace);
    platformSubjects.push(namespace, "document_types");
    const item = (id, parentId = null, extra = {}) => ({
      id,
      code: id.toUpperCase(),
      label: id,
      description: "",
      parentId,
      retired: false,
      effectiveFrom: null,
      expiresAt: null,
      order: 0,
      references: [],
      ...extra,
    });
    const seed = {
      label: "Synthetic vehicles",
      description: "",
      items: [
        item("car"),
        item("cycle"),
        item("model_a", "car"),
        item("model_b", "cycle"),
        item("expired", "car", { expiresAt: "2020-01-01T00:00:00.000Z" }),
      ],
    };
    expect(
      masterDirectory.safeParse({
        ...seed,
        items: [item("x", "y"), item("y", "x")],
      }).error.issues[0].message,
    ).toMatch(/Circular/);
    await request(
      maker,
      "POST",
      master,
      baseline({
        ...seed,
        items: [...seed.items, item("other", null, { code: "car" })],
      }),
      400,
    );
    await request(
      maker,
      "POST",
      master,
      baseline({ ...seed, items: [...seed.items, item("other", "missing")] }),
      400,
    );
    await request(maker, "POST", platformMaster, baseline(seed), 403);
    const draft = await request(maker, "POST", master, baseline(seed), 201);
    const changes = await Promise.all(
      [1, 2].map(async (index) => {
        const response = await app.inject({
          method: "PATCH",
          url: "/v1/organizations/" + org.id + master + "/" + draft.id,
          remoteAddress: maker.ip,
          headers: { authorization: "Bearer " + maker.token },
          payload: {
            ...baseline({ ...seed, description: "Correction " + index }),
            expectedRevision: draft.revision,
          },
        });
        return { status: response.statusCode, result: response.json() };
      }),
    );
    expect(changes.map(({ status }) => status).sort()).toEqual([200, 409]);
    const initial = await publish(
      changes.find(({ status }) => status === 200).result,
      master,
    );
    const localItems = configuration + "/masters/" + namespace;
    expect(
      (
        await request(
          maker,
          "GET",
          localItems + "?status=active&parent=car&page=1&size=1",
          undefined,
          200,
        )
      ).items.map(({ id }) => id),
    ).toEqual(["model_a"]);
    expect(
      (await request(renter, "GET", localItems, undefined, 200, other)).items,
    ).toEqual([]);
    await request(renter, "GET", localItems, undefined, 403);
    for (const actor of [maker, reviewer])
      await db.masterStewardGrant.create({
        data: {
          userId: actor.userId,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
    await request(maker, "POST", platformMaster, baseline(seed), 409);
    const platformVersion = await publish(
      await request(
        maker,
        "POST",
        platformMaster,
        baseline({
          ...seed,
          items: [item("shared")],
        }),
        201,
      ),
      platformMaster,
    );
    await request(
      maker,
      "POST",
      master,
      baseline({ ...seed, items: [...seed.items, item("shared")] }, initial.id),
      409,
    );
    const docsPath = path("PLATFORM", "master-data", "document_types");
    const docs = await publish(
      await request(
        maker,
        "POST",
        docsPath,
        baseline({
          label: "Synthetic document types",
          description: "",
          items: [item("fictional_transfer_" + suffix)],
        }),
        201,
      ),
      docsPath,
    );
    fixtureCatalog.insurer = await db.insuranceCompany.create({
      data: {
        identifier: "E2-" + suffix,
        shortCode: "E2-" + suffix,
        name: "Synthetic E2 insurer",
        legalName: "Synthetic E2 insurer",
        classification: "GENERAL",
        status: "ACTIVE",
      },
    });
    fixtureCatalog.category = await db.insuranceCategory.create({
      data: { code: "E2-" + suffix, name: "Synthetic E2 category" },
    });
    fixtureCatalog.product = await db.insuranceProduct.create({
      data: {
        code: "E2-" + suffix,
        name: "Synthetic E2 product",
        insurerId: fixtureCatalog.insurer.id,
        categoryId: fixtureCatalog.category.id,
        effectiveDate: new Date("2020-01-01"),
      },
    });
    const productId = fixtureCatalog.product.id;
    const plan = await db.insurancePlan.create({
      data: { productId, code: "E2-PLAN", name: "Synthetic E2 plan" },
    });
    platformSubjects.push(productId, plan.id);
    const productPath = path("PLATFORM", "product-requirements", productId);
    const productRules = {
      productId,
      planId: null,
      allowOrganizationExtensions: true,
      channels: ["employeeAssisted"],
      fields: [
        field("insurer_consent", "boolean", { required: true }),
        field("eligibility", "boolean"),
      ],
      questions: [
        { field: "insurer_consent" },
        {
          field: "eligibility",
          visibleWhen: condition("insurer_consent", true),
          requiredWhen: condition("insurer_consent", true),
        },
      ],
      documentTypes: [docs.id],
      documents: [
        {
          key: "transfer",
          typeId: "fictional_transfer_" + suffix,
          when: condition("eligibility", true),
        },
      ],
    };
    const rules = await publish(
      await request(maker, "POST", productPath, baseline(productRules), 201),
      productPath,
    );
    const planPath = path("PLATFORM", "product-requirements", plan.id);
    const planRules = {
      ...productRules,
      planId: plan.id,
      fields: [field("plan_confirm", "boolean", { required: true })],
      questions: [{ field: "plan_confirm" }],
      documents: [],
    };
    const planVersion = await publish(
      await request(maker, "POST", planPath, baseline(planRules), 201),
      planPath,
    );
    const localRules = path("ORGANIZATION", "product-requirements", productId);
    await request(
      maker,
      "POST",
      localRules,
      baseline({
        ...productRules,
        fields: [{ ...productRules.fields[0], required: false }],
        questions: [{ field: "insurer_consent" }],
        documents: [],
      }),
      409,
    );
    await request(
      maker,
      "POST",
      localRules,
      baseline({
        ...productRules,
        channels: ["b2c"],
        fields: [],
        questions: [],
        documents: [],
      }),
      409,
    );
    const extension = await publish(
      await request(
        maker,
        "POST",
        localRules,
        baseline({
          ...productRules,
          fields: [field("org_question", "boolean")],
          questions: [{ field: "org_question" }],
          documents: [],
        }),
        201,
      ),
      localRules,
    );
    const previous = (await request(maker, "GET", runtime, undefined, 200))
      .versionId;
    const makeBundle = (masterPin) => {
      const bundle = sample("New option label");
      const masterField = (key, parentField) =>
        field(key, "single", {
          master: {
            namespace,
            versionIds: [masterPin.id, platformVersion.id],
            parentField,
          },
          required: true,
        });
      bundle.fields.push(
        masterField("vehicle", undefined),
        masterField("model", "vehicle"),
        field("family", "boolean"),
        field("member_age", "integer", { min: 0, max: 120, required: true }),
        field("relationship", "single", {
          required: true,
          options: [{ key: "child", label: "Child" }],
        }),
        field("student", "boolean"),
      );
      const base = bundle.forms[0];
      bundle.forms.push({
        ...base,
        key: "household",
        label: "Synthetic health family enquiry",
        steps: [
          {
            label: "People",
            groups: [
              {
                label: "Household",
                fields: [
                  { field: "family" },
                  { field: "vehicle" },
                  { field: "model" },
                  { field: mandatoryField.key },
                ],
              },
            ],
          },
        ],
        repeating: [
          {
            key: "people",
            label: "Household members",
            minRows: 1,
            maxRows: 2,
            visibleWhen: condition("family", true),
            fields: [
              { field: "relationship" },
              { field: "member_age" },
              { field: "protected" },
              {
                field: "student",
                visibleWhen: condition("relationship", "child"),
                requiredWhen: condition("relationship", "child"),
              },
            ],
          },
        ],
        product: {
          versionIds: [rules.id, planVersion.id, extension.id],
          channel: "employeeAssisted",
        },
      });
      return bundle;
    };
    const configured = makeBundle(initial);
    const missingLayer = structuredClone(configured);
    missingLayer.forms.at(-1).product.versionIds.pop();
    await request(
      maker,
      "POST",
      versions,
      baseline(missingLayer, previous),
      409,
    );
    const productForm = await publish(
      await request(
        maker,
        "POST",
        versions,
        baseline(configured, previous),
        201,
      ),
    );
    const weakened = structuredClone(configured);
    delete weakened.forms.at(-1).product;
    await request(
      maker,
      "POST",
      versions,
      baseline(weakened, productForm.id),
      409,
    );
    async function start() {
      return request(
        maker,
        "POST",
        runtime + "/responses",
        { versionId: productForm.id, formKey: "household" },
        201,
      );
    }
    let saved = await start();
    const toMigrate = await start();
    const rowId = randomUUID();
    const withRows = (values) => ({ groups: { people: [{ rowId, values }] } });
    await patch(saved, { vehicle: "car", model: "model_b" }, 400);
    await patch(saved, { vehicle: "car", model: "expired" }, 400);
    const missingMembers = await patch(
      saved,
      { vehicle: "car", model: "model_a", family: true },
      400,
      { submit: true },
    );
    expect(missingMembers.issues).toContainEqual({
      field: "people",
      message: "Enter 1 to 2 rows",
    });
    await patch(saved, { family: true }, 400, {
      groups: {
        people: [
          { rowId, values: {} },
          { rowId, values: {} },
        ],
      },
    });
    await patch(saved, { family: true }, 400, withRows({ member_age: 140 }));
    await patch(saved, { family: true }, 400, withRows({ family: false }));
    saved = await patch(
      saved,
      { vehicle: "car", model: "model_a", family: true },
      200,
      withRows({
        relationship: "child",
        member_age: 12,
        student: true,
        protected: true,
      }),
    );
    saved = await patch(saved, { vehicle: "cycle" }, 200);
    expect(saved.values).not.toHaveProperty("model");
    await db.rolePermission.deleteMany({
      where: {
        roleId: maker.roleId,
        permissionCode: { in: [privacy.privacyRead, privacy.privacyWrite] },
      },
    });
    const masked = await request(
      maker,
      "GET",
      runtime + "/responses/" + saved.id,
      undefined,
      200,
    );
    expect(masked.groups.people[0].values).not.toHaveProperty("protected");
    expect(masked.masked).toContainEqual({
      key: "people/" + rowId + "/protected",
      label: "protected",
    });
    await patch(masked, {}, 400, { groups: { people: [] } });
    await patch(
      masked,
      {},
      400,
      withRows({
        relationship: "child",
        member_age: 12,
        student: true,
        protected: false,
      }),
    );
    saved = await patch(
      masked,
      {
        model: "model_b",
        synthetic_confirmation: true,
        plan_confirm: true,
        insurer_consent: true,
      },
      200,
    );
    await patch(saved, {}, 400, { submit: true });
    saved = await patch(saved, { eligibility: true }, 200, { submit: true });
    expect(saved.requiredDocuments).toEqual([
      {
        key: "transfer",
        typeId: "fictional_transfer_" + suffix,
        label: "fictional_transfer_" + suffix,
      },
    ]);
    const revised = structuredClone(seed);
    revised.items.find(({ id }) => id === "model_a").retired = true;
    revised.items.find(({ id }) => id === "model_b").label = "Amended model B";
    const newer = await publish(
      await request(maker, "POST", master, baseline(revised, initial.id), 201),
      master,
    );
    await patch(toMigrate, { vehicle: "car", model: "model_a" }, 400);
    await request(
      maker,
      "POST",
      runtime + "/responses",
      { versionId: productForm.id, formKey: "household" },
      409,
    );
    const nextForm = await publish(
      await request(
        maker,
        "POST",
        versions,
        baseline(makeBundle(newer), productForm.id),
        201,
      ),
    );
    const draftPath = runtime + "/responses/" + toMigrate.id;
    const migration = await request(
      maker,
      "GET",
      draftPath + "/migration-preview",
      undefined,
      200,
    );
    expect(migration).toMatchObject({
      targetVersionId: nextForm.id,
      issues: [],
    });
    const migrated = await request(
      maker,
      "POST",
      draftPath + "/migrate",
      {
        expectedRevision: toMigrate.revision,
        targetVersionId: nextForm.id,
      },
      201,
    );
    expect(migrated.versionId).toBe(nextForm.id);
    await request(
      maker,
      "POST",
      draftPath + "/migrate",
      { expectedRevision: toMigrate.revision, targetVersionId: nextForm.id },
      409,
    );
    const historical = await request(
      maker,
      "GET",
      runtime + "/responses/" + saved.id,
      undefined,
      200,
    );
    expect(
      historical.fields
        .find(({ key }) => key === "model")
        .options.find(({ key }) => key === "model_b").label,
    ).toBe("model_b");
    await request(
      maker,
      "POST",
      runtime + "/responses/" + saved.id + "/migrate",
      {
        expectedRevision: saved.revision,
        targetVersionId: nextForm.id,
      },
      409,
    );
    const stopped = await request(
      maker,
      "GET",
      master + "/" + initial.id,
      undefined,
      200,
    );
    const rollback = await request(
      maker,
      "POST",
      master + "/" + initial.id + "/rollback",
      {
        ...Object.fromEntries(
          Object.entries(baseline(null, newer.id)).filter(
            ([key]) => key !== "payload",
          ),
        ),
        expectedRevision: stopped.version.revision,
      },
      201,
    );
    const restored = await publish(rollback, master);
    expect(
      (
        await request(maker, "GET", master + "/" + restored.id, undefined, 200)
      ).audit.map(({ action }) => action),
    ).toEqual([
      "configuration.rollback-drafted",
      "configuration.submit",
      "configuration.approve",
      "configuration.publish",
    ]);
  }, 90_000);
});
