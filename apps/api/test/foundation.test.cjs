const { readEnvironment } = require("@insurance/config");
const { AuthService } = require("../dist/auth/auth.service");
const {
  hashPassword,
  verifyPassword,
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");
const { AuthorizationService } = require("../dist/auth/authorization");
const { ProviderRegistry } = require("../dist/providers");
const { createApi } = require("../dist/application");
const { Readiness } = require("../dist/health");
const { setSessionCookie } = require("../dist/auth/browser-transport");

const settings = {
  NODE_ENV: "test",
  DATABASE_URL:
    "postgresql://unused@127.0.0.1:1/insurance_test?connect_timeout=1",
  REDIS_URL: "redis://127.0.0.1:1",
  S3_HEALTH_URL: "http://127.0.0.1:1/ready",
  PROVIDER_ENVIRONMENT: "MOCK",
};

test("HTTPS browser cookies are secure and proxy trust requires separate credentials", () => {
  const config = readEnvironment({
    ...settings,
    NODE_ENV: "production",
    PROVIDER_ENVIRONMENT: "LIVE",
    ADMIN_BROWSER_ORIGIN: "https://admin.example.invalid",
    MFA_ENCRYPTION_KEY: "1".repeat(64),
  });
  const header = jest.fn();
  setSessionCookie(
    { header },
    config,
    createSessionToken(),
    new Date(Date.now() + 30_000).toISOString(),
  );
  const [name, value] = header.mock.calls[0];
  expect(name).toBe("Set-Cookie");
  expect(
    /^__Host-insurance-admin=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/.test(
      value,
    ),
  ).toBe(true);
  expect(() =>
    readEnvironment({ ...settings, API_TRUSTED_PROXIES: "127.0.0.1" }),
  ).toThrow("API_PROXY_SHARED_SECRET");
});

test("uses Argon2id and stores a digest of a 256-bit access token", async () => {
  const password = "a synthetic test credential";
  const digest = await hashPassword(password);
  expect(digest).toMatch(/^\$argon2id\$/);
  expect(await verifyPassword(digest, password)).toBe(true);
  expect(await verifyPassword(digest, "wrong")).toBe(false);
  const token = createSessionToken();
  expect(Buffer.from(token, "base64url")).toHaveLength(32);
  expect(sessionDigest(token)).toMatch(/^[a-f0-9]{64}$/);
});

test.each([
  [null],
  [
    {
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 1000),
      user: { status: "ACTIVE" },
    },
  ],
  [{ revokedAt: null, expiresAt: new Date(0), user: { status: "ACTIVE" } }],
  [
    {
      revokedAt: null,
      expiresAt: new Date(Date.now() + 1000),
      user: { status: "DISABLED" },
    },
  ],
])("rejects invalid sessions", async (session) => {
  const isActive =
    session &&
    !session.revokedAt &&
    session.expiresAt > new Date() &&
    session.user.status === "ACTIVE";
  const db = {
    session: {
      findFirst: jest.fn().mockResolvedValue(isActive ? session : null),
    },
  };
  await expect(
    new AuthService(db, readEnvironment(settings)).authenticate(
      `Bearer ${createSessionToken()}`,
    ),
  ).rejects.toHaveProperty("status", 401);
});

test("permission query is bounded by principal, organization, effective dates and assurance", async () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const authz = new AuthorizationService({ roleGrant: { findMany } });
  await expect(
    authz.requirePermission({ userId: "user" }, "organization.read", {
      organizationId: "org",
    }),
  ).rejects.toHaveProperty("status", 403);
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        userId: "user",
        organizationId: "org",
        effectiveFrom: { lte: expect.any(Date) },
        AND: [{ OR: [{ unitId: null }] }],
        role: {
          active: true,
          permissions: {
            some: {
              permissionCode: "organization.read",
              permission: { requiresMfa: false },
            },
          },
        },
      }),
    }),
  );
});

test("resource policy qualifies a unit by organization and denies unimplemented scopes", async () => {
  const findUnique = jest.fn().mockResolvedValue(null);
  const authz = new AuthorizationService({
    roleGrant: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ unitId: null, descendants: false }]),
    },
    orgUnit: { findUnique },
  });
  const actor = { userId: "fixture-user", sessionId: "fixture-session" };
  await expect(
    authz.requireResourcePermission(actor, "organization.units.read", {
      kind: "unit",
      organizationId: "fixture-org",
      unitId: "foreign-unit",
    }),
  ).rejects.toHaveProperty("status", 403);
  expect(findUnique).toHaveBeenCalledWith({
    where: {
      organizationId_id: { organizationId: "fixture-org", id: "foreign-unit" },
    },
    select: { id: true },
  });
  await expect(
    authz.requireResourcePermission(actor, "organization.read", {
      kind: "customer",
      tenantId: "fixture-org",
      resourceId: "future-party",
    }),
  ).rejects.toHaveProperty("status", 403);
});

test("production cannot use a local steward grant", async () => {
  const findFirst = jest.fn();
  const authz = new AuthorizationService(
    { masterStewardGrant: { findFirst } },
    {
      DATABASE_URL: "postgresql://127.0.0.1/insurance_dev",
      NODE_ENV: "production",
      PROVIDER_ENVIRONMENT: "LIVE",
    },
  );
  expect(
    await authz.canStewardMasters({ userId: "fixture", sessionId: "fixture" }),
  ).toBe(false);
  expect(findFirst).not.toHaveBeenCalled();
});

test("selects deterministic fixtures only in MOCK and fails closed in SANDBOX and LIVE", async () => {
  const { LocalSimulatorProvider } = require("../dist/simulator-provider");
  const registryFor = (input) => {
    const env = readEnvironment(input);
    return new ProviderRegistry(env, new LocalSimulatorProvider(env));
  };
  const registry = registryFor(settings);
  expect(registry.insuranceRating()).toBeUndefined();
  const adapter = registry.vehicleVerification();
  const input = { registration: "MOCK-VEHICLE-001", consentRef: "fixture" };
  const context = {
    requestId: "fixture",
    signal: new AbortController().signal,
  };
  const outcome = await adapter.execute(input, context);
  expect(outcome).toEqual({
    environment: "MOCK",
    result: {
      registration: input.registration,
      classification: "fixture-private-car",
    },
  });
  expect(await adapter.execute(input, context)).toEqual(outcome);
  expect(
    (await adapter.execute({ ...input, registration: "unknown" }, context))
      .result,
  ).toBeNull();
  expect(() =>
    registryFor({
      ...settings,
      PROVIDER_ENVIRONMENT: "SANDBOX",
    }).vehicleVerification(),
  ).toThrow();
  expect(() =>
    registryFor({
      ...settings,
      NODE_ENV: "production",
      PROVIDER_ENVIRONMENT: "LIVE",
    }).vehicleVerification(),
  ).toThrow();
  expect(() =>
    readEnvironment({ ...settings, NODE_ENV: "production" }),
  ).toThrow("PROVIDER_ENVIRONMENT");
  expect(() =>
    readEnvironment({ ...settings, PROVIDER_ENVIRONMENT: "LIVE" }),
  ).toThrow("PROVIDER_ENVIRONMENT");
});

describe("HTTP without backing services", () => {
  let app;
  beforeAll(async () => {
    Object.assign(process.env, settings);
    ({ app } = await createApi());
    await app.init();
  }, 30000);
  afterAll(async () => {
    await app?.close();
  });

  test("reports liveness and failed readiness independently", async () => {
    const live = await app.inject({ method: "GET", url: "/health" });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toEqual({ status: "ok" });
    const ready = await app.inject({ method: "GET", url: "/health/ready" });
    expect(ready.statusCode).toBe(503);
    expect(ready.json()).toMatchObject({ status: "unavailable" });
  });

  test("reports ready when all dependency probes succeed", async () => {
    const probe = jest
      .spyOn(app.get(Readiness), "check")
      .mockResolvedValue(true);
    try {
      const ready = await app.inject({ method: "GET", url: "/health/ready" });
      expect(ready.statusCode).toBe(200);
      expect(ready.json()).toEqual({ status: "ready" });
    } finally {
      probe.mockRestore();
    }
  });

  test("rejects malformed login and unauthorized session and organization reads", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/v1/session",
      payload: { email: "invalid", password: "test" },
    });
    expect(login.statusCode).toBe(400);
    for (const url of [
      "/v1/session",
      "/v1/organizations/0fdc6c1b-4453-4e3a-837f-91602a66b101",
    ]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    }
    expect(
      (await app.inject({ method: "GET", url: "/docs-json" })).statusCode,
    ).toBe(404);
  });

  test("limits repeated login attempts before password verification", async () => {
    for (let index = 0; index < 10; index += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/v1/session",
        remoteAddress: "127.0.0.2",
        payload: {},
      });
      expect(response.statusCode).toBe(400);
    }
    const blocked = await app.inject({
      method: "POST",
      url: "/v1/session",
      remoteAddress: "127.0.0.2",
      payload: {},
    });
    expect(blocked.statusCode).toBe(429);
  });
});
