const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { randomUUID } = require("node:crypto");
const { crmOperations, crmPermissions } = require("@insurance/contracts");
const {
  createCrmFixture,
  customerInput,
  enquiryInput,
} = require("./crm-fixture.cjs");

function samplePolicy(
  fixture,
  approver = fixture.reviewer.roleId,
  final = approver,
) {
  const step = { label: "Independent review", roleId: approver };
  return {
    approvals: [
      {
        operation: "review-duplicate",
        unitId: null,
        condition: "ALWAYS",
        expiresHours: 24,
        evidenceRequired: true,
        steps: [step],
      },
      {
        operation: "correct-duplicate",
        unitId: null,
        condition: "ALWAYS",
        expiresHours: 24,
        evidenceRequired: true,
        steps: [step],
      },
      {
        operation: "assign-lead",
        unitId: fixture.north.id,
        condition: "ALWAYS",
        expiresHours: 24,
        evidenceRequired: false,
        steps: [step, { label: "Final review", roleId: final }],
      },
    ],
    queues: [
      {
        key: "intake",
        label: "Intake corrections",
        unitId: null,
        categories: ["details"],
      },
      {
        key: "review",
        label: "Service review",
        unitId: fixture.north.id,
        categories: ["details"],
      },
    ],
    enquiryCorrection: {
      queueKey: "intake",
      category: "details",
      priority: "HIGH",
      dueHours: 24,
    },
    exceptions: [
      {
        key: "internal",
        label: "Intake reconciliation",
        queueKey: "intake",
        operation: "ENQUIRY_CORRECTION",
        maxAttempts: 2,
      },
      {
        key: "manual",
        label: "Manual verification",
        queueKey: "review",
        operation: "MANUAL_ONLY",
        maxAttempts: 0,
      },
    ],
  };
}

test("approval and queue configuration rejects invalid conditions, scripts, dangling task categories and external retries", () => {
  const policy = samplePolicy({
    reviewer: { roleId: randomUUID() },
    north: { id: randomUUID() },
  });
  expect(crmOperations.safeParse(policy).success).toBe(true);
  for (const patch of [
    { approvals: [{ ...policy.approvals[0], condition: "CROSS_UNIT" }] },
    { approvals: [{ ...policy.approvals[0], steps: [] }] },
    { approvals: [{ ...policy.approvals[0], predicate: "return true" }] },
    { approvals: [policy.approvals[0], policy.approvals[0]] },
    { enquiryCorrection: { ...policy.enquiryCorrection, category: "unknown" } },
    { exceptions: [{ ...policy.exceptions[1], maxAttempts: 1 }] },
  ])
    expect(crmOperations.safeParse({ ...policy, ...patch }).success).toBe(
      false,
    );
});

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
integration("governed CRM approvals and work queues", () => {
  let fixture, finalReviewer, policy;
  beforeAll(async () => {
    for (const [key, value] of Object.entries(
      parseEnv(readFileSync(resolve(__dirname, "../../../.env"), "utf8")),
    ))
      process.env[key] ??= value;
    fixture = await createCrmFixture({ seed: true });
    finalReviewer = await fixture.actor(
      fixture.org,
      "final-reviewer",
      Object.values(crmPermissions),
      {
        unitId: fixture.north.id,
        assured: true,
      },
    );
    policy = samplePolicy(
      fixture,
      fixture.reviewer.roleId,
      finalReviewer.roleId,
    );
    await fixture.publish("crm-operations", "workspace", policy);
  }, 60_000);
  afterAll(async () => {
    await fixture?.close({ cleanup: true });
  }, 30_000);

  test("validates tenant roles during configuration preview", async () => {
    const { org, manager, outsider, call } = fixture;
    const route =
      "/v1/organizations/" +
      org.id +
      "/business-configuration/ORGANIZATION/crm-operations/workspace/preview";
    const input = {
      payload: policy,
      effectiveFrom: null,
      expiresAt: null,
      replacesVersionId: null,
      reason: "Synthetic configuration test",
    };
    await call(
      manager,
      "POST",
      route,
      {
        ...input,
        payload: {
          ...policy,
          approvals: [
            {
              ...policy.approvals[0],
              steps: [{ label: "Out of scope", roleId: outsider.roleId }],
            },
          ],
        },
      },
      409,
    );
    await call(outsider, "POST", route, input, 403);
  });

  test("requires review for links, supports correction and prevents self approval, cross-tenant access, weak sessions and duplicates", async () => {
    const { path, call, manager, reviewer, branch, outsider, north, db, org } =
      fixture;
    const create = (name) =>
      call(
        manager,
        "POST",
        path + "/customers",
        {
          ...customerInput(north.id, name),
          contacts: [{ kind: "IDENTITY", value: "SYNTHETIC-891" }],
        },
        201,
      );
    const [party, peer] = [
      await create("Synthetic Orion"),
      await create("Synthetic Polaris"),
    ];
    const command = {
      action: "review-duplicate",
      relatedPartyId: peer.id,
      decision: "LINKED",
      reason: "SAME_IDENTITY",
    };
    const target = { kind: "customers", id: party.id };
    const submission = {
      target,
      targetRevision: party.revision,
      command,
      reason: "Synthetic identity review",
      evidence: "SYNTHETIC-891",
    };
    const approvals = path + "/approvals";
    await call(
      manager,
      "POST",
      path + "/customers/" + party.id + "/actions",
      command,
      409,
    );
    await call(
      manager,
      "POST",
      approvals,
      { ...submission, evidence: undefined },
      400,
    );
    const item = await call(manager, "POST", approvals, submission, 201);
    await call(manager, "POST", approvals, submission, 409);
    const route = approvals + "/" + item.id;
    const approve = {
      action: "approve",
      revision: item.revision,
      reason: "Synthetic reviewer evidence",
      evidence: "SYNTHETIC-891",
    };
    await db.roleGrant.create({
      data: {
        organizationId: org.id,
        userId: manager.id,
        roleId: reviewer.roleId,
      },
    });
    await call(manager, "PATCH", route, approve, 403);
    await call(finalReviewer, "PATCH", route, approve, 403);
    await call(branch, "PATCH", route, approve, 403);
    await call(outsider, "GET", route, undefined, 403);
    await call(
      outsider,
      "GET",
      "/v1/crm/" + fixture.other.id + "/approvals/" + item.id,
      undefined,
      404,
    );
    const factor = await db.session.findUniqueOrThrow({
      where: { id: reviewer.sessionId },
      select: { mfaFactorId: true },
    });
    await db.session.update({
      where: { id: reviewer.sessionId },
      data: { mfaVerifiedAt: null, mfaFactorId: null },
    });
    await call(reviewer, "PATCH", route, approve, 403);
    await db.session.update({
      where: { id: reviewer.sessionId },
      data: { ...factor, mfaVerifiedAt: new Date() },
    });
    const returned = await call(
      reviewer,
      "PATCH",
      route,
      { ...approve, action: "return" },
      200,
    );
    expect(returned.state).toBe("CORRECTION_REQUIRED");
    const corrected = await call(
      manager,
      "PATCH",
      route,
      {
        action: "resubmit",
        revision: returned.revision,
        submission: { ...submission, reason: "Synthetic corrected proposal" },
      },
      200,
    );
    const decide = { ...approve, revision: corrected.revision };
    const concurrent = await Promise.all([
      call(reviewer, "PATCH", route, decide),
      call(reviewer, "PATCH", route, decide),
    ]);
    expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 409]);
    const history = await call(manager, "GET", route, undefined, 200);
    expect(history.events.map(({ action }) => action)).toEqual([
      "submit",
      "return",
      "resubmit",
      "approve",
    ]);
    const linked = await db.crmDuplicate.findFirstOrThrow({
      where: {
        organizationId: org.id,
        OR: [{ leftId: party.id }, { rightId: party.id }],
      },
    });
    expect(linked.decidedBy).toBe(reviewer.id);
    const current = await call(
      manager,
      "GET",
      path + "/customers/" + party.id,
      undefined,
      200,
    );
    const command2 = {
      action: "correct-duplicate",
      id: linked.id,
      reason: "REVIEW_CORRECTION",
    };
    await call(
      manager,
      "POST",
      path + "/customers/" + party.id + "/actions",
      command2,
      409,
    );
    const correction = await call(
      manager,
      "POST",
      approvals,
      { ...submission, targetRevision: current.revision, command: command2 },
      201,
    );
    // A checker distinct from the original duplicate reviewer must execute a correction.
    await call(
      reviewer,
      "PATCH",
      approvals + "/" + correction.id,
      { ...approve, revision: correction.revision },
      403,
    );
    await db.roleGrant.create({
      data: {
        organizationId: org.id,
        userId: finalReviewer.id,
        roleId: reviewer.roleId,
      },
    });
    await call(
      finalReviewer,
      "PATCH",
      approvals + "/" + correction.id,
      { ...approve, revision: correction.revision },
      200,
    );
    expect(
      (await db.crmDuplicate.findUnique({ where: { id: linked.id } }))
        .correctedBy,
    ).toBe(finalReviewer.id);
  }, 30_000);

  test("sequence applies the lead command once, rechecks revoked grants, rejects stale and modified payloads and preserves attribution", async () => {
    const { path, call, manager, reviewer, sample, north, assigned, db } =
      fixture;
    const id = sample.lead.id;
    const lead = path + "/leads/" + id;
    const approvals = path + "/approvals";
    const original = await db.crmWork.findUniqueOrThrow({ where: { id } });
    const command = {
      action: "assign",
      ownerId: assigned.id,
      unitId: north.id,
      revision: original.revision,
    };
    const submission = {
      target: { kind: "leads", id },
      targetRevision: original.revision,
      command,
      reason: "Synthetic sensitive ownership change",
    };
    await call(manager, "POST", lead + "/actions", command, 409);
    await call(
      manager,
      "POST",
      path + "/leads/bulk-assignment",
      {
        ownerId: assigned.id,
        unitId: north.id,
        records: [{ id, revision: original.revision }],
      },
      409,
    );
    const stale = await call(manager, "POST", approvals, submission, 201);
    const stalePath = approvals + "/" + stale.id;
    const vote = {
      action: "approve",
      reason: "Synthetic first decision",
      revision: stale.revision,
    };
    await db.crmWork.update({
      where: { id },
      data: { revision: { increment: 1 } },
    });
    await call(reviewer, "PATCH", stalePath, vote, 409);
    await call(manager, "PATCH", stalePath, { ...vote, action: "cancel" }, 200);
    const revision = original.revision + 1;
    const fresh = await call(
      manager,
      "POST",
      approvals,
      {
        ...submission,
        targetRevision: revision,
        command: { ...command, revision },
      },
      201,
    );
    const route = approvals + "/" + fresh.id;
    const saved = await db.crmApproval.findUniqueOrThrow({
      where: { id: fresh.id },
    });
    await db.crmApproval.update({
      where: { id: fresh.id },
      data: { command: { ...command, revision, ownerId: reviewer.id } },
    });
    await call(
      reviewer,
      "PATCH",
      route,
      { ...vote, revision: fresh.revision },
      409,
    );
    await db.crmApproval.update({
      where: { id: fresh.id },
      data: { command: saved.command },
    });
    const step = await call(
      reviewer,
      "PATCH",
      route,
      { ...vote, revision: fresh.revision },
      200,
    );
    expect(step.state).toBe("PENDING");
    expect((await db.crmWork.findUnique({ where: { id } })).ownerId).toBe(
      manager.id,
    );
    await db.roleGrant.update({
      where: { id: reviewer.grantId },
      data: { effectiveUntil: new Date() },
    });
    await call(
      finalReviewer,
      "PATCH",
      route,
      { ...vote, revision: step.revision },
      409,
    );
    await db.roleGrant.update({
      where: { id: reviewer.grantId },
      data: { effectiveUntil: null },
    });
    await db.roleGrant.update({
      where: { id: finalReviewer.grantId },
      data: { effectiveUntil: new Date() },
    });
    await call(
      finalReviewer,
      "PATCH",
      route,
      { ...vote, revision: step.revision },
      403,
    );
    await db.roleGrant.update({
      where: { id: finalReviewer.grantId },
      data: { effectiveUntil: null },
    });
    const complete = await call(
      finalReviewer,
      "PATCH",
      route,
      { ...vote, revision: step.revision },
      200,
    );
    expect(complete.state).toBe("APPROVED");
    const updated = await db.crmWork.findUniqueOrThrow({ where: { id } });
    expect(updated).toMatchObject({
      ownerId: assigned.id,
      customerId: original.customerId,
      campaignRef: original.campaignRef,
      source: original.source,
      enquiryId: original.enquiryId,
      stage: original.stage,
    });
    expect(
      await db.crmActivity.count({
        where: { workId: id, action: "assigned", actorId: finalReviewer.id },
      }),
    ).toBe(1);
  }, 30_000);

  test("generates one draft correction task, scopes claim and transfer and tracks retry, resolution and reopening", async () => {
    const {
      path,
      call,
      north,
      manager,
      reviewer,
      assigned,
      outsider,
      sample,
      db,
      org,
    } = fixture;
    const partial = {
      ...enquiryInput(fixture, null),
      categoryId: null,
      requirement: null,
      state: "DRAFT",
    };
    const draft = await call(
      manager,
      "POST",
      path + "/enquiries",
      { ...partial, unitId: north.id },
      201,
    );
    const query = path + "/queue-tasks?target=" + draft.id;
    const first = await call(manager, "GET", query, undefined, 200);
    expect(first.items).toHaveLength(1);
    const generated = first.items[0];
    expect(generated).toMatchObject({
      ownerId: manager.id,
      state: "PENDING",
      priority: "HIGH",
    });
    expect((await call(assigned, "GET", query, undefined, 200)).items).toEqual(
      [],
    );
    await call(outsider, "GET", query, undefined, 403);
    const task = path + "/queue-tasks/" + generated.id;
    const free = await call(
      manager,
      "PATCH",
      task,
      { action: "release", revision: generated.revision },
      200,
    );
    const claimed = await call(
      reviewer,
      "PATCH",
      task,
      { action: "claim", revision: free.revision },
      200,
    );
    const moved = await call(
      manager,
      "PATCH",
      task,
      {
        action: "transfer",
        queueKey: "review",
        ownerId: assigned.id,
        reason: "Synthetic task transfer",
        revision: claimed.revision,
      },
      200,
    );
    expect(moved).toMatchObject({ queueKey: "review", ownerId: assigned.id });
    const assigneeView = await call(assigned, "GET", task, undefined, 200);
    expect(assigneeView.target).toBeNull();
    expect(assigneeView).not.toHaveProperty("workId");
    const extra = await call(
      manager,
      "POST",
      path + "/queue-tasks",
      {
        target: { kind: "enquiries", id: draft.id },
        queueKey: "intake",
        category: "details",
        priority: "NORMAL",
        ownerId: null,
        dueAt: new Date(Date.now() + 300000).toISOString(),
        nextAction: "Synthetic manual task",
      },
      201,
    );
    await call(
      manager,
      "POST",
      path + "/queue-tasks/bulk",
      {
        action: "claim",
        reason: "Claim both",
        records: [
          { id: extra.id, revision: extra.revision },
          { id: moved.id, revision: moved.revision },
        ],
      },
      409,
    );
    expect(
      (await db.crmQueueTask.findUnique({ where: { id: extra.id } })).ownerId,
    ).toBeNull();
    const exceptions = path + "/exceptions";
    const reported = await call(
      reviewer,
      "POST",
      exceptions,
      {
        target: { kind: "enquiries", id: draft.id },
        category: "internal",
        classification: "INTERNAL_TRANSIENT",
        reason: "Synthetic internal correction check",
      },
      201,
    );
    const route = exceptions + "/" + reported.id;
    const retry = await call(
      reviewer,
      "PATCH",
      route,
      {
        action: "retry",
        revision: reported.revision,
        reason: "Synthetic bounded retry",
      },
      200,
    );
    expect(retry).toMatchObject({ state: "MANUAL_REVIEW", attempts: 1 });
    expect(
      await db.crmQueueTask.count({
        where: {
          organizationId: org.id,
          originKey: "enquiry-correction:" + draft.id,
        },
      }),
    ).toBe(1);
    await call(
      reviewer,
      "PATCH",
      route,
      {
        action: "retry",
        revision: retry.revision,
        reason: "Synthetic duplicate retry",
      },
      409,
    );
    const resolved = await call(
      reviewer,
      "PATCH",
      route,
      {
        action: "resolve",
        revision: retry.revision,
        reason: "Synthetic review complete",
        evidence: "SYNTHETIC-941",
      },
      200,
    );
    const reopened = await call(
      reviewer,
      "PATCH",
      route,
      {
        action: "reopen",
        revision: resolved.revision,
        reason: "Synthetic second review",
        evidence: "SYNTHETIC-942",
      },
      200,
    );
    expect(reopened).toMatchObject({ state: "MANUAL_REVIEW", attempts: 1 });
    const manual = await call(
      reviewer,
      "POST",
      exceptions,
      {
        target: { kind: "enquiries", id: draft.id },
        category: "manual",
        classification: "AMBIGUOUS_EXTERNAL",
        reason: "Synthetic ambiguous reference",
      },
      201,
    );
    await call(
      reviewer,
      "PATCH",
      exceptions + "/" + manual.id,
      { action: "retry", revision: manual.revision, reason: "Retry attempted" },
      409,
    );
    await call(
      manager,
      "PATCH",
      path + "/enquiries/" + draft.id,
      {
        ...enquiryInput(fixture, sample.customer.id),
        revision: draft.revision,
      },
      200,
    );
    expect(
      (await db.crmQueueTask.findUnique({ where: { id: generated.id } })).state,
    ).toBe("COMPLETED");
    expect(
      (await db.crmWork.findUnique({ where: { id: draft.id } })).ownerId,
    ).toBe(manager.id);
  }, 30_000);
});
