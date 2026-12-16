const { randomBytes, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { ServiceUnavailableException } = require("@nestjs/common");
const { PrismaClient } = require("@insurance/database");
const {
  allowsCommunication,
  eligibleForDeletion,
  fieldDecision,
  configurationPermissions,
  foundationPermissions: permissions,
} = require("@insurance/contracts");
const { createApi } = require("../dist/application");
const { DocumentStorage } = require("../dist/document-storage");
const {
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
const bytes = Buffer.from("Synthetic foundation document\n");
const upload = {
  filename: "synthetic.txt",
  mime: "text/plain",
  body: bytes.toString("base64"),
};
const policyPath =
  "/business-configuration/ORGANIZATION/privacy-policy/synthetic-foundation/versions";

test("field, purpose and deletion policies fail closed independently", () => {
  const rule = { read: "read", mask: "mask", write: "write", export: "export" };
  const capabilities = new Set(["mask", "write"]);
  expect(fieldDecision(rule, "read", capabilities)).toBe("mask");
  expect(fieldDecision(rule, "write", capabilities)).toBe("allow");
  expect(fieldDecision(rule, "export", capabilities)).toBe("deny");
  expect(fieldDecision(undefined, "read", capabilities)).toBe("deny");
  expect(allowsCommunication("SERVICE_ADMINISTRATION", true, null, null)).toBe(
    true,
  );
  expect(allowsCommunication("OPTIONAL_MARKETING", true, null, null)).toBe(
    false,
  );
  const now = new Date("2026-12-13");
  const retention = { policy: "synthetic-policy", versionId: randomUUID() };
  expect(eligibleForDeletion(retention, now, false, now)).toBe(true);
  expect(eligibleForDeletion(retention, now, true, now)).toBe(false);
  expect(
    eligibleForDeletion(retention, new Date("2026-12-14"), false, now),
  ).toBe(false);
  expect(eligibleForDeletion(retention, null, false, now)).toBe(false);
  expect(eligibleForDeletion(null, now, false, now)).toBe(false);
});

integration("H4 privacy, private documents and audit", () => {
  let app,
    db,
    org,
    other,
    maker,
    checker,
    reviewer,
    writer,
    outsider,
    reader,
    downloader,
    policy,
    env;
  const network = `127.240.${randomBytes(1)[0]}`;
  let actorNumber = 1;
  const organization = () =>
    db.organization.create({
      data: {
        code: "h3-" + randomBytes(4).toString("hex"),
        name: "Synthetic foundation verification",
      },
    });

  async function actor(organizationId, codes, mfa = false) {
    const user = await db.user.create({
      data: { email: randomUUID() + "@example.invalid" },
    });
    const role = await db.role.create({
      data: {
        organizationId,
        code: randomUUID(),
        name: "Synthetic verification role",
        permissions: {
          create: codes.map((permissionCode) => ({ permissionCode })),
        },
      },
    });
    const grant = await db.roleGrant.create({
      data: { organizationId, roleId: role.id, userId: user.id },
    });
    const factor = mfa
      ? await db.authenticator.create({
          data: {
            userId: user.id,
            encryptedSecret: "test-attestation-placeholder",
            lastCounter: 0,
          },
        })
      : null;
    const token = createSessionToken();
    await db.session.create({
      data: {
        userId: user.id,
        tokenDigest: sessionDigest(token),
        expiresAt: new Date(Date.now() + 3_600_000),
        mfaFactorId: factor?.id,
        mfaVerifiedAt: factor ? new Date() : null,
      },
    });
    return {
      token,
      id: user.id,
      grant: grant.id,
      ip: `${network}.${actorNumber++}`,
    };
  }

  const call = (who, method, path, payload, tenant = org, config = false) =>
    app.inject({
      method,
      url: `/v1/organizations/${tenant.id}${config ? "" : "/foundation"}${path}`,
      remoteAddress: who?.ip ?? `${network}.250`,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload && { payload }),
    });
  async function checked(request, status) {
    const result = await request;
    expect({
      status: result.statusCode,
      error: result.statusCode !== status ? result.json().message : undefined,
    }).toEqual({ status, error: undefined });
    return result.json();
  }
  const config = (who, path, payload) =>
    call(who, "POST", policyPath + path, payload, org, true);
  const decide = (who, version, action) =>
    config(who, `/${version.id}/${action}`, {
      expectedRevision: version.revision,
      digest: version.digest,
      reason: "Synthetic independent review",
    });
  const create = () => checked(call(writer, "POST", "/documents", upload), 201);
  const document = (version) => `/documents/${version.documentId}`;
  const versionPath = (version) =>
    document(version) + "/versions/" + version.id;
  const authorize = (who, version) =>
    call(who, "POST", versionPath(version) + "/authorize", {});
  const redeem = (who, version, token) =>
    call(who, "POST", versionPath(version) + "/download", { token });
  const clean = async (version) => {
    const saved = await db.foundationDocumentVersion.findUniqueOrThrow({
      where: { id: version.id },
    });
    // Only the database fixture attests clean content. The HTTP API offers no scan override.
    await db.foundationDocumentVersion.update({
      where: { id: version.id },
      data: {
        status: "CLEAN",
        scannedAt: new Date(),
        scanReference: "isolated-test-attestation",
        scannedChecksum: saved.checksum,
      },
    });
  };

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
      throw new Error("Expected local MOCK fixtures");
    process.env.NODE_ENV = "test";
    db = new PrismaClient();
    org = await organization();
    other = await organization();
    maker = await actor(org.id, [
      configurationPermissions.read,
      configurationPermissions.draft,
    ]);
    checker = await actor(
      org.id,
      [configurationPermissions.read, configurationPermissions.govern],
      true,
    );
    reviewer = await actor(org.id, [permissions.auditReview], true);
    writer = await actor(
      org.id,
      [
        permissions.privacyRead,
        permissions.privacyWrite,
        permissions.documentWrite,
        permissions.documentRead,
        permissions.documentDownload,
        permissions.documentHold,
      ],
      true,
    );
    reader = await actor(org.id, [
      permissions.documentRead,
      permissions.documentHold,
      permissions.auditReview,
    ]);
    outsider = await actor(
      other.id,
      [
        permissions.documentRead,
        permissions.documentWrite,
        permissions.documentDownload,
        permissions.auditReview,
      ],
      true,
    );
    downloader = await actor(org.id, [permissions.documentDownload]);
    ({ app, env } = await createApi());
    await app.init();
    expect(
      (await app.inject({ method: "GET", url: "/health/ready" })).statusCode,
    ).toBe(200);
    expect((await call(writer, "POST", "/documents", upload)).statusCode).toBe(
      409,
    );
    const draft = await checked(
      config(maker, "", {
        payload: {
          notice: "Optional synthetic marketing only.",
          retentionPolicy: "fixture-review",
        },
        reason: "Synthetic privacy policy",
        effectiveFrom: null,
        expiresAt: null,
        replacesVersionId: null,
      }),
      201,
    );
    const submitted = await checked(decide(maker, draft, "submit"), 201);
    const approved = await checked(decide(checker, submitted, "approve"), 201);
    policy = await checked(decide(checker, approved, "publish"), 201);
  }, 45_000);

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  test("pins notice evidence, masks contact, blocks export, and suppresses withdrawn marketing", async () => {
    const before = await checked(call(writer, "GET", "/privacy"), 200);
    expect(before.marketingAllowed).toBe(false);
    expect(before.contact).toEqual("••••@example.invalid");
    expect((await call(writer, "GET", "/privacy/export")).statusCode).toBe(403);
    expect(
      (
        await call(writer, "POST", "/privacy/consent", {
          decision: "GRANTED",
          noticeVersionId: randomUUID(),
        })
      ).statusCode,
    ).toBe(409);
    await checked(
      call(writer, "POST", "/privacy/consent", {
        decision: "GRANTED",
        noticeVersionId: policy.id,
      }),
      201,
    );
    const after = await checked(call(writer, "GET", "/privacy"), 200);
    expect(after.marketingAllowed).toBe(true);
    expect(after.evidence.noticeVersionId).toBe(policy.id);
    await checked(
      call(writer, "POST", "/privacy/consent", { decision: "WITHDRAWN" }),
      201,
    );
    expect(
      (await checked(call(writer, "GET", "/privacy"), 200)).marketingAllowed,
    ).toBe(false);
    expect(
      await db.foundationConsent.count({ where: { organizationId: org.id } }),
    ).toBe(2);
  });

  test("validates bytes and size, denies outside scope, quarantines uploads and versions them", async () => {
    expect(
      (
        await call(writer, "POST", "/documents", {
          ...upload,
          mime: "application/pdf",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(writer, "POST", "/documents", {
          ...upload,
          filename: "synthetic.pdf",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call(writer, "POST", "/documents", {
          ...upload,
          body: Buffer.alloc(16 * 1024 + 1, 65).toString("base64"),
        })
      ).statusCode,
    ).toBe(413);
    expect(
      (
        await call(writer, "POST", "/documents", {
          ...upload,
          body: Buffer.from([0, 255, 0]).toString("base64"),
        })
      ).statusCode,
    ).toBe(415);
    const first = await create();
    expect(first.status).toBe("QUARANTINED");
    expect((await authorize(writer, first)).statusCode).toBe(403);
    expect((await redeem(null, first, "f".repeat(64))).statusCode).toBe(401);
    expect((await redeem(reader, first, "f".repeat(64))).statusCode).toBe(403);
    expect((await call(outsider, "GET", document(first))).statusCode).toBe(403);
    expect(
      (await call(outsider, "GET", document(first), null, other)).statusCode,
    ).toBe(404);
    expect(
      (
        await call(
          outsider,
          "POST",
          versionPath(first) + "/authorize",
          {},
          other,
        )
      ).statusCode,
    ).toBe(404);
    const second = await checked(
      call(writer, "POST", document(first) + "/versions", upload),
      201,
    );
    expect(second.number).toBe(2);
    expect(second.id).not.toBe(first.id);
    const endpoint = env.S3_ENDPOINT ?? new URL(env.S3_HEALTH_URL).origin;
    const bucket = env.S3_DOCUMENT_BUCKET ?? "insurance-foundation-dev";
    const anonymous = await fetch(
      `${endpoint}/${bucket}/foundation/${org.id}/${first.id}`,
    );
    expect(anonymous.status).toBe(403);
    await anonymous.body?.cancel();
  });

  test("checks current grants, expiration, binding, integrity and single use", async () => {
    const version = await create();
    await clean(version);
    expect((await authorize(reader, version)).statusCode).toBe(403);
    const expired = await checked(authorize(writer, version), 201);
    await db.foundationDownload.update({
      where: { digest: sessionDigest(expired.token) },
      data: { expiresAt: new Date(0) },
    });
    expect((await redeem(writer, version, expired.token)).statusCode).toBe(403);
    const revoked = await checked(authorize(downloader, version), 201);
    await db.roleGrant.update({
      where: { id: downloader.grant },
      data: { effectiveUntil: new Date() },
    });
    expect((await redeem(downloader, version, revoked.token)).statusCode).toBe(
      403,
    );
    const proof = await checked(authorize(writer, version), 201);
    const secondSession = await actor(org.id, [permissions.documentDownload]);
    expect((await redeem(secondSession, version, proof.token)).statusCode).toBe(
      403,
    );
    const success = await checked(redeem(writer, version, proof.token), 201);
    expect(Buffer.from(success.body, "base64")).toEqual(bytes);
    expect((await redeem(writer, version, proof.token)).statusCode).toBe(403);
    const integrityProof = await checked(authorize(writer, version), 201);
    const storage = app.get(DocumentStorage);
    const corrupt = jest.spyOn(storage, "get").mockResolvedValueOnce({
      outcome: "found",
      bytes: Buffer.alloc(bytes.length, 65),
    });
    try {
      expect(
        (await redeem(writer, version, integrityProof.token)).statusCode,
      ).toBe(409);
      expect(
        (await redeem(writer, version, integrityProof.token)).statusCode,
      ).toBe(403);
    } finally {
      corrupt.mockRestore();
    }
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: org.id,
          targetId: version.id,
          action: "documents.download.delivered",
        },
      }),
    ).toBe(1);
  });

  test("recovers interrupted uploads without publishing or purging private objects", async () => {
    const storage = app.get(DocumentStorage);
    const realPut = storage.put.bind(storage);
    const callFailed = new ServiceUnavailableException(
      "Synthetic interruption",
    );
    const put = jest
      .spyOn(storage, "put")
      .mockImplementationOnce(async (...args) => {
        await realPut(...args);
        throw callFailed;
      })
      .mockRejectedValueOnce(callFailed);
    try {
      expect(
        (await call(writer, "POST", "/documents", upload)).statusCode,
      ).toBe(503);
      expect(
        (await call(writer, "POST", "/documents", upload)).statusCode,
      ).toBe(503);
    } finally {
      put.mockRestore();
    }
    const pending = await db.foundationDocumentVersion.findMany({
      where: { organizationId: org.id, status: "UPLOAD_PENDING" },
      orderBy: { createdAt: "asc" },
    });
    expect(pending).toHaveLength(2);
    const recovered = await checked(
      call(writer, "POST", versionPath(pending[0]) + "/recover", {}),
      201,
    );
    expect(recovered.status).toBe("QUARANTINED");
    expect(
      (await call(writer, "POST", versionPath(pending[1]) + "/recover", {}))
        .statusCode,
    ).toBe(409);
    await db.foundationDocumentVersion.update({
      where: { id: pending[1].id },
      data: { createdAt: new Date(0) },
    });
    const missing = await checked(
      call(writer, "POST", versionPath(pending[1]) + "/recover", {}),
      201,
    );
    expect(missing.status).toBe("UPLOAD_MISSING");
  });

  test("enforces current MFA for holds and excludes sensitive payloads from separate audit review", async () => {
    const version = await create();
    const place = { held: true, reason: "PRESERVATION_REQUEST" };
    const holdRoute = document(version) + "/hold";
    expect((await call(reader, "PATCH", holdRoute, place)).statusCode).toBe(
      403,
    );
    await checked(call(writer, "PATCH", holdRoute, place), 200);
    const held = await checked(call(writer, "GET", document(version)), 200);
    expect(held).toMatchObject({
      held: true,
      deletionEligible: false,
      retention: { versionId: policy.id, policy: "fixture-review" },
    });
    expect((await call(writer, "DELETE", document(version))).statusCode).toBe(
      404,
    );
    await checked(
      call(writer, "PATCH", holdRoute, {
        held: false,
        reason: "PRESERVATION_RELEASE",
      }),
      200,
    );
    expect(
      (await checked(call(writer, "GET", document(version)), 200))
        .deletionEligible,
    ).toBe(false);
    const sentinel = "synthetic-secret-projection-sentinel";
    await db.auditEvent.create({
      data: {
        organizationId: org.id,
        action: "legacy.synthetic",
        details: {
          password: sentinel,
          sessionToken: sentinel,
          mfaSecret: sentinel,
        },
      },
    });
    expect((await call(writer, "GET", "/audit")).statusCode).toBe(403);
    expect((await call(reader, "GET", "/audit")).statusCode).toBe(403);
    expect((await call(outsider, "GET", "/audit")).statusCode).toBe(403);
    expect(
      (await call(reviewer, "POST", "/documents", upload)).statusCode,
    ).toBe(403);
    const audit = await checked(call(reviewer, "GET", "/audit"), 200);
    expect(JSON.stringify(audit)).not.toContain(sentinel);
    expect(JSON.stringify(audit)).not.toContain("details");
    const released = audit.items.find(
      (item) => item.action === "documents.hold.released",
    );
    expect(released).toMatchObject({
      targetId: version.documentId,
      actorId: writer.id,
      reasonCode: "PRESERVATION_RELEASE",
      correlationId: expect.any(String),
    });
    expect(audit.items.every((item) => item.organizationId === org.id)).toBe(
      true,
    );
  });
});
