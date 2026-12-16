const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { PrismaClient } = require("@insurance/database");
const {
  configurationPermissions: permissions,
  presentationFamily,
  presentationSubject,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const {
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const schema = "/organization-presentation/workspace";
const initial = (payload, options = {}) => ({
  effectiveFrom: null,
  expiresAt: null,
  replacesVersionId: null,
  reason: "Synthetic presentation change",
  payload,
  ...options,
});
const iso = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const reviewed = (version, options = {}) => ({
  expectedRevision: version.revision,
  digest: version.digest,
  reason: "Synthetic governance reason",
  ...options,
});

integration("H3 governed configuration", () => {
  let app;
  let db;
  let org;
  let outsider;
  let maker;
  let checker;
  let reader;
  let renter;
  let steward;
  let platformEntry;
  let platformPreexisting;
  const users = [];
  const organizations = [];
  const subnet = [
    Math.floor(Math.random() * 254) + 1,
    Math.floor(Math.random() * 254) + 1,
  ];

  async function makeUser(
    organization,
    codes,
    assurance = false,
    platform = false,
  ) {
    const user = await db.user.create({
      data: { email: randomUUID() + "@example.invalid" },
    });
    users.push(user.id);
    const role = await db.role.create({
      data: {
        organizationId: organization.id,
        name: "Synthetic configuration role",
        code: randomUUID(),
        permissions: {
          create: codes.map((permissionCode) => ({ permissionCode })),
        },
      },
    });
    const grant = await db.roleGrant.create({
      data: {
        userId: user.id,
        organizationId: organization.id,
        roleId: role.id,
      },
    });
    const factor = assurance
      ? await db.authenticator.create({
          data: {
            userId: user.id,
            encryptedSecret: "synthetic-assurance-fixture",
            lastCounter: 0,
          },
        })
      : null;
    const token = createSessionToken();
    const session = await db.session.create({
      data: {
        userId: user.id,
        tokenDigest: sessionDigest(token),
        expiresAt: new Date(iso(3_600)),
        mfaFactorId: factor?.id,
        mfaVerifiedAt: factor ? new Date() : null,
      },
    });
    if (platform)
      await db.masterStewardGrant.create({
        data: { userId: user.id, expiresAt: new Date(iso(3_600)) },
      });
    return {
      id: user.id,
      session,
      grant,
      token,
      ip: `127.${subnet.join(".")}.${users.length}`,
    };
  }

  beforeAll(async () => {
    const local = parseEnv(
      readFileSync(resolve(__dirname, "../../../.env"), "utf8"),
    );
    for (const [key, value] of Object.entries(local))
      process.env[key] ??= value;
    const url = new URL(process.env.DATABASE_URL);
    if (
      process.env.PROVIDER_ENVIRONMENT !== "MOCK" ||
      process.env.NODE_ENV === "production" ||
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      !["/insurance_dev", "/insurance_test"].includes(url.pathname)
    ) {
      throw new Error("Requires local MOCK infrastructure");
    }
    process.env.NODE_ENV = "test";
    db = new PrismaClient();
    await db.permission.upsert({
      where: { code: "organization.read" },
      update: {},
      create: { code: "organization.read", requiresMfa: false },
    });
    for (const name of [
      "Synthetic presentation tenant",
      "Synthetic separate tenant",
    ]) {
      organizations.push(
        await db.organization.create({ data: { code: randomUUID(), name } }),
      );
    }
    [org, outsider] = organizations;
    const read = ["organization.read", permissions.read];
    maker = await makeUser(
      org,
      [...read, permissions.draft, permissions.govern],
      true,
    );
    checker = await makeUser(org, [...read, permissions.govern], true);
    reader = await makeUser(org, ["organization.read"]);
    renter = await makeUser(outsider, read);
    steward = await makeUser(org, read, true, true);
    platformPreexisting = await db.businessConfiguration.findFirst({
      where: {
        ownerKey: "platform",
        family: presentationFamily,
        subject: presentationSubject,
      },
    });
    ({ app } = await createApi());
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (!db) return;
    const ids = { in: users };
    const orgIds = { in: organizations.map(({ id }) => id) };
    const configurations = {
      OR: [
        { organizationId: orgIds },
        ...(platformEntry ? [{ id: platformEntry }] : []),
      ],
    };
    try {
      await db.$transaction([
        db.auditEvent.deleteMany({ where: { actorId: ids } }),
        db.configurationVersion.deleteMany({
          where: { configuration: configurations },
        }),
        db.businessConfiguration.deleteMany({ where: configurations }),
        db.masterStewardGrant.deleteMany({ where: { userId: ids } }),
        db.session.deleteMany({ where: { userId: ids } }),
        db.authenticator.deleteMany({ where: { userId: ids } }),
        db.roleGrant.deleteMany({ where: { userId: ids } }),
        db.role.deleteMany({ where: { organizationId: orgIds } }),
        db.user.deleteMany({ where: { id: ids } }),
        db.organization.deleteMany({ where: { id: orgIds } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  }, 30_000);

  const path = (scope = "ORGANIZATION") => "/" + scope + schema;
  const versions = (scope) => path(scope) + "/versions";
  async function call(user, method, path = "", payload, organization = org) {
    return app.inject({
      method,
      url:
        "/v1/organizations/" +
        organization.id +
        "/business-configuration" +
        path,
      remoteAddress: user?.ip ?? "127.0.0.1",
      headers: user ? { authorization: "Bearer " + user.token } : {},
      ...(payload && { payload }),
    });
  }
  async function ok(response, status) {
    const result = await response;
    expect({
      status: result.statusCode,
      error: result.statusCode >= 400 ? result.json().message : undefined,
    }).toEqual({ status, error: undefined });
    return result.json();
  }
  const create = (user, input, scope) =>
    ok(call(user, "POST", versions(scope), input), 201);
  const action = (user, version, name, options, scope) =>
    call(
      user,
      "POST",
      versions(scope) + "/" + version.id + "/" + name,
      reviewed(version, options),
    );
  const submit = (version) => ok(action(maker, version, "submit"), 201);
  const approve = (version) => ok(action(checker, version, "approve"), 201);
  const publish = (version) => ok(action(checker, version, "publish"), 201);

  test("isolates tenants and validates only registered fields and authorized overrides", async () => {
    expect((await call(null, "GET")).statusCode).toBe(401);
    expect((await call(reader, "GET")).statusCode).toBe(403);
    expect((await call(maker, "GET", "", null, outsider)).statusCode).toBe(403);
    expect((await call(renter, "GET", "/resolved")).statusCode).toBe(403);
    expect(
      (await call(renter, "POST", versions(), initial({ accent: "teal" })))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await call(
          maker,
          "POST",
          versions("PLATFORM"),
          initial({ accent: "teal", showOrganizationCode: true }),
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await call(
          maker,
          "POST",
          "/ORGANIZATION/rules/workspace/versions",
          initial({}),
        )
      ).statusCode,
    ).toBe(400);
    for (const payload of [
      { showOrganizationCode: true },
      { salesEnabled: true },
      { accent: "url(x)" },
      { displayLabel: "<strong>Sample</strong>" },
      { script: "select *" },
      null,
    ]) {
      expect(
        (await call(maker, "POST", versions(), initial(payload))).statusCode,
      ).toBe(400);
    }
    expect(
      (
        await call(
          maker,
          "POST",
          path() + "/preview",
          initial(
            { accent: "teal" },
            { effectiveFrom: iso(80), expiresAt: iso(50) },
          ),
        )
      ).statusCode,
    ).toBe(400);
    const preview = await ok(
      call(
        maker,
        "POST",
        path() + "/preview",
        initial({ displayLabel: "Example branch" }),
      ),
      201,
    );
    expect(preview.after.displayLabel).toBe("Example branch");
    expect(
      (await ok(call(reader, "GET", "/resolved"), 200)).organizationVersionId,
    ).toBeNull();
  });

  test("requires an independent reviewer, fresh MFA, current authority, the exact digest and expected revision", async () => {
    const created = await create(maker, initial({ accent: "teal" }));
    expect(
      (await call(renter, "GET", versions() + "/" + created.id, null, outsider))
        .statusCode,
    ).toBe(404);
    expect(
      (await call(reader, "GET", "/resolved/versions/" + created.id))
        .statusCode,
    ).toBe(404);
    expect((await action(maker, created, "publish")).statusCode).toBe(409);
    const submitted = await submit(created);
    expect((await action(maker, submitted, "approve")).statusCode).toBe(403);
    expect((await action(checker, created, "approve")).statusCode).toBe(409);
    expect(
      (await action(checker, submitted, "approve", { digest: "0".repeat(64) }))
        .statusCode,
    ).toBe(409);
    await db.session.update({
      where: { id: checker.session.id },
      data: { mfaVerifiedAt: new Date(0) },
    });
    expect((await action(checker, submitted, "approve")).statusCode).toBe(403);
    await db.session.update({
      where: { id: checker.session.id },
      data: { mfaVerifiedAt: new Date() },
    });
    const rejected = await ok(
      action(checker, submitted, "reject", {
        reason: "Synthetic rejection reason",
      }),
      201,
    );
    const correct = (version, accent) =>
      ok(
        call(maker, "PATCH", versions() + "/" + version.id, {
          ...initial({ accent }),
          expectedRevision: version.revision,
        }),
        200,
      );
    const approved = await approve(
      await submit(await correct(rejected, "indigo")),
    );
    await db.roleGrant.update({
      where: { id: checker.grant.id },
      data: { effectiveUntil: new Date() },
    });
    expect((await action(checker, approved, "publish")).statusCode).toBe(403);
    await db.roleGrant.update({
      where: { id: checker.grant.id },
      data: { effectiveUntil: null },
    });
    const corrected = await correct(approved, "slate");
    expect(corrected.previousVersionId).toBe(approved.id);
    expect(corrected.approvedDigest).toBeNull();
    expect(corrected.digest).not.toBe(approved.digest);
    expect((await action(checker, approved, "publish")).statusCode).toBe(409);
    expect((await action(checker, corrected, "publish")).statusCode).toBe(409);
    const history = await ok(
      call(maker, "GET", versions() + "/" + rejected.id),
      200,
    );
    expect(history.audit.map((event) => event.action)).toContain(
      "configuration.reject",
    );
    await expect(
      db.configurationVersion.update({
        where: { id: corrected.id },
        data: { payload: { accent: "teal" } },
      }),
    ).rejects.toThrow(/snapshots are immutable/);
  }, 30_000);

  test("serializes competing publications and resolves half-open UTC windows including expiry", async () => {
    const schedule = { effectiveFrom: iso(120), expiresAt: iso(240) };
    const first = await approve(
      await submit(
        await create(maker, initial({ displayLabel: "Scheduled A" }, schedule)),
      ),
    );
    const second = await approve(
      await submit(
        await create(maker, initial({ displayLabel: "Scheduled B" }, schedule)),
      ),
    );
    const results = await Promise.all([
      action(checker, first, "publish"),
      action(checker, second, "publish"),
    ]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([
      201, 409,
    ]);
    const winner = results.find((result) => result.statusCode === 201).json();
    const asOf = async (at) =>
      ok(call(reader, "GET", "/resolved?at=" + encodeURIComponent(at)), 200);
    expect(
      (
        await asOf(
          new Date(Date.parse(schedule.effectiveFrom) - 1).toISOString(),
        )
      ).organizationVersionId,
    ).toBeNull();
    expect((await asOf(schedule.effectiveFrom)).organizationVersionId).toBe(
      winner.id,
    );
    expect(
      (await asOf(new Date(Date.parse(schedule.expiresAt) - 1).toISOString()))
        .organizationVersionId,
    ).toBe(winner.id);
    expect((await asOf(schedule.expiresAt)).organizationVersionId).toBeNull();
    const conflicting = await db.configurationVersion.create({
      data: { ...winner, id: randomUUID(), number: winner.number + 10_000 },
    });
    try {
      expect(
        (
          await call(
            reader,
            "GET",
            "/resolved?at=" + encodeURIComponent(schedule.effectiveFrom),
          )
        ).statusCode,
      ).toBe(409);
    } finally {
      await db.configurationVersion.delete({ where: { id: conflicting.id } });
    }
    const disabled = await ok(action(checker, winner, "disable"), 201);
    expect(disabled.stopAction).toBe("disable");
    expect(
      (await asOf(schedule.effectiveFrom)).organizationVersionId,
    ).toBeNull();
  }, 30_000);

  test("uses platform defaults, rolls back forward, and preserves retired or disabled version pins", async () => {
    expect(platformPreexisting).toBeNull();
    const checkerSteward = await makeUser(
      org,
      ["organization.read", permissions.read],
      true,
      true,
    );
    const base = await create(
      steward,
      initial({ accent: "indigo", showOrganizationCode: true }),
      "PLATFORM",
    );
    platformEntry = base.configurationId;
    const submitted = await ok(
      action(steward, base, "submit", undefined, "PLATFORM"),
      201,
    );
    const approved = await ok(
      action(checkerSteward, submitted, "approve", undefined, "PLATFORM"),
      201,
    );
    const published = await ok(
      action(checkerSteward, approved, "publish", undefined, "PLATFORM"),
      201,
    );
    expect(
      (await ok(call(reader, "GET", "/resolved"), 200)).platformVersionId,
    ).toBe(published.id);
    const original = await publish(
      await approve(
        await submit(await create(maker, initial({ accent: "teal" }))),
      ),
    );
    const latest = await publish(
      await approve(
        await submit(
          await create(
            maker,
            initial({ accent: "slate" }, { replacesVersionId: original.id }),
          ),
        ),
      ),
    );
    expect(
      (
        await ok(
          call(reader, "GET", "/resolved", null, {
            ...org,
            id: org.id.toUpperCase(),
          }),
          200,
        )
      ).settings,
    ).toMatchObject({ accent: "slate", showOrganizationCode: true });
    const currentOriginal = (
      await ok(call(maker, "GET", versions() + "/" + original.id), 200)
    ).version;
    const rollback = await ok(
      call(maker, "POST", versions() + "/" + original.id + "/rollback", {
        expectedRevision: currentOriginal.revision,
        effectiveFrom: null,
        expiresAt: null,
        replacesVersionId: latest.id,
        reason: "Restore the reviewed teal accent",
      }),
      201,
    );
    expect(rollback.rollbackSourceId).toBe(original.id);
    const restored = await publish(await approve(await submit(rollback)));
    expect(restored.number).toBeGreaterThan(latest.number);
    expect(
      (await ok(call(reader, "GET", "/resolved"), 200)).organizationVersionId,
    ).toBe(restored.id);
    const pinned = await ok(
      call(reader, "GET", "/resolved/versions/" + original.id),
      200,
    );
    expect(pinned.payload.accent).toBe("teal");
    expect(pinned.digest).toBe(original.digest);
    expect(
      (
        await call(
          renter,
          "GET",
          "/resolved/versions/" + original.id,
          null,
          outsider,
        )
      ).statusCode,
    ).toBe(404);
    await ok(action(checker, restored, "retire"), 201);
    expect(
      (await ok(call(reader, "GET", "/resolved"), 200)).settings.accent,
    ).toBe("indigo");
    await ok(
      action(checkerSteward, published, "disable", undefined, "PLATFORM"),
      201,
    );
    expect(
      (await ok(call(reader, "GET", "/resolved"), 200)).settings.accent,
    ).toBe("slate");
    expect(
      (await ok(call(reader, "GET", "/resolved/versions/" + published.id), 200))
        .payload.accent,
    ).toBe("indigo");
  }, 45_000);
});
