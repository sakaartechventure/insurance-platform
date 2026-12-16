const { createCipheriv, randomBytes, randomUUID } = require("node:crypto");
const { createApi } = require("../dist/application");
const {
  createSessionToken,
  hashPassword,
  sessionDigest,
} = require("../dist/auth/credentials");
const { PrismaClient } = require("@insurance/database");
const {
  configurationPermissions,
  crmPermissions,
  mandatoryField,
} = require("@insurance/contracts");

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

const form = (label = "Synthetic cover intake") => ({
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
});

function ensureLocal() {
  const url = new URL(process.env.DATABASE_URL);
  if (
    !["test", "development"].includes(process.env.NODE_ENV) ||
    process.env.PROVIDER_ENVIRONMENT !== "MOCK" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !["/insurance_dev", "/insurance_test"].includes(url.pathname)
  )
    throw new Error("CRM fixtures require a local synthetic MOCK database");
}

async function createCrmFixture({
  password,
  secret,
  otherSecret,
  seed = false,
} = {}) {
  ensureLocal();
  const db = new PrismaClient();
  const { app } = await createApi();
  await app.init();
  const key = randomUUID().slice(0, 8);
  const organizations = [];
  const users = [];
  const fixture = { app, db, key, pipeline, organizations, users };
  let category;

  function encrypted(secret, userId) {
    if (!secret) return "synthetic-session-assurance";
    const nonce = randomBytes(12);
    const key = Buffer.from(process.env.MFA_ENCRYPTION_KEY ?? "", "hex");
    if (key.length !== 32)
      throw new Error(
        "Browser fixture requires the configured MFA encryption key",
      );
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(userId));
    const payload = Buffer.concat([
      cipher.update(secret, "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), payload]).toString(
      "base64url",
    );
  }

  async function tenant(code, name) {
    const result = await db.organization.create({
      data: { code: "h3-" + code, name },
    });
    organizations.push(result.id);
    return result;
  }

  async function actor(
    organization,
    title,
    codes,
    { unitId = null, grantUnit = null, assured = false, secret } = {},
  ) {
    const email = "e3-" + title + "-" + key + "@example.invalid";
    const user = await db.user.create({
      data: { email, passwordHash: password && (await hashPassword(password)) },
    });
    users.push(user.id);
    await db.employee.create({
      data: {
        organizationId: organization.id,
        userId: user.id,
        code: title.toUpperCase(),
        firstName: "Synthetic",
        lastName: title[0].toUpperCase() + title.slice(1),
        designation: "CRM fixture",
        joinedOn: new Date("2026-01-01"),
      },
    });
    await db.membership.create({
      data: { organizationId: organization.id, userId: user.id, unitId },
    });
    const role = await db.role.create({
      data: {
        organizationId: organization.id,
        code: title,
        name: "Synthetic " + title,
        permissions: {
          create: codes.map((permissionCode) => ({ permissionCode })),
        },
      },
    });
    const grant = await db.roleGrant.create({
      data: {
        organizationId: organization.id,
        userId: user.id,
        roleId: role.id,
        unitId: grantUnit,
      },
    });
    const token = createSessionToken();
    const factor =
      assured &&
      (await db.authenticator.create({
        data: {
          userId: user.id,
          encryptedSecret: encrypted(secret, user.id),
          lastCounter: 0,
        },
      }));
    const session = await db.session.create({
      data: {
        userId: user.id,
        tokenDigest: sessionDigest(token),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaFactorId: factor ? factor.id : null,
        mfaVerifiedAt: factor ? new Date() : null,
      },
    });
    return {
      ...user,
      token,
      roleId: role.id,
      grantId: grant.id,
      sessionId: session.id,
      email,
      ip: "127.89." + (parseInt(key.slice(0, 2), 16) || 1) + "." + users.length,
    };
  }

  async function call(who, method, path, payload, status, raw = false) {
    const response = await app.inject({
      method,
      url: path,
      payload,
      remoteAddress: who?.ip ?? "127.0.0.2",
      headers: who?.token
        ? { authorization: "Bearer " + who.token }
        : (who?.headers ?? {}),
    });
    const result = response.body ? response.json() : undefined;
    if (status !== undefined && response.statusCode !== status) {
      throw new Error(
        method +
          " " +
          path +
          " expected " +
          status +
          " received " +
          response.statusCode +
          " " +
          JSON.stringify(result),
      );
    }
    return raw
      ? response
      : status === undefined
        ? { status: response.statusCode, result }
        : result;
  }

  async function publish(family, subject, payload, replacesVersionId = null) {
    const path =
      "/v1/organizations/" +
      fixture.org.id +
      "/business-configuration/ORGANIZATION/" +
      family +
      "/" +
      subject +
      "/versions";
    const draft = await call(
      fixture.manager,
      "POST",
      path,
      {
        payload,
        replacesVersionId,
        effectiveFrom: null,
        expiresAt: null,
        reason: "Synthetic CRM fixture",
      },
      201,
    );
    const act = (actor, record, action, status = 201) =>
      call(
        actor,
        "POST",
        path + "/" + record.id + "/" + action,
        {
          digest: record.digest,
          expectedRevision: record.revision,
          reason: "SYNTHETIC_VERIFICATION",
        },
        status,
      );
    const submitted = await act(fixture.manager, draft, "submit");
    await act(fixture.manager, submitted, "approve", 403);
    const approved = await act(fixture.reviewer, submitted, "approve");
    return act(fixture.reviewer, approved, "publish");
  }

  async function close({ cleanup = false } = {}) {
    try {
      await app.close();
      if (cleanup) {
        const where = { organizationId: { in: organizations } };
        const byUser = { userId: { in: users } };
        await db.$transaction([
          db.crmRoutingDecision.deleteMany({ where }),
          db.crmRoutingCursor.deleteMany({ where }),
          db.crmAutomationEvent.deleteMany({ where }),
          db.crmSla.deleteMany({ where }),
          db.crmNotification.deleteMany({ where }),
          db.crmApprovalEvent.deleteMany({ where }),
          db.crmQueueTaskEvent.deleteMany({ where }),
          db.crmExceptionEvent.deleteMany({ where }),
          db.crmApproval.deleteMany({ where }),
          db.crmQueueTask.deleteMany({ where }),
          db.crmException.deleteMany({ where }),
          db.crmConsent.deleteMany({ where }),
          db.crmActivity.deleteMany({ where }),
          db.crmTask.deleteMany({ where }),
          db.crmDuplicate.deleteMany({ where }),
          db.crmRelationship.deleteMany({ where }),
          db.crmReference.deleteMany({ where }),
          db.crmWork.deleteMany({ where: { ...where, kind: "LEAD" } }),
          db.crmWork.deleteMany({ where }),
          db.crmParty.deleteMany({ where }),
          db.auditEvent.deleteMany({
            where: { OR: [where, { actorId: { in: users } }] },
          }),
          db.configurationVersion.deleteMany({
            where: { configuration: where },
          }),
          db.businessConfiguration.deleteMany({ where }),
          db.roleGrant.deleteMany({ where }),
          db.role.deleteMany({ where }),
          db.membership.deleteMany({ where }),
          db.employee.deleteMany({ where }),
          db.orgUnit.deleteMany({ where }),
          db.mfaChallenge.deleteMany({ where: { session: { ...byUser } } }),
          db.session.deleteMany({ where: byUser }),
          db.authenticator.deleteMany({ where: byUser }),
          db.user.deleteMany({ where: { id: { in: users } } }),
          db.organization.deleteMany({ where: { id: { in: organizations } } }),
          ...(category
            ? [db.insuranceCategory.delete({ where: { id: category.id } })]
            : []),
        ]);
      }
    } finally {
      await db.$disconnect();
    }
  }

  Object.assign(fixture, { call, publish, close, actor });
  try {
    fixture.org = await tenant(key, "Synthetic Distribution");
    fixture.other = await tenant(
      randomUUID().slice(0, 8),
      "Isolated Synthetic Distribution",
    );
    fixture.north = await db.orgUnit.create({
      data: {
        organizationId: fixture.org.id,
        code: "NORTH",
        name: "North Branch",
        kind: "BRANCH",
      },
    });
    fixture.south = await db.orgUnit.create({
      data: {
        organizationId: fixture.org.id,
        code: "SOUTH",
        name: "South Branch",
        kind: "BRANCH",
      },
    });
    category = await db.insuranceCategory.create({
      data: { code: "CRM-" + key.toUpperCase(), name: "Synthetic Motor" },
    });
    fixture.category = category;
    const codes = [
      ...Object.values(crmPermissions),
      ...Object.values(configurationPermissions),
    ];
    fixture.manager = await actor(fixture.org, "manager", codes, {
      unitId: fixture.north.id,
      assured: true,
      secret,
    });
    fixture.reviewer = await actor(fixture.org, "reviewer", codes, {
      unitId: fixture.north.id,
      assured: true,
      secret: otherSecret,
    });
    const own = [crmPermissions.assigned, crmPermissions.write];
    fixture.assigned = await actor(fixture.org, "assigned", own, {
      unitId: fixture.north.id,
      grantUnit: fixture.north.id,
    });
    fixture.branch = await actor(
      fixture.org,
      "branch",
      [crmPermissions.records],
      { unitId: fixture.north.id, grantUnit: fixture.north.id },
    );
    fixture.delegate = await actor(
      fixture.org,
      "delegate",
      [crmPermissions.representative],
      { unitId: fixture.north.id },
    );
    fixture.outsider = await actor(fixture.other, "outsider", own);
    fixture.form = await publish("dynamic-forms", "workspace", form());
    fixture.stage = await publish("crm-pipeline", "employee-sales", pipeline);
    fixture.privacy = await publish("privacy-policy", "synthetic-foundation", {
      notice:
        "Synthetic insurance outreach is optional. You may withdraw consent at any time.",
      retentionPolicy: "crm-synthetic",
    });
    fixture.path = "/v1/crm/" + fixture.org.id;
    if (seed) await sampleRecords(fixture);
    return fixture;
  } catch (problem) {
    await close({ cleanup: true });
    throw problem;
  }
}

function customerInput(unitId, name, type = "INDIVIDUAL") {
  return { name, type, status: "ACTIVE", unitId };
}
function enquiryInput(fixture, customerId) {
  return {
    customerId,
    categoryId: fixture.category.id,
    requirement: "New cover",
    source: "EMPLOYEE",
    channel: "IN_PERSON",
    campaignRef: "SYNTHETIC-301",
    referralRef: null,
    priority: "NORMAL",
    state: "OPEN",
  };
}
async function sampleRecords(fixture) {
  const { manager, path, call, north, form } = fixture;
  const customer = await call(
    manager,
    "POST",
    path + "/customers",
    {
      ...customerInput(north.id, "Synthetic Avery"),
      contacts: [
        { kind: "EMAIL", value: "synthetic101@example.invalid" },
        { kind: "PHONE", value: "+1 202 555 0101" },
      ],
      addresses: ["SYNTHETIC-102"],
    },
    201,
  );
  await call(
    manager,
    "POST",
    path + "/customers",
    customerInput(north.id, "Synthetic Bluewater Ltd", "CORPORATE"),
    201,
  );
  await call(
    manager,
    "POST",
    path + "/customers",
    customerInput(north.id, "Synthetic Morgan"),
    201,
  );
  const enquiry = await call(
    manager,
    "POST",
    path + "/enquiries",
    {
      ...enquiryInput(fixture, customer.id),
      unitId: north.id,
      form: { key: "cover_intake", versionId: form.id },
      responses: {
        values: { synthetic_confirmation: true, existing_cover: true },
      },
    },
    201,
  );
  const lead = await call(
    manager,
    "POST",
    path + "/enquiries/" + enquiry.id + "/actions",
    { action: "convert", revision: enquiry.revision },
    201,
  );
  await call(
    manager,
    "POST",
    path + "/leads/" + lead.id + "/actions",
    { action: "task", label: "Follow up", dueAt: "2026-12-18T05:30:00.000Z" },
    201,
  );
  fixture.sample = { customer, enquiry, lead };
}

module.exports = { createCrmFixture, customerInput, enquiryInput, form };

if (require.main === module) {
  if (
    !process.env.CRM_DEMO_PASSWORD ||
    process.env.CRM_DEMO_PASSWORD.length < 16 ||
    !process.env.CRM_DEMO_TOTP ||
    !process.env.CRM_DEMO_SECOND_TOTP
  ) {
    throw new Error(
      "Set CRM_DEMO_PASSWORD (at least 16 characters) and two independent base32 TOTP secrets in CRM_DEMO_TOTP and CRM_DEMO_SECOND_TOTP",
    );
  }
  createCrmFixture({
    password: process.env.CRM_DEMO_PASSWORD,
    secret: process.env.CRM_DEMO_TOTP,
    otherSecret: process.env.CRM_DEMO_SECOND_TOTP,
    seed: true,
  })
    .then(async (fixture) => {
      console.log(
        "CRM_DEMO_USERS=" +
          JSON.stringify({
            manager: fixture.manager.email,
            reviewer: fixture.reviewer.email,
            sample: fixture.sample,
          }),
      );
      await fixture.close();
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
