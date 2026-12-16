const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const {
  createCrmFixture,
  customerInput,
  enquiryInput,
  form,
} = require("./crm-fixture.cjs");
const { crmPipeline } = require("@insurance/contracts");
const {
  createSessionToken,
  sessionDigest,
} = require("../dist/auth/credentials");

test("CRM rejects invalid workflow targets and duplicate lost reason keys", () => {
  const base = {
    initial: "new",
    stages: [
      { key: "new", label: "New", next: ["lost"], lost: false },
      { key: "lost", label: "Lost", next: ["new"], lost: true },
    ],
    lostReasons: [{ key: "declined", label: "Declined" }],
  };
  expect(crmPipeline.safeParse(base).success).toBe(true);
  expect(crmPipeline.safeParse({ ...base, initial: "lost" }).success).toBe(
    false,
  );
  expect(
    crmPipeline.safeParse({
      ...base,
      stages: [base.stages[0], { ...base.stages[1], next: ["unknown"] }],
    }).success,
  ).toBe(false);
  expect(
    crmPipeline.safeParse({
      ...base,
      lostReasons: [...base.lostReasons, ...base.lostReasons],
    }).success,
  ).toBe(false);
});

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;

integration("persisted employee CRM", () => {
  let fixture;
  beforeAll(async () => {
    for (const [key, value] of Object.entries(
      parseEnv(readFileSync(resolve(__dirname, "../../../.env"), "utf8")),
    ))
      process.env[key] ??= value;
    fixture = await createCrmFixture();
  }, 60_000);
  afterAll(async () => {
    await fixture?.close({ cleanup: true });
  }, 30_000);

  test("protects CRM browser cookies by origin and persisted audience", async () => {
    const { db, manager, call, path } = fixture;
    const adminToken = createSessionToken();
    const crmToken = createSessionToken();
    const expiresAt = new Date(Date.now() + 3600_000);
    await db.session.createMany({
      data: [
        {
          userId: manager.id,
          tokenDigest: sessionDigest(adminToken),
          browser: true,
          expiresAt,
        },
        {
          userId: manager.id,
          tokenDigest: sessionDigest(crmToken),
          browser: true,
          crmBrowser: true,
          expiresAt,
        },
      ],
    });
    const adminOrigin =
      process.env.ADMIN_BROWSER_ORIGIN ?? "http://127.0.0.1:3003";
    const crmOrigin = process.env.CRM_BROWSER_ORIGIN ?? "http://127.0.0.1:3002";
    const crmCookie = "insurance-crm-local=";
    const adminCookie = "insurance-admin-local=";
    const crm = (cookie, origin = crmOrigin) => ({
      headers: { "x-crm-browser": "1", origin, cookie },
    });
    await call(crm(crmCookie + crmToken), "GET", "/v1/session", undefined, 200);
    await call(
      crm(crmCookie + adminToken),
      "GET",
      "/v1/session",
      undefined,
      401,
    );
    await call(
      {
        headers: {
          "x-admin-browser": "1",
          origin: adminOrigin,
          cookie: adminCookie + crmToken,
        },
      },
      "GET",
      "/v1/session",
      undefined,
      401,
    );
    await call(
      crm(crmCookie + crmToken, adminOrigin),
      "POST",
      "/v1/session/logout",
      {},
      403,
    );
    await call(
      crm(crmCookie + crmToken),
      "GET",
      "/v1/organizations",
      undefined,
      403,
    );
    await call(undefined, "GET", path + "/customers", undefined, 401);
  });

  test("scopes records, masks contact fields, enforces representative validity and preserves duplicate correction provenance", async () => {
    const {
      path,
      call,
      manager,
      reviewer,
      outsider,
      assigned,
      branch,
      delegate,
      north,
      south,
      db,
    } = fixture;
    const customers = path + "/customers";
    const create = (who, input) => call(who, "POST", customers, input, 201);
    const first = await create(manager, {
      ...customerInput(north.id, "Synthetic Meridian"),
      contacts: [
        { kind: "PHONE", value: "+1 202 555 0101" },
        { kind: "IDENTITY", value: "SYNTHETIC-145" },
      ],
      addresses: ["SYNTHETIC-146"],
      form: { key: "cover_intake", versionId: fixture.form.id },
      responses: { values: { existing_cover: false } },
    });
    const peer = await create(reviewer, {
      ...customerInput(north.id, "Synthetic Atlas"),
      contacts: [{ kind: "PHONE", value: "12025550101" }],
    });
    const company = await create(
      manager,
      customerInput(north.id, "Synthetic Juniper Ltd", "CORPORATE"),
    );
    expect(company.type).toBe("CORPORATE");
    await call(outsider, "GET", customers, undefined, 403);
    const empty = await call(
      assigned,
      "GET",
      customers + "?q=Meridian",
      undefined,
      200,
    );
    expect(empty.total).toBe(0);
    await call(assigned, "GET", customers + "/" + first.id, undefined, 404);
    const full = await call(
      manager,
      "GET",
      customers + "/" + first.id,
      undefined,
      200,
    );
    const masked = await call(
      branch,
      "GET",
      customers + "/" + first.id,
      undefined,
      200,
    );
    expect(full.form.values).toEqual({ existing_cover: false });
    expect(full.contacts.map(({ kind }) => kind)).toEqual([
      "IDENTITY",
      "PHONE",
    ]);
    expect(masked.contacts).toEqual([
      { kind: "PHONE", value: "••••", verified: null },
    ]);
    expect(masked.addresses).toEqual([]);
    await call(
      branch,
      "GET",
      customers + "/" + first.id + "/export",
      undefined,
      403,
    );
    await call(
      branch,
      "PATCH",
      customers + "/" + first.id,
      {
        name: first.name,
        status: "ACTIVE",
        revision: first.revision,
        contacts: [],
      },
      403,
    );
    const act = (who, id, input, status) =>
      call(who, "POST", customers + "/" + id + "/actions", input, status);
    await act(
      manager,
      first.id,
      {
        action: "verify-contact",
        id: full.contacts.find(({ kind }) => kind === "PHONE").id,
        verified: true,
        revision: first.revision,
      },
      201,
    );
    const validity = {
      validFrom: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 60000).toISOString(),
    };
    await act(
      manager,
      first.id,
      {
        action: "relationship",
        kind: "HOUSEHOLD",
        relatedPartyId: first.id,
        ...validity,
      },
      400,
    );
    await act(
      manager,
      first.id,
      {
        action: "relationship",
        kind: "HOUSEHOLD",
        relatedPartyId: company.id,
        ...validity,
      },
      400,
    );
    await act(
      manager,
      first.id,
      {
        action: "relationship",
        kind: "HOUSEHOLD",
        relatedPartyId: peer.id,
        ...validity,
      },
      201,
    );
    await act(
      manager,
      first.id,
      {
        action: "relationship",
        kind: "REPRESENTATIVE",
        relatedPartyId: peer.id,
        scope: "PROFILE_READ",
        granteeId: delegate.id,
        validFrom: validity.validFrom,
      },
      400,
    );
    await act(
      manager,
      first.id,
      {
        action: "relationship",
        kind: "REPRESENTATIVE",
        relatedPartyId: peer.id,
        scope: "PROFILE_READ",
        granteeId: delegate.id,
        ...validity,
      },
      201,
    );
    const representative = await call(
      delegate,
      "GET",
      customers + "/" + first.id,
      undefined,
      200,
    );
    expect(representative).toEqual({
      id: first.id,
      name: first.name,
      status: "ACTIVE",
      type: "INDIVIDUAL",
      representativeView: true,
    });
    await call(delegate, "GET", customers + "/" + peer.id, undefined, 404);
    const relationships = (
      await call(manager, "GET", customers + "/" + first.id, undefined, 200)
    ).relationships;
    expect(relationships.map(({ kind }) => kind).sort()).toEqual([
      "HOUSEHOLD",
      "REPRESENTATIVE",
    ]);
    await act(
      manager,
      first.id,
      {
        action: "revoke-relationship",
        id: relationships.find(({ kind }) => kind === "REPRESENTATIVE").id,
      },
      201,
    );
    await call(delegate, "GET", customers + "/" + first.id, undefined, 404);

    expect(
      await call(
        manager,
        "GET",
        customers + "/" + first.id + "/candidates",
        undefined,
        200,
      ),
    ).toEqual([
      {
        id: peer.id,
        name: peer.name,
        type: "INDIVIDUAL",
        matchKinds: ["PHONE"],
      },
    ]);
    await act(
      manager,
      first.id,
      {
        action: "review-duplicate",
        relatedPartyId: peer.id,
        decision: "LINKED",
        reason: "SHARED_CONTACT",
      },
      201,
    );
    const result = await call(
      manager,
      "GET",
      customers + "/" + first.id,
      undefined,
      200,
    );
    expect(result.duplicateReviews[0]).toMatchObject({
      peer: peer.id,
      decision: "LINKED",
      decidedBy: manager.id,
    });
    const id = result.duplicateReviews[0].id;
    await act(
      manager,
      first.id,
      { action: "correct-duplicate", id, reason: "REVIEW_CORRECTION" },
      403,
    );
    await act(
      reviewer,
      first.id,
      { action: "correct-duplicate", id, reason: "REVIEW_CORRECTION" },
      201,
    );
    expect(
      (await call(manager, "GET", customers + "/" + first.id, undefined, 200))
        .duplicateReviews[0],
    ).toMatchObject({
      correctedBy: reviewer.id,
      correctionReason: "REVIEW_CORRECTION",
    });
    expect(
      (await call(manager, "GET", customers + "/" + peer.id, undefined, 200))
        .name,
    ).toBe(peer.name);
    const update = {
      name: "Synthetic Meridian Active",
      status: "ACTIVE",
      revision: result.revision,
    };
    const race = await Promise.all([
      call(manager, "PATCH", customers + "/" + first.id, update),
      call(reviewer, "PATCH", customers + "/" + first.id, update),
    ]);
    expect(race.map(({ status }) => status).sort()).toEqual([200, 409]);
    const updated = await call(
      manager,
      "GET",
      customers + "/" + first.id,
      undefined,
      200,
    );
    await act(
      manager,
      first.id,
      {
        action: "assign",
        ownerId: assigned.id,
        unitId: north.id,
        revision: updated.revision,
      },
      201,
    );
    await call(assigned, "GET", customers + "/" + first.id, undefined, 200);
    await call(
      assigned,
      "PATCH",
      customers + "/" + first.id,
      {
        name: first.name,
        status: "ACTIVE",
        revision: updated.revision + 1,
        contacts: [],
      },
      403,
    );
    await act(
      manager,
      first.id,
      {
        action: "assign",
        ownerId: reviewer.id,
        unitId: south.id,
        revision: updated.revision + 1,
      },
      400,
    );
    await act(
      manager,
      first.id,
      {
        action: "assign",
        ownerId: reviewer.id,
        unitId: north.id,
        revision: updated.revision + 1,
      },
      201,
    );
    await call(assigned, "GET", customers + "/" + first.id, undefined, 404);
    const audit = await db.auditEvent.findMany({
      where: { targetId: first.id, action: { startsWith: "crm." } },
    });
    expect(audit.every(({ details }) => details === null)).toBe(true);
  }, 45_000);

  test("pins enquiry forms, prevents duplicate conversion, enforces stages, preserves history and suppresses withdrawn outreach", async () => {
    const {
      path,
      call,
      manager,
      reviewer,
      assigned,
      branch,
      north,
      south,
      db,
    } = fixture;
    const customer = await call(
      manager,
      "POST",
      path + "/customers",
      customerInput(north.id, "Synthetic Horizon"),
      201,
    );
    const enquiries = path + "/enquiries";
    const body = enquiryInput(fixture, customer.id);
    const oldVersion = fixture.form.id;
    await call(
      manager,
      "POST",
      enquiries,
      {
        ...body,
        unitId: north.id,
        form: { key: "cover_intake", versionId: oldVersion },
      },
      400,
    );
    const draft = await call(
      manager,
      "POST",
      enquiries,
      {
        ...body,
        unitId: north.id,
        state: "DRAFT",
        form: { key: "cover_intake", versionId: oldVersion },
      },
      201,
    );
    const draftPath = enquiries + "/" + draft.id;
    const act = (who, work, input, status) =>
      call(who, "POST", work + "/actions", input, status);
    await act(
      manager,
      draftPath,
      { action: "convert", revision: draft.revision },
      409,
    );
    await call(
      manager,
      "PATCH",
      draftPath,
      {
        ...body,
        revision: draft.revision,
        responses: {
          values: { private_marker: true, synthetic_confirmation: true },
        },
      },
      400,
    );
    const newer = await fixture.publish(
      "dynamic-forms",
      "workspace",
      form("Synthetic updated intake"),
      oldVersion,
    );
    expect(newer.id).not.toBe(oldVersion);
    expect(
      (await call(manager, "GET", draftPath, undefined, 200)).form,
    ).toMatchObject({
      versionId: oldVersion,
      label: "Synthetic cover intake",
      complete: false,
    });
    const saved = await call(
      manager,
      "PATCH",
      draftPath,
      {
        ...body,
        revision: draft.revision,
        responses: { values: { synthetic_confirmation: true } },
      },
      200,
    );
    await act(
      manager,
      draftPath,
      {
        action: "consent",
        decision: "GRANTED",
        noticeVersionId: fixture.privacy.id,
      },
      201,
    );
    await act(
      manager,
      draftPath,
      { action: "note", content: "SYNTHETIC-201" },
      201,
    );
    const converted = await Promise.all([
      act(manager, draftPath, { action: "convert", revision: saved.revision }),
      act(reviewer, draftPath, { action: "convert", revision: saved.revision }),
    ]);
    expect(converted.map(({ status }) => status).sort()).toEqual([201, 409]);
    const leadId = converted.find(({ status }) => status === 201).result.id;
    const leadPath = path + "/leads/" + leadId;
    const customerDetail = await call(
      manager,
      "GET",
      path + "/customers/" + customer.id,
      undefined,
      200,
    );
    expect(customerDetail.work.map(({ kind }) => kind).sort()).toEqual([
      "ENQUIRY",
      "LEAD",
    ]);
    const enquiry = await call(manager, "GET", draftPath, undefined, 200);
    expect(enquiry).toMatchObject({
      enquiryState: "CONVERTED",
      leadId,
      form: { versionId: oldVersion },
      consent: { outreachSuppressed: false },
    });
    expect(enquiry.timeline.map(({ action }) => action)).toContain("note");
    expect(
      (await call(branch, "GET", draftPath, undefined, 200)).timeline.find(
        ({ action }) => action === "note",
      ).content,
    ).toBeUndefined();
    const lead = await call(manager, "GET", leadPath, undefined, 200);
    expect(lead).toMatchObject({
      enquiryId: draft.id,
      stage: "new",
      form: { versionId: oldVersion },
      campaignRef: "SYNTHETIC-301",
    });
    await act(
      manager,
      leadPath,
      { action: "stage", revision: lead.revision, stage: "qualified" },
      409,
    );
    await act(
      manager,
      leadPath,
      { action: "stage", revision: lead.revision, stage: "lost" },
      400,
    );
    await act(
      manager,
      leadPath,
      {
        action: "stage",
        revision: lead.revision,
        stage: "lost",
        lostReason: "declined",
      },
      201,
    );
    await act(
      manager,
      leadPath,
      { action: "stage", revision: lead.revision + 1, stage: "new" },
      201,
    );
    await act(
      manager,
      leadPath,
      { action: "contact-attempt", result: "NO_ANSWER" },
      201,
    );
    expect(
      await act(
        manager,
        leadPath,
        {
          action: "task",
          label: "Follow up",
          dueAt: "2026-12-22T05:30:00.000Z",
        },
        201,
      ),
    ).toEqual({ applied: true });
    const followups = await call(
      manager,
      "GET",
      path + "/followups",
      undefined,
      200,
    );
    const task = followups.items.find(({ work }) => work.id === lead.id);
    expect(task.label).toBe("Follow up");
    await act(manager, leadPath, { action: "complete-task", id: task.id }, 201);
    await act(
      manager,
      leadPath,
      { action: "consent", decision: "WITHDRAWN" },
      201,
    );
    expect(
      (await call(manager, "GET", leadPath, undefined, 200)).consent,
    ).toMatchObject({
      outreachSuppressed: true,
      evidence: { decision: "WITHDRAWN" },
    });
    const bulk = path + "/leads/bulk-assignment";
    const records = [{ id: lead.id, revision: lead.revision + 2 }];
    await call(
      manager,
      "POST",
      bulk,
      {
        records: [...records, { id: customer.id, revision: 1 }],
        ownerId: assigned.id,
        unitId: north.id,
      },
      404,
    );
    await call(assigned, "GET", leadPath, undefined, 404);
    await call(
      manager,
      "POST",
      bulk,
      { records, ownerId: assigned.id, unitId: south.id },
      400,
    );
    await call(
      manager,
      "POST",
      bulk,
      { records, ownerId: assigned.id, unitId: north.id },
      201,
    );
    expect(
      (await call(assigned, "GET", path + "/leads", undefined, 200)).total,
    ).toBe(1);
    await db.roleGrant.update({
      where: { id: assigned.grantId },
      data: { effectiveUntil: new Date() },
    });
    await call(assigned, "GET", leadPath, undefined, 403);
    await db.employee.update({
      where: { userId: assigned.id },
      data: { status: "LEFT" },
    });
    await call(assigned, "GET", leadPath, undefined, 401);
    expect(
      (await call(manager, "GET", leadPath, undefined, 200)).timeline.map(
        ({ action }) => action,
      ),
    ).toEqual(
      expect.arrayContaining([
        "stage-changed",
        "assigned",
        "task-completed",
        "contact-no_answer",
      ]),
    );
  }, 45_000);
});
