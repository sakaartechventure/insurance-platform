// Resumes the dedicated synthetic CRM workspace in the local MOCK database.
// Configuration and CRM mutations use the normal API with separate, short-lived
// provisioning identities. Running this script never changes the demo password.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { generateSync } from "otplib";

const settings = {
  ...parseEnv(readFileSync(new URL("../.env", import.meta.url), "utf8")),
  ...process.env,
};
// Provide .env values to Prisma and the in-process API without overriding real
// process environment (equivalent to node --env-file).
for (const [name, value] of Object.entries(settings)) {
  if (process.env[name] === undefined) process.env[name] = value;
}
const requireFromApi = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const { PrismaClient } = requireFromApi("@insurance/database");
const { createApi } = requireFromApi("./dist/application");
const { crmPermissions, configurationPermissions, mandatoryField } =
  requireFromApi("@insurance/contracts");
const { hashPassword } = requireFromApi("./dist/auth/credentials");

const pipeline = {
  initial: "new",
  stages: [
    { key: "new", label: "New", next: ["contacted", "lost"], lost: false },
    {
      key: "contacted",
      label: "Contacted",
      next: ["qualified", "lost"],
      lost: false,
    },
    { key: "qualified", label: "Qualified", next: ["lost"], lost: false },
    { key: "lost", label: "Lost", next: ["new"], lost: true },
  ],
  lostReasons: [
    { key: "no_response", label: "No response" },
    { key: "declined", label: "Customer declined" },
  ],
};

function form(label = "Synthetic cover intake") {
  return {
    fields: [
      mandatoryField,
      {
        ...mandatoryField,
        key: "existing_cover",
        label: "Existing cover",
        help: "Select Yes if the synthetic customer already has cover.",
        required: false,
        mask: false,
      },
      {
        ...mandatoryField,
        key: "private_marker",
        label: "Restricted fixture flag",
        required: false,
        classification: "RESTRICTED",
        read: "protected",
        write: "protected",
      },
    ],
    forms: [
      {
        key: "cover_intake",
        label,
        retired: false,
        steps: [
          {
            label: "Intake",
            groups: [
              {
                label: "Details",
                fields: [
                  { field: "synthetic_confirmation" },
                  { field: "existing_cover" },
                  { field: "private_marker" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

const privacyPayload = {
  notice:
    "Synthetic insurance outreach is optional. You may withdraw consent at any time.",
  retentionPolicy: "crm-synthetic",
};

const database = new URL(settings.DATABASE_URL);
if (
  settings.NODE_ENV !== "development" ||
  settings.PROVIDER_ENVIRONMENT !== "MOCK" ||
  !["localhost", "127.0.0.1"].includes(database.hostname) ||
  database.pathname !== "/insurance_dev" ||
  settings.API_HOST !== "127.0.0.1" ||
  settings.API_PORT !== "4000"
) {
  throw new Error(
    "Unified demo provisioning requires a local development MOCK API and database",
  );
}

const demoEmail = settings.CRM_DEMO_EMAIL;
const key = process.env.CRM_DEMO_FIXTURE_KEY ?? "d30f0ab1";
if (!/^[a-f0-9]{8}$/.test(key))
  throw new Error("CRM_DEMO_FIXTURE_KEY must be 8 hex characters");

if (!demoEmail?.endsWith("@example.invalid"))
  throw new Error("Expected a synthetic demo email");

const db = new PrismaClient();
const fixtureActors = {
  "config-maker": [
    configurationPermissions.read,
    configurationPermissions.draft,
  ],
  "config-reviewer": [
    configurationPermissions.read,
    configurationPermissions.govern,
  ],
  "crm-seeder": Object.values(crmPermissions),
};

function actorEmail(title) {
  return "crm-demo-" + title + "-" + key + "@example.invalid";
}

async function ensureMembership(organizationId, userId, unitId) {
  const now = new Date();
  const existing = await db.membership.findFirst({
    where: {
      organizationId,
      userId,
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
    },
  });
  if (existing?.unitId === unitId) return;
  if (existing)
    throw new Error(
      "The fixture account already has a different active membership",
    );
  await db.membership.create({ data: { organizationId, userId, unitId } });
}

async function ensureRole(organizationId, code, name, permissions) {
  const role = await db.role.upsert({
    where: { organizationId_code: { organizationId, code } },
    update: {},
    create: { organizationId, code, name },
  });
  await db.rolePermission.createMany({
    data: permissions.map((permissionCode) => ({
      roleId: role.id,
      permissionCode,
    })),
    skipDuplicates: true,
  });
  return role;
}

async function ensureGrant(organizationId, userId, roleId, expiresAt = null) {
  const now = new Date();
  const existing = await db.roleGrant.findFirst({
    where: {
      organizationId,
      userId,
      roleId,
      unitId: null,
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
    },
  });
  if (!existing)
    await db.roleGrant.create({
      data: { organizationId, userId, roleId, effectiveUntil: expiresAt },
    });
}

async function cleanup(org) {
  const fixtures = await db.user.findMany({
    where: {
      email: { in: Object.keys(fixtureActors).map(actorEmail) },
      employee: {
        organizationId: org.id,
        designation: "CRM demo provisioning",
      },
    },
    select: { id: true, email: true },
  });
  const byUser = { userId: { in: fixtures.map(({ id }) => id) } };
  const now = new Date();
  await db.$transaction([
    db.mfaChallenge.deleteMany({ where: { session: byUser } }),
    db.session.updateMany({
      where: { ...byUser, revokedAt: null },
      data: { revokedAt: now },
    }),
    db.recoveryCode.deleteMany({ where: byUser }),
    db.authenticator.deleteMany({ where: byUser }),
    db.user.updateMany({
      where: { id: byUser.userId, passwordHash: { not: null } },
      data: { passwordHash: null },
    }),
    ...fixtures.map(({ id, email }) =>
      db.roleGrant.updateMany({
        where: {
          organizationId: org.id,
          userId: id,
          role: {
            code: Object.keys(fixtureActors).find(
              (title) => actorEmail(title) === email,
            ),
          },
          OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
        },
        data: { effectiveUntil: now },
      }),
    ),
  ]);
}

async function requireOne(model, where, label) {
  const matches = await model.findMany({ where, take: 2 });
  if (matches.length > 1) throw new Error("Ambiguous fixture: " + label);
  return matches[0];
}

async function provision() {
  const demo = await db.user.findUniqueOrThrow({
    where: { email: demoEmail },
    include: { employee: true },
  });
  if (demo.status !== "ACTIVE" || !demo.passwordHash)
    throw new Error("The existing demo account must be active with a password");

  const org = await db.organization.upsert({
    where: { code: "h3-" + key },
    update: {},
    create: { code: "h3-" + key, name: "Synthetic Distribution" },
  });
  if (org.name !== "Synthetic Distribution" || !org.active)
    throw new Error(
      "Expected the active Synthetic Distribution fixture organization",
    );
  if (demo.employee && demo.employee.organizationId !== org.id)
    throw new Error(
      "The existing employee profile belongs to another organization",
    );

  await cleanup(org);
  let app;
  try {
    const north = await db.orgUnit.upsert({
      where: { organizationId_code: { organizationId: org.id, code: "NORTH" } },
      update: {},
      create: {
        organizationId: org.id,
        code: "NORTH",
        name: "North Branch",
        kind: "BRANCH",
      },
    });
    const categoryCode = "CRM-" + key.toUpperCase();
    const category = await db.insuranceCategory.upsert({
      where: { code: categoryCode },
      update: {},
      create: { code: categoryCode, name: "Synthetic Motor" },
    });
    const demoRole = await ensureRole(
      org.id,
      "crm-demo-administrator",
      "CRM demo administrator",
      [
        crmPermissions.records,
        crmPermissions.assigned,
        crmPermissions.representative,
        crmPermissions.write,
      ],
    );
    await db.employee.upsert({
      where: { userId: demo.id },
      update: {},
      create: {
        organizationId: org.id,
        userId: demo.id,
        code: "DEMO-ADMIN",
        firstName: "Synthetic",
        lastName: "Demo Admin",
        designation: "Unified local demo administrator",
        joinedOn: new Date("2026-01-01"),
      },
    });
    await ensureMembership(org.id, demo.id, north.id);
    await ensureGrant(org.id, demo.id, demoRole.id);

    async function call(actor, method, url, payload, expected) {
      if (!app) {
        ({ app } = await createApi());
        await app.init();
      }
      const response = await app.inject({
        method,
        url,
        payload,
        remoteAddress: actor.ip,
        headers: actor.token ? { authorization: "Bearer " + actor.token } : {},
      });
      if (response.statusCode !== expected) {
        // Never log request bodies or authentication responses.
        const detail =
          !url.startsWith("/v1/session") && response.body
            ? " " + response.body
            : "";
        throw new Error(
          method +
            " " +
            url +
            " expected " +
            expected +
            ", received " +
            response.statusCode +
            detail,
        );
      }
      return response.body ? response.json() : undefined;
    }

    const actors = new Map();
    async function actor(title) {
      if (actors.has(title)) return actors.get(title);
      const email = actorEmail(title);
      let user = await db.user.findUnique({
        where: { email },
        include: { employee: true },
      });
      if (
        user &&
        (user.employee?.organizationId !== org.id ||
          user.employee?.designation !== "CRM demo provisioning" ||
          user.status !== "ACTIVE")
      )
        throw new Error("Unexpected provisioning identity: " + email);
      if (!user) {
        user = await db.user.create({
          data: {
            email,
            employee: {
              create: {
                organizationId: org.id,
                code: title.toUpperCase(),
                firstName: "Synthetic",
                lastName: title,
                designation: "CRM demo provisioning",
                joinedOn: new Date("2026-01-01"),
              },
            },
          },
        });
      }
      await ensureMembership(org.id, user.id, north.id);
      const role = await ensureRole(
        org.id,
        title,
        "Synthetic " + title,
        fixtureActors[title],
      );
      await ensureGrant(
        org.id,
        user.id,
        role.id,
        new Date(Date.now() + 10 * 60_000),
      );
      const password = randomBytes(24).toString("base64url");
      await db.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(password) },
      });
      const identity = {
        id: user.id,
        ip:
          "127.90." +
          parseInt(key.slice(0, 2), 16) +
          "." +
          (Object.keys(fixtureActors).indexOf(title) + 1),
      };
      const session = await call(
        identity,
        "POST",
        "/v1/session",
        { email, password },
        200,
      );
      identity.token = session.accessToken;
      if (title !== "config-maker") {
        const enrollment = await call(
          identity,
          "POST",
          "/v1/session/mfa/enrollment",
          { password },
          200,
        );
        const verified = await call(
          identity,
          "POST",
          "/v1/session/mfa/confirm",
          {
            challengeId: enrollment.id,
            code: generateSync({ secret: enrollment.secret }),
          },
          200,
        );
        identity.token = verified.accessToken;
      }
      actors.set(title, identity);
      return identity;
    }

    async function publish(family, subject, payload) {
      const config = {
        organizationId: org.id,
        scope: "ORGANIZATION",
        family,
        subject,
      };
      const published = await db.configurationVersion.findFirst({
        where: { configuration: config, state: "PUBLISHED" },
        orderBy: [{ activatedFrom: "desc" }, { createdAt: "desc" }],
      });
      if (published) return published.id;

      const maker = await actor("config-maker");
      const base =
        "/v1/organizations/" +
        org.id +
        "/business-configuration/ORGANIZATION/" +
        family +
        "/" +
        subject +
        "/versions";
      let version = await requireOne(
        db.configurationVersion,
        {
          configuration: config,
          makerId: maker.id,
          reason: "Synthetic CRM demo",
          state: { in: ["DRAFT", "SUBMITTED", "APPROVED"] },
        },
        family,
      );
      if (!version)
        version = await call(
          maker,
          "POST",
          base,
          {
            payload,
            replacesVersionId: null,
            effectiveFrom: null,
            expiresAt: null,
            reason: "Synthetic CRM demo",
          },
          201,
        );
      const act = (identity, action) =>
        call(
          identity,
          "POST",
          base + "/" + version.id + "/" + action,
          {
            digest: version.digest,
            expectedRevision: version.revision,
            reason: "SYNTHETIC_VERIFICATION",
          },
          201,
        );
      if (version.state === "DRAFT") version = await act(maker, "submit");
      const reviewer = await actor("config-reviewer");
      if (version.state === "SUBMITTED")
        version = await act(reviewer, "approve");
      return (await act(reviewer, "publish")).id;
    }

    const formVersionId = await publish("dynamic-forms", "workspace", form());
    await publish("crm-pipeline", "employee-sales", pipeline);
    await publish("privacy-policy", "synthetic-foundation", privacyPayload);

    const scope = { organizationId: org.id };
    const path = "/v1/crm/" + org.id;
    const crm = async (method, route, payload, status = 201) =>
      call(await actor("crm-seeder"), method, path + route, payload, status);

    async function party(name, type, status, contacts = [], addresses = []) {
      return (
        (await requireOne(db.crmParty, { ...scope, name }, name)) ??
        (await crm("POST", "/customers", {
          name,
          type,
          status,
          unitId: north.id,
          contacts,
          addresses,
        }))
      );
    }

    const avery = await party(
      "Synthetic Avery",
      "INDIVIDUAL",
      "ACTIVE",
      [
        { kind: "EMAIL", value: "synthetic101@example.invalid" },
        { kind: "PHONE", value: "+1 202 555 0101" },
      ],
      ["SYNTHETIC-102"],
    );
    const bluewater = await party(
      "Synthetic Bluewater Ltd",
      "CORPORATE",
      "ACTIVE",
      [{ kind: "EMAIL", value: "synthetic102@example.invalid" }],
    );
    const morgan = await party("Synthetic Morgan", "INDIVIDUAL", "ACTIVE");
    const zara = await party("Synthetic Zara Khan", "INDIVIDUAL", "PROSPECT", [
      { kind: "EMAIL", value: "synthetic103@example.invalid" },
    ]);
    const household = await db.crmRelationship.findFirst({
      where: {
        ...scope,
        partyId: avery.id,
        relatedPartyId: morgan.id,
        kind: "HOUSEHOLD",
      },
    });
    if (!household)
      await crm("POST", "/customers/" + avery.id + "/actions", {
        action: "relationship",
        relatedPartyId: morgan.id,
        kind: "HOUSEHOLD",
        validFrom: "2026-12-14T00:00:00.000Z",
      });

    async function enquiry(customerId, campaignRef, input, existingCover) {
      return (
        (await requireOne(
          db.crmWork,
          {
            ...scope,
            customerId,
            campaignRef,
            categoryId: category.id,
            kind: "ENQUIRY",
          },
          "enquiry for " + customerId,
        )) ??
        (await crm("POST", "/enquiries", {
          customerId,
          categoryId: category.id,
          campaignRef,
          referralRef: null,
          unitId: north.id,
          form: { key: "cover_intake", versionId: formVersionId },
          responses: {
            values: {
              synthetic_confirmation: true,
              existing_cover: existingCover,
            },
          },
          ...input,
        }))
      );
    }

    async function convert(record) {
      const existing = await db.crmWork.findUnique({
        where: { organizationId_enquiryId: { ...scope, enquiryId: record.id } },
      });
      if (existing) return existing.id;
      const current = await crm(
        "GET",
        "/enquiries/" + record.id,
        undefined,
        200,
      );
      const { id } = await crm("POST", "/enquiries/" + record.id + "/actions", {
        action: "convert",
        revision: current.revision,
      });
      if (!id) throw new Error("Conversion did not return a lead ID");
      return id;
    }

    async function assign(id) {
      const saved = await db.crmWork.findUniqueOrThrow({
        where: { organizationId_id: { ...scope, id } },
      });
      if (saved.ownerId === demo.id && saved.unitId === north.id) return;
      if (saved.ownerId !== (await actor("crm-seeder")).id)
        throw new Error("A fixture lead already has a different owner: " + id);
      const route = "/leads/" + id;
      const current = await crm("GET", route, undefined, 200);
      await crm("POST", route + "/actions", {
        action: "assign",
        revision: current.revision,
        unitId: north.id,
        ownerId: demo.id,
      });
    }

    async function task(workId, label, dueAt) {
      const existing = await db.crmTask.findFirst({
        where: { ...scope, workId, label },
      });
      if (!existing)
        await crm("POST", "/leads/" + workId + "/actions", {
          action: "task",
          label,
          dueAt,
        });
    }

    const averyLead = await convert(
      await enquiry(
        avery.id,
        "SYNTHETIC-301",
        {
          requirement: "New cover",
          source: "EMPLOYEE",
          channel: "IN_PERSON",
          priority: "NORMAL",
          state: "OPEN",
        },
        true,
      ),
    );
    if (
      !(await db.crmActivity.findFirst({
        where: { ...scope, workId: averyLead, action: "contact-reached" },
      }))
    )
      await crm("POST", "/leads/" + averyLead + "/actions", {
        action: "contact-attempt",
        result: "REACHED",
      });
    await task(averyLead, "Follow up", "2026-12-18T05:30:00.000Z");

    const bluewaterLead = await convert(
      await enquiry(
        bluewater.id,
        "SYNTHETIC-301",
        {
          requirement: "Renewal enquiry",
          source: "EMPLOYEE",
          channel: "IN_PERSON",
          priority: "NORMAL",
          state: "OPEN",
        },
        false,
      ),
    );
    const bluewaterDetail = await db.crmWork.findUniqueOrThrow({
      where: { id: bluewaterLead },
    });
    if (
      bluewaterDetail.stage === "new" &&
      !(await db.crmActivity.findFirst({
        where: { ...scope, workId: bluewaterLead, action: "stage-changed" },
      }))
    ) {
      const detail = await crm(
        "GET",
        "/leads/" + bluewaterLead,
        undefined,
        200,
      );
      await crm("POST", "/leads/" + bluewaterLead + "/actions", {
        action: "stage",
        stage: "contacted",
        revision: detail.revision,
      });
    }
    await task(
      bluewaterLead,
      "Review missing details",
      "2026-12-21T05:30:00.000Z",
    );

    await enquiry(
      zara.id,
      null,
      {
        requirement: null,
        source: "OFFLINE",
        channel: "PHONE",
        priority: "LOW",
        state: "DRAFT",
      },
      false,
    );

    await assign(averyLead);
    await assign(bluewaterLead);

    const [customers, enquiries, leads, openTasks] = await Promise.all([
      db.crmParty.count({ where: scope }),
      db.crmWork.count({ where: { ...scope, kind: "ENQUIRY" } }),
      db.crmWork.count({ where: { ...scope, kind: "LEAD" } }),
      db.crmTask.count({ where: { ...scope, completedAt: null } }),
    ]);
    console.log(
      JSON.stringify({
        organization: org.name,
        demoEmail,
        customers,
        enquiries,
        leads,
        openTasks,
      }),
    );
  } finally {
    try {
      await cleanup(org);
    } finally {
      await app?.close();
    }
  }
}

// Serialize cooperating provisioning runs without holding CRM's organization lock.
try {
  await db.$transaction(
    async (lock) => {
      const [{ acquired }] =
        await lock.$queryRaw`SELECT pg_try_advisory_xact_lock(hashtext(${"crm-demo:" + key})) AS acquired`;
      if (!acquired)
        throw new Error("Another provisioning run is active for this fixture");
      await provision();
    },
    { timeout: 120_000 },
  );
} catch (error) {
  console.error("CRM demo provisioning failed: " + error.message);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
