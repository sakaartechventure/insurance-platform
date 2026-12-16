const { randomBytes, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { generateSync } = require("otplib");
const { PrismaClient } = require("@insurance/database");
const { createApi } = require("../dist/application");
const { hashPassword, sessionDigest } = require("../dist/auth/credentials");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const origin = "http://127.0.0.1:3003";
const browser = { origin, "x-admin-browser": "1" };
const prefix = "/v1/session";

integration("H2 session and authenticator lifecycle", () => {
  const users = [];
  const organizations = [];
  let app;
  let db;
  let passwordHash;
  const password = randomUUID();
  const proxyProof = randomBytes(32).toString("hex");
  const subnet = randomBytes(2);
  const peer = (host) => `127.${subnet[0]}.${subnet[1]}.${host}`;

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
    )
      throw new Error("Requires local MOCK infrastructure");
    process.env.NODE_ENV = "test";
    process.env.MFA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    process.env.ADMIN_BROWSER_ORIGIN = origin;
    process.env.API_TRUSTED_PROXIES = peer(46);
    process.env.API_PROXY_SHARED_SECRET = proxyProof;
    db = new PrismaClient();
    passwordHash = await hashPassword(password);
    ({ app } = await createApi());
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (!db) return;
    const ids = { in: users };
    const orgIds = { in: organizations };
    try {
      await db.$transaction([
        db.auditEvent.deleteMany({ where: { actorId: ids } }),
        db.session.deleteMany({ where: { userId: ids } }),
        db.recoveryCode.deleteMany({ where: { userId: ids } }),
        db.authenticator.deleteMany({ where: { userId: ids } }),
        db.recoveryAuthority.deleteMany({ where: { userId: ids } }),
        db.employee.deleteMany({ where: { userId: ids } }),
        db.roleGrant.deleteMany({ where: { userId: ids } }),
        db.role.deleteMany({ where: { organizationId: orgIds } }),
        db.user.deleteMany({ where: { id: ids } }),
        db.organization.deleteMany({ where: { id: orgIds } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  }, 30_000);

  async function organization() {
    const code = randomUUID();
    const org = await db.organization.create({
      data: { code, name: "Synthetic security organization" },
    });
    organizations.push(org.id);
    await db.permission.upsert({
      where: { code: "organization.profile.read" },
      update: {},
      create: { code: "organization.profile.read", requiresMfa: false },
    });
    const role = await db.role.create({
      data: {
        organizationId: org.id,
        code,
        name: "Synthetic security role",
        protected: true,
        permissions: {
          create: [
            { permissionCode: "organization.profile.read" },
            { permissionCode: "insurance.partnerships.write" },
            { permissionCode: "insurance.companies.read" },
          ],
        },
      },
    });
    return { ...org, roleId: role.id };
  }

  async function fixture(ip, org, authority = false) {
    const email = randomUUID() + "@example.invalid";
    const user = await db.user.create({ data: { email, passwordHash } });
    users.push(user.id);
    if (org) {
      await db.roleGrant.create({
        data: { userId: user.id, organizationId: org.id, roleId: org.roleId },
      });
      if (authority)
        await db.recoveryAuthority.create({
          data: {
            userId: user.id,
            organizationId: org.id,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        });
    }
    const call = (method, url, options) =>
      app.inject({ method, url, remoteAddress: ip, ...options });
    const login = async (headers) => {
      const result = await call("POST", prefix, {
        headers,
        payload: { email, password },
      });
      expect(result.statusCode).toBe(200);
      return result;
    };
    const api = (method, path, headers, payload) =>
      call(method, prefix + path, { headers, ...(payload ? { payload } : {}) });
    return { ...user, call, api, login };
  }

  const bearer = (response) => ({
    authorization: "Bearer " + response.json().accessToken,
  });
  const browserCookie = (response) => ({
    ...browser,
    cookie: String(response.headers["set-cookie"]).split(";")[0],
  });
  const codeNow = (secret) => generateSync({ secret });
  async function previousCode(secret) {
    const rest = Date.now() % 30_000;
    if (rest > 27_000)
      await new Promise((resolve) => setTimeout(resolve, 30_050 - rest));
    return generateSync({
      secret,
      epoch: Math.floor(Date.now() / 30_000) * 30 - 30,
    });
  }

  async function enroll(user, headers, code = previousCode) {
    const challenge = await user.api("POST", "/mfa/enrollment", headers, {
      password,
    });
    expect(challenge.statusCode).toBe(200);
    const { id: challengeId, secret } = challenge.json();
    const done = await user.api("POST", "/mfa/confirm", headers, {
      challengeId,
      code: await code(secret),
    });
    expect(done.statusCode).toBe(200);
    return { secret, done, codes: done.json().recoveryCodes };
  }

  async function verify(user, headers, token) {
    const challenge = await user.api("POST", "/mfa/challenge", headers);
    expect(challenge.statusCode).toBe(200);
    return user.api("POST", "/mfa/verify", headers, {
      challengeId: challenge.json().id,
      code: token,
    });
  }

  test("rejects CSRF, binds browser cookies to their transport and restores, rotates and revokes sessions", async () => {
    const user = await fixture("127.0.0.40");
    const body = { email: user.email, password };
    expect(
      (await user.api("POST", "", { "x-admin-browser": "1" }, body)).statusCode,
    ).toBe(403);
    expect(
      (
        await user.api(
          "POST",
          "",
          { ...browser, origin: "https://unrelated.invalid" },
          body,
        )
      ).statusCode,
    ).toBe(403);
    const first = await user.login(browser);
    expect(Object.hasOwn(first.json(), "accessToken")).toBe(false);
    expect(
      /Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+/.test(
        String(first.headers["set-cookie"]),
      ),
    ).toBe(true);
    expect(first.headers["cache-control"]).toBe("no-store");
    const cookie = browserCookie(first);
    expect((await user.api("GET", "", cookie)).statusCode).toBe(200);
    expect(
      (await user.api("GET", "", { cookie: cookie.cookie })).statusCode,
    ).toBe(401);
    const tokenFromCookie = cookie.cookie.split("=")[1];
    expect(
      (
        await user.api("GET", "", {
          authorization: "Bearer " + tokenFromCookie,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await user.api("POST", "/logout", { ...cookie, origin: "null" }))
        .statusCode,
    ).toBe(403);
    const rotated = browserCookie(await user.login(cookie));
    expect((await user.api("GET", "", cookie)).statusCode).toBe(401);
    const unauthorizedCookieReplay = await user.api("GET", "", {
      ...rotated,
      origin: "https://unrelated.invalid",
    });
    expect(unauthorizedCookieReplay.statusCode).toBe(403);

    const nonBrowser = bearer(await user.login());
    const list = (await user.api("GET", "/sessions", rotated)).json();
    const other = list.find((session) => !session.current);
    expect(list).toHaveLength(2);
    expect(other.type).toBe("API");
    expect(
      (await user.api("POST", "/sessions/" + other.id + "/revoke", rotated))
        .statusCode,
    ).toBe(204);
    expect((await user.api("GET", "", nonBrowser)).statusCode).toBe(401);

    const idle = bearer(await user.login());
    await db.session.update({
      where: { tokenDigest: sessionDigest(idle.authorization.slice(7)) },
      data: { idleExpiresAt: new Date(0) },
    });
    expect((await user.api("GET", "", idle)).statusCode).toBe(401);

    const logout = await user.api("POST", "/sessions/revoke-all", rotated);
    expect(logout.statusCode).toBe(204);
    expect(String(logout.headers["set-cookie"])).toMatch(/Max-Age=0/);
    expect((await user.api("GET", "", rotated)).statusCode).toBe(401);
  }, 30_000);

  test("enrollment and step-up consume challenges and TOTP counters; expired or revoked assurance cannot authorize", async () => {
    const org = await organization();
    const other = await organization();
    const user = await fixture("127.0.0.41", org);
    const original = bearer(await user.login());
    const base = "/v1/organizations/";
    const capabilities = (headers, id = org.id) =>
      user.call("GET", base + id + "/capabilities", { headers });
    const privileged = (response) =>
      response
        .json()
        .some(
          (grant) => grant.permissionCode === "insurance.partnerships.write",
        );
    const partnership = (headers) =>
      user.call(
        "PUT",
        base + org.id + "/insurance-companies/" + randomUUID() + "/partnership",
        {
          headers,
          payload: {
            status: "INACTIVE",
            effectiveDate: "2026-01-01",
            expiryDate: null,
            agreementReference: "Synthetic agreement",
            contacts: { business: {}, technical: {}, claims: {}, support: {} },
            channels: { b2c: false, posp: false, employeeAssisted: false },
            newSalesEnabled: false,
            capabilities: Object.fromEntries(
              ["quotation", "proposal", "payment", "issuance", "servicing"].map(
                (capability) => [
                  capability,
                  { primary: "UNAVAILABLE", alternatives: [] },
                ],
              ),
            ),
          },
        },
      );
    expect(privileged(await capabilities(original))).toBe(false);
    expect((await partnership(original)).statusCode).toBe(403);
    expect((await capabilities(original, other.id)).statusCode).toBe(403);

    const invalid = (
      await user.api("POST", "/mfa/enrollment", original, { password })
    ).json();
    const epoch = Math.floor(Date.now() / 30_000) * 30;
    const adjacentCodes = [-30, 0, 30].map((offset) =>
      generateSync({ secret: invalid.secret, epoch: epoch + offset }),
    );
    const invalidCode = ["000000", "000001", "000002", "000003"].find(
      (value) => !adjacentCodes.includes(value),
    );
    expect(
      (
        await user.api("POST", "/mfa/confirm", original, {
          challengeId: invalid.id,
          code: invalidCode,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await user.api("POST", "/mfa/confirm", original, {
          challengeId: invalid.id,
          code: codeNow(invalid.secret),
        })
      ).statusCode,
    ).toBe(400);

    const enrollment = await enroll(user, original);
    const signedIn = bearer(enrollment.done);
    expect((await user.api("GET", "", original)).statusCode).toBe(401);
    expect(privileged(await capabilities(signedIn))).toBe(true);
    const pending = bearer(await user.login());
    expect((await capabilities(pending)).statusCode).toBe(403);

    const expired = await user.api("POST", "/mfa/challenge", pending);
    await db.mfaChallenge.update({
      where: { id: expired.json().id },
      data: { expiresAt: new Date(0) },
    });
    expect(
      (
        await user.api("POST", "/mfa/verify", pending, {
          challengeId: expired.json().id,
          code: codeNow(enrollment.secret),
        })
      ).statusCode,
    ).toBe(400);

    const currentCode = codeNow(enrollment.secret);
    const stepUp = await verify(user, pending, currentCode);
    expect(stepUp.statusCode).toBe(200);
    const verified = bearer(stepUp);
    expect((await user.api("GET", "", pending)).statusCode).toBe(401);
    expect(privileged(await capabilities(verified))).toBe(true);
    expect((await partnership(verified)).statusCode).toBe(404);
    const replay = bearer(await user.login());
    expect((await verify(user, replay, currentCode)).statusCode).toBe(400);

    await db.session.update({
      where: { tokenDigest: sessionDigest(verified.authorization.slice(7)) },
      data: { mfaVerifiedAt: new Date(Date.now() - 16 * 60_000) },
    });
    expect(privileged(await capabilities(verified))).toBe(false);
    expect((await partnership(verified)).statusCode).toBe(403);
    expect(
      (await user.api("POST", "/mfa/recovery-codes", verified)).statusCode,
    ).toBe(403);
    expect(
      (await user.api("POST", "/mfa/revoke", signedIn, { password }))
        .statusCode,
    ).toBe(204);
    expect((await user.api("GET", "", signedIn)).statusCode).toBe(401);
    expect((await user.api("GET", "", verified)).statusCode).toBe(401);
    const after = bearer(await user.login());
    expect(privileged(await capabilities(after))).toBe(false);
    expect(
      (await user.api("POST", "/mfa/enrollment", after, { password }))
        .statusCode,
    ).toBe(403);
  }, 35_000);

  test("recovery codes are hashed and single-use; only a different, in-scope MFA approver can authorize replacement", async () => {
    const org = await organization();
    const other = await organization();
    const subject = await fixture("127.0.0.42", org, true);
    const reviewer = await fixture("127.0.0.43", org, true);
    const foreign = await fixture("127.0.0.44", other, true);
    const ordinary = await fixture("127.0.0.45", org);
    const subjectEnrollment = await enroll(
      subject,
      bearer(await subject.login()),
    );
    const reviewerSession = bearer(
      (await enroll(reviewer, bearer(await reviewer.login()))).done,
    );
    const foreignSession = bearer(
      (await enroll(foreign, bearer(await foreign.login()))).done,
    );
    const ordinarySession = bearer(
      (await enroll(ordinary, bearer(await ordinary.login()))).done,
    );
    const pending = bearer(await subject.login());
    const saved = subjectEnrollment.codes[0];
    const stored = await db.recoveryCode.findUnique({
      where: { digest: sessionDigest(saved) },
    });
    expect(Boolean(stored && !stored.consumedAt)).toBe(true);
    expect(
      (await subject.api("POST", "/mfa/enrollment", pending, { password }))
        .statusCode,
    ).toBe(403);
    const opened = await subject.api("POST", "/recovery", pending, {
      code: saved,
    });
    expect(opened.statusCode).toBe(200);
    const restricted = bearer(opened);
    const own = (await subject.api("GET", "/security", restricted)).json();
    expect(own.recovery).toBe("pending");
    expect(own.assuranceUntil).toBeNull();
    expect(
      (await subject.api("GET", "", bearer(subjectEnrollment.done))).statusCode,
    ).toBe(401);
    const secondPending = bearer(await subject.login());
    expect(
      (await subject.api("POST", "/recovery", secondPending, { code: saved }))
        .statusCode,
    ).toBe(403);

    const selfStepUp = await verify(
      subject,
      secondPending,
      codeNow(subjectEnrollment.secret),
    );
    expect(selfStepUp.statusCode).toBe(200);
    const approval = "/recovery/" + own.recoveryId + "/approve";
    expect(
      (await subject.api("POST", approval, bearer(selfStepUp))).statusCode,
    ).toBe(403);
    expect(
      (await ordinary.api("POST", approval, ordinarySession)).statusCode,
    ).toBe(403);
    expect(
      (await foreign.api("POST", approval, foreignSession)).statusCode,
    ).toBe(403);
    expect(
      (await reviewer.api("POST", approval, reviewerSession)).statusCode,
    ).toBe(204);
    expect(
      (await reviewer.api("POST", approval, reviewerSession)).statusCode,
    ).toBe(403);

    const replaced = await enroll(subject, restricted);
    expect((await subject.api("GET", "", restricted)).statusCode).toBe(401);
    expect((await subject.api("GET", "", bearer(selfStepUp))).statusCode).toBe(
      401,
    );
    expect(
      (await subject.api("GET", "/security", bearer(replaced.done))).json()
        .recovery,
    ).toBeNull();
    expect(
      (
        await subject.api("POST", "/recovery", bearer(await subject.login()), {
          code: saved,
        })
      ).statusCode,
    ).toBe(403);

    await db.user.update({
      where: { id: subject.id },
      data: { status: "DISABLED" },
    });
    expect(
      (await subject.api("GET", "", bearer(replaced.done))).statusCode,
    ).toBe(401);
    const rejected = await subject.api("POST", "", undefined, {
      email: subject.email,
      password,
    });
    const unknown = await subject.api("POST", "", undefined, {
      email: randomUUID() + "@example.invalid",
      password,
    });
    expect(rejected.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(rejected.json().message).toBe(unknown.json().message);
  }, 40_000);

  test("fails closed without an independent approver and limits recovery and verification attempts", async () => {
    const user = await fixture(peer(49), await organization());
    const enrolled = await enroll(user, bearer(await user.login()));
    const pending = bearer(await user.login());
    const unused = enrolled.codes[0];
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        (await user.api("POST", "/recovery", pending, { code: unused }))
          .statusCode,
      ).toBe(403);
    }
    expect(
      (await user.api("POST", "/recovery", pending, { code: unused }))
        .statusCode,
    ).toBe(429);
    const stored = await db.recoveryCode.findUnique({
      where: { digest: sessionDigest(unused) },
    });
    expect(stored?.consumedAt).toBeNull();

    const challenge = await user.api("POST", "/mfa/challenge", pending);
    expect(challenge.statusCode).toBe(200);
    // Enrollment already used one attempt in this window.
    const retry = () =>
      user.api("POST", "/mfa/verify", pending, {
        challengeId: challenge.json().id,
        code: "invalid",
      });
    for (let attempt = 0; attempt < 7; attempt++)
      expect((await retry()).statusCode).toBe(400);
    expect((await retry()).statusCode).toBe(429);
  }, 30_000);

  test("authenticates forwarded addresses and coordinates account limits across API instances", async () => {
    const user = await fixture(peer(46));
    const untrusted = await fixture(peer(47));
    const unrelated = await fixture(peer(48));
    const data = { email: user.email, password: randomUUID() };
    for (let attempt = 0; attempt < 10; attempt++) {
      const result = await user.api(
        "POST",
        "",
        {
          "x-forwarded-for": peer(100 + attempt),
          "x-insurance-proxy-proof": "0".repeat(64),
        },
        data,
      );
      expect(result.statusCode).toBe(401);
      const publicAttempt = await untrusted.api(
        "POST",
        "",
        {
          "x-forwarded-for": peer(150 + attempt),
          "x-insurance-proxy-proof": proxyProof,
        },
        { email: untrusted.email, password: data.password },
      );
      expect(publicAttempt.statusCode).toBe(401);
    }
    const newLogin = { email: unrelated.email, password };
    const forwarding = {
      "x-forwarded-for": peer(99),
      "x-insurance-proxy-proof": proxyProof,
    };
    expect(
      (await user.api("POST", "", { "x-forwarded-for": peer(99) }, newLogin))
        .statusCode,
    ).toBe(429);
    expect(
      (await untrusted.api("POST", "", forwarding, newLogin)).statusCode,
    ).toBe(429);
    expect(
      (
        await user.api(
          "POST",
          "",
          {
            ...forwarding,
            "x-forwarded-for": `${peer(97)}, ${peer(98)}`,
          },
          newLogin,
        )
      ).statusCode,
    ).toBe(429);
    expect((await user.api("POST", "", forwarding, newLogin)).statusCode).toBe(
      200,
    );
    const { app: second } = await createApi();
    try {
      await second.init();
      const shared = await second.inject({
        method: "POST",
        url: prefix,
        remoteAddress: peer(48),
        payload: { email: user.email, password },
      });
      expect(shared.statusCode).toBe(429);
      await unrelated.login();
    } finally {
      await second.close();
    }
  }, 30_000);
});
