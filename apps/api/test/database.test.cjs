const { randomBytes, randomUUID } = require("node:crypto");
const { generateSync } = require("otplib");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { PrismaClient } = require("@insurance/database");
const {
  organizationPermissions,
  insurerPermissions,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const { hashPassword } = require("../dist/auth/credentials");
const { AuthorizationService } = require("../dist/auth/authorization");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

integration("migrated PostgreSQL session and authorization", () => {
  let app;
  let db;
  const subject = randomUUID();
  const org = randomUUID();
  const otherOrg = randomUUID();
  const email = `${subject}@example.invalid`;
  const password = randomUUID();
  const stamp = subject.slice(0, 8);
  const permission = `test.${stamp}`;
  let role;
  let unit;
  let grant;
  const roleFixtureUsers = [];

  beforeAll(async () => {
    const local = parseEnv(
      readFileSync(resolve(__dirname, "../../../.env"), "utf8"),
    );
    for (const [key, value] of Object.entries(local)) {
      process.env[key] ??= value;
    }
    if (
      process.env.NODE_ENV === "production" ||
      process.env.PROVIDER_ENVIRONMENT === "LIVE"
    )
      throw new Error("Use a disposable nonproduction test database");
    const url = new URL(process.env.DATABASE_URL);
    if (
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      !["/insurance_dev", "/insurance_test"].includes(url.pathname)
    ) {
      throw new Error(
        "Use a migrated local database named insurance_dev or insurance_test",
      );
    }
    process.env.NODE_ENV = "test";
    process.env.MFA_ENCRYPTION_KEY ??= randomBytes(32).toString("hex");
    db = new PrismaClient();
    await db.organization.createMany({
      data: [
        { id: org, code: `test-${stamp}`, name: "Test organization" },
        {
          id: otherOrg,
          code: `other-${stamp}`,
          name: "Unrelated organization",
        },
      ],
    });
    const permissionDefinition = await db.permission.upsert({
      where: { code: "organization.read" },
      update: {},
      create: { code: "organization.read", requiresMfa: false },
    });
    if (permissionDefinition.requiresMfa)
      throw new Error(
        "Use a disposable database with the foundation test permission",
      );
    await db.permission.create({ data: { code: permission } });
    role = await db.role.create({
      data: {
        organizationId: org,
        code: stamp,
        name: "Integration reader",
        permissions: {
          create: [
            { permissionCode: "organization.read" },
            { permissionCode: permission },
          ],
        },
      },
    });
    unit = await db.orgUnit.create({
      data: {
        organizationId: org,
        code: stamp,
        name: "Integration branch",
        kind: "branch",
      },
    });
    await db.user.create({
      data: { id: subject, email, passwordHash: await hashPassword(password) },
    });
    grant = await db.roleGrant.create({
      data: {
        organizationId: org,
        roleId: role.id,
        userId: subject,
        unitId: unit.id,
      },
    });
    ({ app } = await createApi());
    await app.init();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    if (!db) return;
    try {
      const fixtureEmployees = await db.employee.findMany({
        where: { organizationId: org },
        select: { id: true, userId: true },
      });
      const users = [
        subject,
        ...roleFixtureUsers,
        ...fixtureEmployees.map((item) => item.userId),
      ];
      await db.$transaction([
        db.auditEvent.deleteMany({ where: { actorId: { in: users } } }),
        db.session.deleteMany({ where: { userId: { in: users } } }),
        db.recoveryCode.deleteMany({ where: { userId: { in: users } } }),
        db.authenticator.deleteMany({ where: { userId: { in: users } } }),
        db.masterStewardGrant.deleteMany({ where: { userId: { in: users } } }),
        db.roleGrant.deleteMany({ where: { userId: { in: users } } }),
        db.role.deleteMany({ where: { organizationId: org } }),
        db.membership.deleteMany({
          where: { organizationId: { in: [org, otherOrg] } },
        }),
        db.employeeInvitation.deleteMany({
          where: {
            employeeId: { in: fixtureEmployees.map((item) => item.id) },
          },
        }),
        db.employee.deleteMany({ where: { organizationId: org } }),
        db.permission.deleteMany({ where: { code: permission } }),
        db.orgUnit.deleteMany({ where: { organizationId: org } }),
        db.user.deleteMany({ where: { id: { in: users } } }),
        db.organization.deleteMany({ where: { id: { in: [org, otherOrg] } } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  }, 45_000);

  test("checks credentials, permission scope, expiry and revocation against persisted records", async () => {
    const login = (candidate) =>
      app.inject({
        method: "POST",
        url: "/v1/session",
        payload: { email, password: candidate },
      });
    expect((await login("bad")).statusCode).toBe(401);
    const signedIn = await login(password);
    expect(signedIn.statusCode).toBe(200);
    const token = signedIn.json().accessToken;
    const headers = { authorization: `Bearer ${token}` };
    const session = await db.session.findFirstOrThrow({
      where: { userId: subject },
    });
    expect(session.tokenDigest !== token).toBe(true);
    const current = await app.inject({
      method: "GET",
      url: "/v1/session",
      headers,
    });
    expect(current.statusCode).toBe(200);
    expect(current.json()).toEqual({ userId: subject });
    const read = (id) =>
      app.inject({ method: "GET", url: `/v1/organizations/${id}`, headers });
    expect((await read(org)).statusCode).toBe(403);
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { unitId: null },
    });
    expect((await read(org)).statusCode).toBe(200);
    await expect(
      app
        .get(AuthorizationService)
        .requirePermission(
          { userId: subject, sessionId: session.id },
          permission,
          {
            organizationId: org,
          },
        ),
    ).rejects.toHaveProperty("status", 403);
    expect((await read(otherOrg)).statusCode).toBe(403);
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { effectiveUntil: new Date(0) },
    });
    expect((await read(org)).statusCode).toBe(403);
    await db.session.update({
      where: { id: session.id },
      data: { expiresAt: new Date(0) },
    });
    expect((await read(org)).statusCode).toBe(401);
    const second = await login(password);
    expect(second.statusCode).toBe(200);
    const newHeaders = { authorization: `Bearer ${second.json().accessToken}` };
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/session/logout",
          headers: newHeaders,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/session",
          headers: newHeaders,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await db.auditEvent.findMany({ where: { actorId: subject } }))
        .map(({ action }) => action)
        .filter((action) => action.startsWith("session."))
        .sort(),
    ).toEqual(["session.created", "session.created", "session.revoked"]);
  }, 30_000);

  test("manages company, hierarchy and assignment history with exact-unit and tenant isolation", async () => {
    const codes = Object.values(organizationPermissions);
    for (const code of codes) {
      await db.permission.upsert({
        where: { code },
        update: {},
        create: { code, requiresMfa: false },
      });
      await db.rolePermission.create({
        data: { roleId: role.id, permissionCode: code },
      });
    }
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { effectiveUntil: null, unitId: null },
    });
    const token = (
      await app.inject({
        method: "POST",
        url: "/v1/session",
        payload: { email, password },
      })
    ).json().accessToken;
    const base = `/v1/organizations/${org}`;
    const call = (method, path, payload) =>
      app.inject({
        method,
        url: base + path,
        headers: { authorization: `Bearer ${token}` },
        ...(payload ? { payload } : {}),
      });
    expect(
      (await app.inject({ method: "GET", url: base + "/units" })).statusCode,
    ).toBe(401);
    expect(
      (
        await call("PATCH", "/profile", {
          name: "Updated company",
          email: "contact@example.invalid",
        })
      ).statusCode,
    ).toBe(200);
    expect((await call("GET", "/profile")).json()).toMatchObject({
      name: "Updated company",
      email: "contact@example.invalid",
    });
    const branch = {
      name: "North branch",
      code: "N1",
      kind: "branch",
      parentId: null,
    };
    const created = await call("POST", "/units", branch);
    expect(created.statusCode).toBe(201);
    const parent = created.json().id;
    expect((await call("POST", "/units", branch)).statusCode).toBe(409);
    const childInput = {
      name: "Service desk",
      code: "S1",
      kind: "department",
      parentId: parent,
    };
    const children = await call("POST", "/units", childInput);
    expect(children.statusCode).toBe(201);
    const child = children.json().id;
    expect(
      (await call("PATCH", "/units/" + parent, { ...branch, parentId: child }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call("PATCH", "/units/" + parent, { ...branch, active: false }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await call(
          "GET",
          "/units?search=North&kind=branch&status=active&size=1",
        )
      ).json(),
    ).toMatchObject({ total: 1, size: 1, items: [{ id: parent }] });
    const foreign = await db.orgUnit.create({
      data: {
        organizationId: otherOrg,
        code: "FOREIGN",
        name: "Foreign",
        kind: "branch",
      },
    });
    try {
      expect(
        (
          await call("POST", "/units", {
            ...branch,
            code: "BAD",
            parentId: foreign.id,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (await call("PATCH", "/units/" + foreign.id, branch)).statusCode,
      ).toBe(404);
    } finally {
      await db.orgUnit.delete({ where: { id: foreign.id } });
    }
    expect(
      (
        await call("POST", "/assignments", {
          userId: subject,
          unitId: child,
          managerId: randomUUID(),
        })
      ).statusCode,
    ).toBe(400);
    const direct = await call("POST", "/assignments", {
      userId: subject,
      unitId: null,
      managerId: null,
    });
    expect(direct.statusCode).toBe(201);
    expect(
      (
        await call("POST", "/assignments", {
          userId: subject,
          unitId: child,
          managerId: subject,
        })
      ).statusCode,
    ).toBe(400);
    const transferred = await call("POST", "/assignments", {
      userId: subject,
      unitId: child,
      managerId: null,
      previousId: direct.json().id,
    });
    expect(transferred.statusCode).toBe(201);
    expect(
      (await call("GET", "/assignments?state=history")).json().items,
    ).toEqual([
      expect.objectContaining({ id: direct.json().id, unitId: null }),
    ]);
    expect(
      (await call("PATCH", "/units/" + child, { ...childInput, active: false }))
        .statusCode,
    ).toBe(409);
    expect(
      (await call("POST", "/assignments/" + transferred.json().id + "/end"))
        .statusCode,
    ).toBe(201);
    expect(
      (await call("PATCH", "/units/" + child, { ...childInput, active: false }))
        .statusCode,
    ).toBe(200);
    expect(
      (await call("PATCH", "/units/" + parent, { ...branch, active: false }))
        .statusCode,
    ).toBe(200);
    expect((await call("GET", "/assignments?state=history")).json().total).toBe(
      2,
    );
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { unitId: parent },
    });
    expect((await call("GET", "/hierarchy")).json()).toEqual([
      expect.objectContaining({ id: parent }),
    ]);
    expect(
      (
        await call("PATCH", "/units/" + parent, {
          name: "Renamed",
          code: "N1",
          kind: "branch",
          active: false,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (await call("PATCH", "/units/" + child, { ...childInput, active: false }))
        .statusCode,
    ).toBe(403);
    expect((await call("POST", "/units", branch)).statusCode).toBe(403);
    expect((await call("GET", "/profile")).statusCode).toBe(403);
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { unitId: child },
    });
    const changed = await call("PATCH", "/units/" + child, {
      name: "Renamed desk",
      code: "S1",
      kind: "department",
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toEqual({ id: child });
    expect((await call("GET", "/hierarchy")).json()).toEqual([
      expect.objectContaining({ id: child, active: false, parentId: null }),
    ]);
  }, 120_000);

  test("manages employees and quarantines account lifecycle to their organization", async () => {
    const { employeePermissions } = require("@insurance/contracts");
    const { readFile, unlink } = require("node:fs/promises");
    const { homedir } = require("node:os");
    const { join } = require("node:path");
    const outbox = join(
      process.env.LOCALAPPDATA ?? homedir(),
      "InsurancePlatform",
      "development-invitations",
    );
    for (const code of Object.values(employeePermissions)) {
      await db.permission.upsert({
        where: { code },
        update: {},
        create: { code, requiresMfa: false },
      });
      await db.rolePermission.create({
        data: { roleId: role.id, permissionCode: code },
      });
    }
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { unitId: null, effectiveUntil: null },
    });
    const login = (email, password) =>
      app.inject({
        method: "POST",
        url: "/v1/session",
        payload: { email, password },
      });
    const token = (await login(email, password)).json().accessToken;
    const base = "/v1/organizations/" + org + "/employees";
    const call = (method, path, payload) =>
      app.inject({
        method,
        url: base + path,
        headers: { authorization: "Bearer " + token },
        ...(payload ? { payload } : {}),
      });
    const fixture = {
      code: "EMP-" + stamp,
      firstName: "Avery",
      lastName: "Storm",
      email: "employee-" + stamp + "@example.invalid",
      phone: null,
      designation: "Commercial Operations",
      joinedOn: "2026-01-12",
      status: "ACTIVE",
      assignment: { unitId: null, managerId: null },
    };
    const created = await call("POST", "", fixture);
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    const { userId } = await db.employee.findUniqueOrThrow({ where: { id } });
    const detail = (await call("GET", "/" + id)).json();
    expect(detail.user).toEqual({
      id: userId,
      email: fixture.email,
      status: "DISABLED",
      activated: false,
    });
    const { assignment, ...profile } = fixture;
    expect(detail.assignments[0]).toMatchObject(assignment);
    expect(
      (
        await call("PATCH", "/" + id, {
          ...profile,
          designation: "Service Lead",
          status: "ON_LEAVE",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call("POST", "", {
          ...fixture,
          email: "duplicate-" + stamp + "@example.invalid",
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await call("POST", "", { ...fixture, code: "other-" + stamp }))
        .statusCode,
    ).toBe(409);
    expect(
      (await call("POST", "", { ...fixture, roleId: role.id })).statusCode,
    ).toBe(400);
    expect(
      (await call("GET", "?status=ON_LEAVE&unit=company")).json().total,
    ).toBe(1);
    expect((await app.inject({ method: "GET", url: base })).statusCode).toBe(
      401,
    );
    const headers = { authorization: "Bearer " + token };
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/organizations/" + otherOrg + "/employees/" + id,
          headers,
        })
      ).statusCode,
    ).toBe(403);
    const transfer = (unitId, managerId) =>
      call("POST", "/" + id + "/transfer", {
        previousId: detail.assignments[0].id,
        unitId,
        managerId,
      });
    expect((await transfer(unit.id, userId)).statusCode).toBe(400);
    expect((await transfer(unit.id, null)).statusCode).toBe(201);
    const history = (await call("GET", "/" + id)).json().assignments;
    expect(history).toHaveLength(2);
    expect(history[0].unitId).toBe(unit.id);
    expect(history[1].effectiveUntil).toBeTruthy();

    const invite = () =>
      call("POST", "/" + id + "/account", { action: "invite" });
    const activate = (secret) =>
      app.inject({
        method: "POST",
        url: "/v1/employee-invitations/activate",
        payload: { token: secret, password },
      });
    const invitationSecret = async () => {
      const row = await db.employeeInvitation.findUniqueOrThrow({
        where: { employeeId: id },
      });
      const file = join(outbox, id + "-" + row.digest.slice(0, 12) + ".json");
      const content = JSON.parse(await readFile(file, "utf8"));
      await unlink(file);
      return new URL(content.activationUrl).hash.slice(1);
    };
    expect((await invite()).json()).toEqual({ id });
    const expired = await invitationSecret();
    await db.employeeInvitation.update({
      where: { employeeId: id },
      data: { expiresAt: new Date(0) },
    });
    expect((await activate(expired)).statusCode).toBe(400);
    expect((await invite()).statusCode).toBe(201);
    const secret = await invitationSecret();
    expect((await activate(secret)).statusCode).toBe(201);
    expect((await activate(secret)).statusCode).toBe(400);
    const employeeSession = (await login(fixture.email, password)).json()
      .accessToken;
    expect(employeeSession).toBeTruthy();
    expect(
      (
        await app.inject({
          method: "GET",
          url: base,
          headers: { authorization: "Bearer " + employeeSession },
        })
      ).statusCode,
    ).toBe(403);
    const sub = await call("POST", "", {
      ...fixture,
      code: "SUB-" + stamp,
      email: "sub-" + stamp + "@example.invalid",
      assignment: { unitId: null, managerId: userId },
    });
    expect(sub.statusCode).toBe(201);
    const subordinate = await db.employee.findUniqueOrThrow({
      where: { id: sub.json().id },
    });
    await db.user.update({
      where: { id: subordinate.userId },
      data: { status: "ACTIVE" },
    });
    expect(
      (
        await call("POST", "/" + id + "/transfer", {
          previousId: history[0].id,
          unitId: null,
          managerId: subordinate.userId,
        })
      ).statusCode,
    ).toBe(400);

    await db.membership.create({ data: { organizationId: otherOrg, userId } });
    const account = (action) => call("POST", "/" + id + "/account", { action });
    expect((await account("suspend")).statusCode).toBe(409);
    await db.membership.deleteMany({
      where: { organizationId: otherOrg, userId },
    });
    const protectedGrant = await db.roleGrant.create({
      data: { organizationId: org, userId, roleId: role.id },
    });
    expect((await account("suspend")).statusCode).toBe(409);
    await db.roleGrant.delete({ where: { id: protectedGrant.id } });
    expect((await account("suspend")).statusCode).toBe(201);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/session",
          headers: { authorization: "Bearer " + employeeSession },
        })
      ).statusCode,
    ).toBe(401);
    expect((await login(fixture.email, password)).statusCode).toBe(401);
    expect((await account("reactivate")).statusCode).toBe(201);
    const oldSession = await app.inject({
      method: "GET",
      url: "/v1/session",
      headers: { authorization: "Bearer " + employeeSession },
    });
    expect(oldSession.statusCode).toBe(401);
    const afterReactivation = await login(fixture.email, password);
    expect(afterReactivation.statusCode).toBe(200);
    expect((await call("GET", "/" + id)).json().status).toBe("ON_LEAVE");
    const employeeIdentity = () =>
      app.inject({
        method: "GET",
        url: "/v1/session",
        headers: {
          authorization: "Bearer " + afterReactivation.json().accessToken,
        },
      });
    expect(
      (await call("PATCH", "/" + id, { ...profile, status: "LEFT" }))
        .statusCode,
    ).toBe(200);
    expect((await employeeIdentity()).statusCode).toBe(401);
    expect((await login(fixture.email, password)).statusCode).toBe(401);
    expect(
      (await call("PATCH", "/" + id, { ...profile, status: "ACTIVE" }))
        .statusCode,
    ).toBe(200);
    expect((await employeeIdentity()).statusCode).toBe(401);
  }, 120_000);

  test("enforces role delegation, explicit subtree scope and live revocation", async () => {
    const {
      rolePermissions,
      organizationPermissions,
    } = require("@insurance/contracts");
    const codes = Object.values(rolePermissions).concat([
      organizationPermissions.unitsRead,
      organizationPermissions.unitsWrite,
    ]);
    for (const code of codes) {
      await db.permission.upsert({
        where: { code },
        update: {},
        create: { code, requiresMfa: false },
      });
      await db.rolePermission.upsert({
        where: {
          roleId_permissionCode: { roleId: role.id, permissionCode: code },
        },
        update: {},
        create: { roleId: role.id, permissionCode: code },
      });
    }
    await db.role.update({ where: { id: role.id }, data: { protected: true } });
    await db.roleGrant.update({
      where: { id: grant.id },
      data: { unitId: null, effectiveUntil: null },
    });

    const root = await db.orgUnit.create({
      data: {
        organizationId: org,
        name: "Governance branch",
        code: "GOV-BR",
        kind: "branch",
      },
    });
    const child = await db.orgUnit.create({
      data: {
        organizationId: org,
        parentId: root.id,
        name: "Governance department",
        code: "GOV-D",
        kind: "department",
      },
    });
    const roleClients = new Map();
    const login = async (address) => {
      if (!roleClients.has(address)) {
        const subnet = parseInt(stamp.slice(0, 2), 16);
        roleClients.set(address, `127.20.${subnet}.${roleClients.size + 1}`);
      }
      const response = await app.inject({
        method: "POST",
        url: "/v1/session",
        remoteAddress: roleClients.get(address),
        payload: { email: address, password },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().accessToken).toEqual(expect.any(String));
      return response.json().accessToken;
    };
    const admin = await login(email);
    const makeUser = async (prefix, organizationId) => {
      const address = prefix + "-" + stamp + "@example.invalid";
      const user = await db.user.create({
        data: { email: address, passwordHash: await hashPassword(password) },
      });
      roleFixtureUsers.push(user.id);
      await db.membership.create({ data: { organizationId, userId: user.id } });
      return { id: user.id, address, token: await login(address) };
    };
    const target = await makeUser("scope-user", org);
    const restricted = await makeUser("scope-delegator", org);
    const foreign = await makeUser("foreign-user", otherOrg);
    const base = "/v1/organizations/" + org;
    const send = (token, method, path, payload) =>
      app.inject({
        method,
        url: path,
        headers: { authorization: "Bearer " + token },
        ...(payload ? { payload } : {}),
      });
    const call = (method, path, payload, token = admin) =>
      send(token, method, base + "/access" + path, payload);
    const draft = {
      code: "scope-reader",
      name: "Scope reader",
      permissions: [organizationPermissions.unitsRead],
    };
    const created = await call("POST", "/roles", draft);
    expect(created.statusCode).toBe(201);
    expect(
      (
        await call("POST", "/roles", {
          ...draft,
          code: "platform-escalation",
          permissions: ["platform.insurance.master.write"],
        })
      ).statusCode,
    ).toBe(403);
    const roleId = created.json().id;
    expect(
      (
        await call("PATCH", "/roles/" + roleId, {
          ...draft,
          name: "Scoped unit reader",
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call("POST", "/roles", {
          ...draft,
          code: "escalate",
          permissions: [rolePermissions.grants],
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await call(
          "POST",
          "/roles",
          { ...draft, code: "unauthorized" },
          target.token,
        )
      ).statusCode,
    ).toBe(403);
    expect((await call("PATCH", "/roles/" + role.id, draft)).statusCode).toBe(
      403,
    );
    expect(
      (await call("POST", "/roles/" + role.id + "/status", { active: false }))
        .statusCode,
    ).toBe(403);
    expect(
      (await call("POST", "/grants/" + grant.id + "/revoke")).statusCode,
    ).toBe(403);
    expect(
      (
        await send(
          admin,
          "GET",
          "/v1/organizations/" + otherOrg + "/access/roles",
        )
      ).statusCode,
    ).toBe(403);
    const assign = (userId, scope, unitId = root.id, token = admin) =>
      call("POST", "/grants", { roleId, userId, scope, unitId }, token);
    expect((await assign(foreign.id, "exact")).statusCode).toBe(400);
    expect((await assign(subject, "exact")).statusCode).toBe(403);
    const exact = await assign(target.id, "exact");
    expect(exact.statusCode).toBe(201);
    expect(
      await db.roleGrant.findUnique({
        where: { id: exact.json().id },
        select: { descendants: true },
      }),
    ).toEqual({ descendants: false });
    const visible = async () => {
      target.token = await login(target.address);
      const response = await send(target.token, "GET", base + "/hierarchy");
      expect(response.statusCode).toBe(200);
      return response.json();
    };
    expect(
      (await send(target.token, "GET", base + "/hierarchy")).statusCode,
    ).toBe(401);
    expect((await visible()).map((row) => row.id)).toEqual([root.id]);
    expect(
      (await call("PATCH", "/roles/" + roleId, { ...draft, permissions: [] }))
        .statusCode,
    ).toBe(200);
    expect(
      (await send(target.token, "GET", base + "/hierarchy")).statusCode,
    ).toBe(401);
    expect((await call("PATCH", "/roles/" + roleId, draft)).statusCode).toBe(
      200,
    );
    expect((await visible()).map((row) => row.id)).toEqual([root.id]);
    const company = await assign(target.id, "company", null);
    expect(company.statusCode).toBe(201);
    expect((await visible()).some((row) => row.id === child.id)).toBe(true);
    expect(
      (await call("POST", "/grants/" + company.json().id + "/revoke"))
        .statusCode,
    ).toBe(201);
    expect((await visible()).map((row) => row.id)).toEqual([root.id]);

    const delegatedRole = await db.role.create({
      data: {
        organizationId: org,
        code: "delegator",
        name: "Limited delegator",
        protected: true,
        permissions: { create: [{ permissionCode: rolePermissions.grants }] },
      },
    });
    await db.roleGrant.create({
      data: {
        organizationId: org,
        roleId: delegatedRole.id,
        userId: restricted.id,
      },
    });
    expect(
      (
        await call(
          "POST",
          "/grants/" + grant.id + "/revoke",
          undefined,
          restricted.token,
        )
      ).statusCode,
    ).toBe(403);
    expect((await assign(restricted.id, "exact")).statusCode).toBe(201);
    restricted.token = await login(restricted.address);
    expect(
      (await assign(target.id, "descendants", root.id, restricted.token))
        .statusCode,
    ).toBe(403);
    expect(
      (await assign(target.id, "exact", child.id, restricted.token)).statusCode,
    ).toBe(403);
    const attempts = await Promise.all([
      assign(target.id, "descendants"),
      assign(target.id, "descendants"),
    ]);
    expect(attempts.map((response) => response.statusCode).sort()).toEqual([
      201, 409,
    ]);
    const subtree = attempts
      .find((response) => response.statusCode === 201)
      .json().id;
    expect((await visible()).map((row) => row.id)).toEqual(
      expect.arrayContaining([root.id, child.id]),
    );
    const inspect = await call(
      "GET",
      "/effective/" + target.id + "?unitId=" + child.id,
    );
    expect(inspect.json().grants).toEqual([
      expect.objectContaining({ id: subtree, descendants: true }),
    ]);
    expect(
      (
        await send(admin, "PATCH", base + "/units/" + child.id, {
          name: child.name,
          code: child.code,
          kind: child.kind,
          parentId: null,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await call("POST", "/roles/" + roleId + "/status", { active: false }))
        .statusCode,
    ).toBe(409);
    expect(
      (await call("POST", "/grants/" + subtree + "/revoke")).statusCode,
    ).toBe(201);
    expect((await visible()).map((row) => row.id)).toEqual([root.id]);
    expect(
      (await call("POST", "/grants/" + exact.json().id + "/revoke")).statusCode,
    ).toBe(201);
    expect(
      (await send(await login(target.address), "GET", base + "/hierarchy"))
        .statusCode,
    ).toBe(403);
    expect((await call("POST", "/grants?userId=" + target.id)).statusCode).toBe(
      400,
    );
    const history = await call(
      "GET",
      "/grants?state=history&userId=" + target.id,
    );
    expect(history.json().items).toHaveLength(3);
    expect(
      (await call("GET", "/audit"))
        .json()
        .items.some((event) => event.action === "roles.grant.revoked"),
    ).toBe(true);
  }, 150_000);

  async function makeInsurerActor(roleId, remoteAddress, steward = false) {
    const id = randomUUID();
    const address = id + "@example.invalid";
    roleFixtureUsers.push(id);
    await db.user.create({
      data: {
        id,
        email: address,
        passwordHash: await hashPassword(password),
        masterStewardGrant: steward
          ? {
              create: { expiresAt: new Date(Date.now() + 60_000) },
            }
          : undefined,
      },
    });
    await db.roleGrant.create({
      data: { userId: id, organizationId: org, roleId },
    });
    const login = await app.inject({
      method: "POST",
      url: "/v1/session",
      payload: { email: address, password },
      remoteAddress,
    });
    expect(login.statusCode).toBe(200);
    const headers = { authorization: "Bearer " + login.json().accessToken };
    const enrollment = await app.inject({
      method: "POST",
      url: "/v1/session/mfa/enrollment",
      headers,
      remoteAddress,
      payload: { password },
    });
    expect(enrollment.statusCode).toBe(200);
    const { id: challengeId, secret } = enrollment.json();
    const confirmed = await app.inject({
      method: "POST",
      url: "/v1/session/mfa/confirm",
      headers,
      remoteAddress,
      payload: { challengeId, code: generateSync({ secret }) },
    });
    expect(confirmed.statusCode).toBe(200);
    return {
      id,
      headers: { authorization: "Bearer " + confirmed.json().accessToken },
    };
  }

  test("manages insurer identity and isolates partnership configuration and audit", async () => {
    const codes = Object.values(insurerPermissions);
    const permissions = await db.permission.findMany({
      where: { code: { in: codes } },
    });
    expect(permissions).toHaveLength(3);
    expect(permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: insurerPermissions.partnershipWrite,
          requiresMfa: true,
        }),
      ]),
    );
    const ids = [];
    const fixtureRoles = [];
    const manager = async (
      organizationId,
      key,
      unitId = null,
      readOnly = false,
    ) => {
      const fixture = await db.role.create({
        data: {
          organizationId,
          code: "insurance-" + key + "-" + stamp,
          name: "Synthetic insurance role",
          permissions: {
            create: (readOnly ? [insurerPermissions.read] : codes).map(
              (permissionCode) => ({ permissionCode }),
            ),
          },
        },
      });
      fixtureRoles.push(fixture.id);
      await db.roleGrant.create({
        data: { organizationId, roleId: fixture.id, userId: subject, unitId },
      });
      return fixture.id;
    };
    const login = await app.inject({
      method: "POST",
      url: "/v1/session",
      payload: { email, password },
      remoteAddress: "127.0.0.2",
    });
    expect(login.statusCode).toBe(200);
    const headers = { authorization: "Bearer " + login.json().accessToken };
    const base = (organizationId) =>
      "/v1/organizations/" + organizationId + "/insurance-companies";
    let steward, partnershipManager;
    const ordinary = (method, url, payload) =>
      app.inject({ method, url, headers, payload, remoteAddress: "127.0.0.2" });
    const call = (method, url, payload) => {
      const scoped = method === "PUT" && url.endsWith("/partnership");
      const actor = scoped
        ? partnershipManager
        : method === "POST" || method === "PATCH"
          ? steward
          : undefined;
      return actor
        ? app.inject({
            method,
            url,
            headers: actor.headers,
            payload,
            remoteAddress: scoped ? "127.0.0.22" : "127.0.0.21",
          })
        : ordinary(method, url, payload);
    };
    const ins = {
      identifier: "SYNTHETIC-" + stamp,
      shortCode: "SY-" + stamp,
      name: "Synthetic Harbor Insurance",
      legalName: "Synthetic Harbor Insurance Company",
      classification: "GENERAL",
      status: "ACTIVE",
    };
    const config = {
      status: "ACTIVE",
      effectiveDate: "2020-01-01",
      expiryDate: "2020-12-31",
      agreementReference: "Fictional agreement",
      internalReference: "Internal fixture",
      contacts: {
        business: { email: "synthetic@example.invalid" },
        technical: {},
        claims: {},
        support: {},
      },
      channels: { b2c: true, posp: false, employeeAssisted: true },
      capabilities: {
        quotation: { primary: "API", alternatives: ["RATE_SHEET", "ASSISTED"] },
        proposal: { primary: "ASSISTED", alternatives: [] },
        payment: { primary: "AUTHORIZED_PROVIDER", alternatives: [] },
        issuance: { primary: "VERIFIED_MANUAL", alternatives: [] },
        servicing: { primary: "ASSISTED", alternatives: [] },
      },
      newSalesEnabled: true,
    };
    try {
      expect(
        (
          await app.inject({
            method: "GET",
            url: base(org),
            remoteAddress: "127.0.0.2",
          })
        ).statusCode,
      ).toBe(401);
      await manager(org, "unit", unit.id);
      expect((await call("GET", base(org))).statusCode).toBe(403);
      await manager(org, "read", null, true);
      expect((await call("POST", base(org), ins)).statusCode).toBe(403);
      const roleId = await manager(org, "write");
      expect((await ordinary("POST", base(org), ins)).statusCode).toBe(403);
      partnershipManager = await makeInsurerActor(roleId, "127.0.0.22");
      expect(
        (
          await app.inject({
            method: "POST",
            url: base(org),
            payload: ins,
            headers: partnershipManager.headers,
            remoteAddress: "127.0.0.22",
          })
        ).statusCode,
      ).toBe(403);
      steward = await makeInsurerActor(roleId, "127.0.0.21", true);
      expect(
        (await call("POST", base(org), { ...ins, identifier: "ß".repeat(64) }))
          .statusCode,
      ).toBe(400);

      const created = await call("POST", base(org), ins);
      expect(created.statusCode).toBe(201);
      const { id } = created.json();
      ids.push(id);
      expect(
        (
          await call("POST", base(org), {
            ...ins,
            identifier: ins.identifier.toLowerCase(),
            shortCode: "OTHER-" + stamp,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call("POST", base(org), {
            ...ins,
            identifier: "OTHER-" + stamp,
          })
        ).statusCode,
      ).toBe(409);
      const url = base(org) + "/" + id;
      const partner = url + "/partnership";
      expect((await ordinary("PUT", partner, config)).statusCode).toBe(403);
      expect(
        (await ordinary("PATCH", url, { ...ins, expectedRevision: 1 }))
          .statusCode,
      ).toBe(403);
      const concurrent = await Promise.all(
        [1, 2].map(() =>
          call("PATCH", url, {
            ...ins,
            expectedRevision: 1,
            name: "Synthetic Harbor General",
          }),
        ),
      );
      expect(concurrent.map((result) => result.statusCode).sort()).toEqual([
        200, 409,
      ]);
      const filtered = (
        await call(
          "GET",
          base(org) +
            "?search=" +
            ins.identifier +
            "&status=ACTIVE&classification=GENERAL&size=1&sort=identifier&direction=desc",
        )
      ).json();
      expect(filtered).toMatchObject({
        items: [{ id, name: "Synthetic Harbor General" }],
        size: 1,
        total: 1,
      });
      expect(
        (await call("PUT", partner, { ...config, expiryDate: "2019-12-31" }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await call("PUT", partner, {
            ...config,
            capabilities: {
              ...config.capabilities,
              issuance: { primary: "RATE_SHEET", alternatives: [] },
            },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("PUT", partner, {
            ...config,
            capabilities: {
              ...config.capabilities,
              quotation: { primary: "API", alternatives: ["API"] },
            },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("PUT", partner, {
            ...config,
            apiKey: "invalid-fixture-secret-field",
          })
        ).statusCode,
      ).toBe(400);
      const saved = await call("PUT", partner, config);
      expect(saved.statusCode).toBe(200);
      const partnershipId = saved.json().id;
      const details = (await call("GET", url)).json();
      expect(details.partnership).toMatchObject({
        id: partnershipId,
        contacts: { business: { email: "synthetic@example.invalid" } },
      });
      expect(details.availability).toMatchObject({
        available: false,
        integrationStatus: "NOT_VERIFIED",
        blockers: expect.arrayContaining([
          "Partnership has expired",
          "Operational verification is pending",
        ]),
      });

      const other = base(otherOrg) + "/" + id;
      expect((await ordinary("GET", "/v1/organizations")).json()).toEqual(
        expect.not.arrayContaining([expect.objectContaining({ id: otherOrg })]),
      );
      expect(
        (
          await ordinary(
            "GET",
            "/v1/organizations/" + otherOrg + "/capabilities",
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await ordinary("GET", base(otherOrg) + "?size=1")).statusCode,
      ).toBe(403);
      expect((await call("GET", other)).statusCode).toBe(403);
      expect((await call("GET", other + "/audit")).statusCode).toBe(403);
      expect(
        (await call("PUT", other + "/partnership", config)).statusCode,
      ).toBe(403);
      await manager(otherOrg, "other", null, true);
      const otherList = (
        await call("GET", base(otherOrg) + "?search=" + ins.identifier)
      ).json();
      expect(otherList).toMatchObject({
        total: 1,
        items: [{ id, partnershipStatus: null }],
      });
      expect((await call("GET", other)).json()).toMatchObject({
        insurer: { id },
        partnership: null,
      });
      expect((await call("GET", other + "/audit")).json().items).toEqual([]);
      expect(
        (await call("PUT", other + "/partnership", config)).statusCode,
      ).toBe(403);

      expect(
        (
          await call("PUT", partner, {
            ...config,
            expectedRevision: 1,
            expiryDate: null,
            status: "INACTIVE",
          })
        ).json().id,
      ).toBe(partnershipId);
      expect(
        (
          await call("PATCH", url, {
            ...ins,
            status: "INACTIVE",
            expectedRevision: 2,
          })
        ).statusCode,
      ).toBe(200);
      const inactive = (await call("GET", url)).json();
      expect(inactive.partnership).toMatchObject({
        id: partnershipId,
        status: "INACTIVE",
        newSalesEnabled: true,
      });
      expect(inactive.availability.blockers).toEqual(
        expect.arrayContaining([
          "Insurer is inactive",
          "Partnership is not active",
        ]),
      );
      await expect(
        db.insuranceCompany.delete({ where: { id } }),
      ).rejects.toMatchObject({ code: "P2003" });
      const audit = (await call("GET", url + "/audit")).json();
      expect(audit.total).toBe(5);
      expect(
        (await call("PUT", partner, { ...config, expectedRevision: 1 }))
          .statusCode,
      ).toBe(409);
      await db.masterStewardGrant.update({
        where: { userId: steward.id },
        data: { expiresAt: new Date(0) },
      });
      expect(
        (await call("PATCH", url, { ...ins, expectedRevision: 3 })).statusCode,
      ).toBe(403);
      await db.masterStewardGrant.update({
        where: { userId: steward.id },
        data: {
          expiresAt: new Date(Date.now() + 60_000),
          revokedAt: new Date(),
        },
      });
      expect(
        (await call("PATCH", url, { ...ins, expectedRevision: 3 })).statusCode,
      ).toBe(403);
      expect(audit.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: "insurance.partnership.updated",
            details: expect.objectContaining({
              partnershipId,
              before: expect.objectContaining({ status: "ACTIVE" }),
              after: expect.objectContaining({ status: "INACTIVE" }),
            }),
          }),
        ]),
      );
    } finally {
      await db.$transaction([
        db.insurerPartnership.deleteMany({ where: { insurerId: { in: ids } } }),
        db.insuranceCompany.deleteMany({ where: { id: { in: ids } } }),
        db.roleGrant.deleteMany({ where: { roleId: { in: fixtureRoles } } }),
        db.rolePermission.deleteMany({
          where: { roleId: { in: fixtureRoles } },
        }),
        db.role.deleteMany({ where: { id: { in: fixtureRoles } } }),
      ]);
    }
  }, 120_000);

  test("versions catalog data and restricts product distribution to the matching partnership", async () => {
    const codes = Object.values(insurerPermissions);
    const roles = [];
    const categories = [];
    let insurerId;
    let productId;
    let foreignInsurer;
    let foreignProduct;
    const suffix = stamp.toUpperCase();
    const root = (id) => "/v1/organizations/" + id + "/insurance-catalog";
    const grantCatalog = async (organizationId, permissions, unitId = null) => {
      const role = await db.role.create({
        data: {
          organizationId,
          code: "catalog-" + roles.length + "-" + stamp,
          name: "Synthetic catalog role",
          permissions: {
            create: permissions.map((permissionCode) => ({ permissionCode })),
          },
        },
      });
      roles.push(role.id);
      await db.roleGrant.create({
        data: { organizationId, roleId: role.id, userId: subject, unitId },
      });
      return role.id;
    };
    const userSession = await app.inject({
      method: "POST",
      url: "/v1/session",
      payload: { email, password },
      remoteAddress: "127.0.0.13",
    });
    expect(userSession.statusCode).toBe(200);
    const headers = {
      authorization: "Bearer " + userSession.json().accessToken,
    };
    let steward, availabilityManager;
    const ordinary = (method, url, payload) =>
      app.inject({
        method,
        url,
        headers,
        payload,
        remoteAddress: "127.0.0.13",
      });
    const call = (method, url, payload) => {
      const scoped = method === "PATCH" && url.endsWith("/availability");
      const actor = scoped
        ? availabilityManager
        : method !== "GET"
          ? steward
          : undefined;
      return actor
        ? app.inject({
            method,
            url,
            headers: actor.headers,
            payload,
            remoteAddress: scoped ? "127.0.0.24" : "127.0.0.23",
          })
        : ordinary(method, url, payload);
    };
    const base = root(org);
    const cat = {
      code: "CAT-" + suffix,
      name: "Synthetic category",
      parentId: null,
    };
    const settings = {
      newSalesEnabled: true,
      channels: { b2c: true, posp: true, employeeAssisted: false },
    };
    try {
      expect(
        (
          await app.inject({
            method: "GET",
            url: base + "/products",
            remoteAddress: "127.0.0.13",
          })
        ).statusCode,
      ).toBe(401);
      await grantCatalog(org, codes, unit.id);
      expect((await call("GET", base + "/products")).statusCode).toBe(403);
      const roleId = await grantCatalog(org, codes);
      expect(
        (await ordinary("POST", base + "/categories", cat)).statusCode,
      ).toBe(403);
      steward = await makeInsurerActor(roleId, "127.0.0.23", true);
      availabilityManager = await makeInsurerActor(roleId, "127.0.0.24");
      const added = await call("POST", base + "/categories", cat);
      expect(added.statusCode).toBe(201);
      const parent = added.json().id;
      categories.push(parent);
      const sub = { ...cat, code: "SUB-" + suffix, parentId: parent };
      const childResponse = await call("POST", base + "/categories", sub);
      expect(childResponse.statusCode).toBe(201);
      const child = childResponse.json().id;
      categories.push(child);
      expect(
        (
          await call("PATCH", base + "/categories/" + parent, {
            ...cat,
            expectedRevision: 1,
            parentId: parent,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("PATCH", base + "/categories/" + parent, {
            ...cat,
            expectedRevision: 1,
            parentId: child,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("POST", base + "/categories", {
            ...cat,
            code: "DEPTH-" + suffix,
            parentId: child,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("POST", base + "/categories", {
            ...cat,
            code: cat.code.toLowerCase(),
          })
        ).statusCode,
      ).toBe(409);

      const insurer = await db.insuranceCompany.create({
        data: {
          identifier: "CATINS-" + suffix,
          shortCode: "CI-" + suffix,
          name: "Synthetic catalog insurer",
          legalName: "Synthetic catalog insurer",
          classification: "GENERAL",
          status: "ACTIVE",
        },
      });
      insurerId = insurer.id;
      const input = {
        code: "PROD-" + suffix,
        externalCode: "MOCK-EXT",
        name: "Synthetic catalog product",
        insurerId,
        categoryId: child,
        classification: "Synthetic coverage",
        status: "PUBLISHED",
        effectiveDate: "2020-01-01",
        expiryDate: "2020-12-31",
      };
      expect(
        (
          await call("POST", base + "/products", {
            ...input,
            expiryDate: "2019-01-01",
          })
        ).statusCode,
      ).toBe(400);
      const created = await call("POST", base + "/products", input);
      expect(created.statusCode).toBe(201);
      productId = created.json().id;
      expect(
        (
          await call("POST", base + "/products", {
            ...input,
            externalCode: "OTHER",
            code: input.code.toLowerCase(),
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call("POST", base + "/products", {
            ...input,
            code: "OTHER",
            externalCode: "mock-ext",
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call(
            "GET",
            base +
              "/products?categoryId=" +
              parent +
              "&search=" +
              input.code +
              "&size=1",
          )
        ).json(),
      ).toMatchObject({ total: 1, items: [{ id: productId }] });
      const detail = base + "/products/" + productId;
      const planInput = {
        code: "BASE",
        name: "Synthetic base",
        parentId: null,
        active: true,
        expectedRevision: 1,
      };
      const plan = await call("POST", detail + "/plans", planInput);
      expect(plan.statusCode).toBe(201);
      expect(
        (
          await call("POST", detail + "/plans", {
            ...planInput,
            code: "base",
            expectedRevision: 2,
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call("POST", detail + "/plans", {
            ...planInput,
            expectedRevision: 2,
            code: "VAR",
            parentId: plan.json().id,
          })
        ).statusCode,
      ).toBe(201);
      expect(
        (
          await call("PATCH", detail, {
            ...input,
            status: "DISCONTINUED",
            expectedRevision: 3,
          })
        ).statusCode,
      ).toBe(200);
      const history = (await call("GET", detail + "/versions")).json();
      expect(history.items.map((version) => version.version)).toEqual([
        4, 3, 2, 1,
      ]);
      expect(history.items[0].snapshot.plans).toHaveLength(2);
      expect(history.items[3].snapshot).toMatchObject({
        status: "PUBLISHED",
        plans: [],
      });
      expect(
        (await ordinary("PATCH", detail, { ...input, expectedRevision: 4 }))
          .statusCode,
      ).toBe(403);
      expect(
        (await call("PATCH", detail, { ...input, expectedRevision: 3 }))
          .statusCode,
      ).toBe(409);
      expect(
        (await ordinary("PATCH", detail + "/availability", settings))
          .statusCode,
      ).toBe(403);
      expect(
        (await call("PATCH", detail + "/availability", settings)).statusCode,
      ).toBe(400);
      const modes = Object.fromEntries(
        ["quotation", "proposal", "payment", "issuance", "servicing"].map(
          (key) => [key, { primary: "UNAVAILABLE", alternatives: [] }],
        ),
      );
      const partnership = await db.insurerPartnership.create({
        data: {
          organizationId: org,
          insurerId,
          status: "INACTIVE",
          effectiveDate: new Date("2020-01-01"),
          expiryDate: new Date("2020-12-31"),
          contacts: {},
          channels: { b2c: true },
          capabilities: modes,
        },
      });
      foreignInsurer = (
        await db.insuranceCompany.create({
          data: {
            identifier: "SECOND-" + suffix,
            shortCode: "SECOND-" + suffix,
            name: "Second synthetic insurer",
            legalName: "Second synthetic insurer",
            classification: "GENERAL",
          },
        })
      ).id;
      foreignProduct = (
        await db.insuranceProduct.create({
          data: {
            code: "SECOND",
            name: "Second synthetic product",
            insurerId: foreignInsurer,
            categoryId: child,
            effectiveDate: new Date("2020-01-01"),
          },
        })
      ).id;
      await expect(
        db.insurancePlan.create({
          data: {
            productId: foreignProduct,
            parentId: plan.json().id,
            code: "INVALID",
            name: "Invalid fixture variant",
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
      await expect(
        db.productAvailability.create({
          data: {
            productId: foreignProduct,
            insurerId: foreignInsurer,
            partnershipId: partnership.id,
            channels: {},
          },
        }),
      ).rejects.toMatchObject({ code: "P2003" });
      const foreignDetail = root(otherOrg) + "/products/" + productId;
      expect(
        (await call("PATCH", foreignDetail, { ...input, expectedRevision: 4 }))
          .statusCode,
      ).toBe(403);
      expect(
        (await call("PATCH", detail + "/availability", settings)).statusCode,
      ).toBe(200);
      expect((await call("GET", detail)).json()).toMatchObject({
        configuration: settings,
        sales: {
          available: false,
          configuredChannels: ["b2c"],
          blockers: expect.arrayContaining([
            "Product has expired",
            "Product is not published",
            "Partnership is not active",
            "Partnership has expired",
            "Product operational verification is pending",
          ]),
        },
      });
      const other = root(otherOrg) + "/products/" + productId;
      expect((await call("GET", other)).statusCode).toBe(403);
      await grantCatalog(otherOrg, [insurerPermissions.read]);
      expect((await call("GET", other)).json()).toMatchObject({
        configuration: null,
        partnershipStatus: null,
        sales: { available: false },
      });
      expect((await call("GET", other + "/audit")).json().total).toBe(0);
      expect(
        (await call("PATCH", other + "/availability", settings)).statusCode,
      ).toBe(403);
      expect((await call("GET", detail + "/audit")).json().total).toBe(5);
      await db.user.update({
        where: { id: steward.id },
        data: { status: "DISABLED" },
      });
      expect(
        (await call("PATCH", detail, { ...input, expectedRevision: 4 }))
          .statusCode,
      ).toBe(401);
      await expect(
        db.insuranceProduct.delete({ where: { id: productId } }),
      ).rejects.toMatchObject({ code: "P2003" });
    } finally {
      if (foreignProduct)
        await db.insuranceProduct.delete({ where: { id: foreignProduct } });
      if (foreignInsurer)
        await db.insuranceCompany.delete({ where: { id: foreignInsurer } });
      if (productId) {
        await db.productAvailability.deleteMany({ where: { productId } });
        await db.productVersion.deleteMany({ where: { productId } });
        await db.insurancePlan.deleteMany({
          where: { productId, parentId: { not: null } },
        });
        await db.insurancePlan.deleteMany({ where: { productId } });
        await db.insuranceProduct.delete({ where: { id: productId } });
      }
      if (insurerId) {
        await db.insurerPartnership.deleteMany({ where: { insurerId } });
        await db.insuranceCompany.delete({ where: { id: insurerId } });
      }
      for (const id of categories.reverse())
        await db.insuranceCategory.delete({ where: { id } });
      await db.$transaction([
        db.roleGrant.deleteMany({ where: { roleId: { in: roles } } }),
        db.rolePermission.deleteMany({ where: { roleId: { in: roles } } }),
        db.role.deleteMany({ where: { id: { in: roles } } }),
      ]);
    }
  }, 120000);
});
