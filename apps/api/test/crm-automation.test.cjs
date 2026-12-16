const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parseEnv } = require("node:util");
const { crmAutomation, employeePermissions } = require("@insurance/contracts");
const {
  addBusinessMinutes,
  remainingBusinessMinutes,
} = require("../dist/crm-business-calendar");
const { CrmAutomationService } = require("../dist/crm-automation");
const { createCrmFixture, enquiryInput } = require("./crm-fixture.cjs");

const calendar = {
  key: "branch_hours",
  timeZone: "America/New_York",
  days: [1, 2, 3, 4, 5],
  startMinute: 540,
  endMinute: 1020,
  holidays: ["2026-12-14"],
};
const template = {
  key: "owner",
  title: "Synthetic intake",
  message: "Review the newly assigned work.",
};
const makePolicy = () => ({
  enabled: true,
  failureQueue: "intake",
  routing: [],
  calendars: [calendar],
  policies: [],
  rules: [],
  templates: [template],
});

test("counts business time through a weekend, holiday and daylight saving gap or fold", () => {
  const start = new Date("2026-12-11T21:30:00Z");
  const due = addBusinessMinutes(calendar, start, 90);
  expect(due.toISOString()).toBe("2026-12-15T15:00:00.000Z");
  expect(remainingBusinessMinutes(calendar, start, due)).toBe(90);
  expect(addBusinessMinutes(calendar, due, -90)).toEqual(start);
  const sunday = { ...calendar, days: [0], startMinute: 60, endMinute: 240 };
  expect(
    addBusinessMinutes(
      sunday,
      new Date("2026-03-08T06:30:00Z"),
      90,
    ).toISOString(),
  ).toBe("2026-03-08T08:00:00.000Z");
  expect(
    remainingBusinessMinutes(
      sunday,
      new Date("2026-11-01T05:00:00Z"),
      new Date("2026-11-01T07:00:00Z"),
    ),
  ).toBe(120);
});

test("rejects unregistered actions, unknown time zones, dangling templates and routing loops", () => {
  const policy = makePolicy();
  for (const patch of [
    { calendars: [{ ...calendar, timeZone: "Local station" }] },
    {
      rules: [
        {
          key: "loop",
          event: "ASSIGNMENT_CHANGED",
          match: {},
          actions: [{ kind: "ROUTE" }],
        },
      ],
    },
    {
      rules: [
        {
          key: "script",
          event: "ENQUIRY_CREATED",
          match: {},
          actions: [{ kind: "SQL", sql: "SELECT 1" }],
        },
      ],
    },
    {
      rules: [
        {
          key: "unknown",
          event: "ENQUIRY_CREATED",
          match: {},
          actions: [{ kind: "NOTIFY", template: "missing" }],
        },
      ],
    },
  ])
    expect(crmAutomation.safeParse({ ...policy, ...patch }).success).toBe(
      false,
    );
});

const integration = process.env.RUN_DB_TESTS === "1" ? describe : describe.skip;
integration("governed CRM automation", () => {
  let fixture,
    worker,
    otherWorker,
    policy,
    where,
    automationVersion,
    operationsVersion;
  const endOfWorkday = new Date("2031-01-15T22:00:00Z");
  beforeAll(async () => {
    for (const [key, value] of Object.entries(
      parseEnv(readFileSync(resolve(__dirname, "../../../.env"), "utf8")),
    ))
      process.env[key] ??= value;
    fixture = await createCrmFixture({
      seed: true,
      password: "Fixture-only synthetic password",
    });
    where = { organizationId: fixture.org.id };
    worker = fixture.app.get(CrmAutomationService);
    otherWorker = new CrmAutomationService(
      worker.db,
      worker.config,
      worker.auth,
    );
    operationsVersion = await fixture.publish("crm-operations", "workspace", {
      approvals: [
        {
          operation: "assign-lead",
          unitId: null,
          condition: "ALWAYS",
          expiresHours: 24,
          evidenceRequired: false,
          steps: [
            {
              label: "Independent lead review",
              roleId: fixture.reviewer.roleId,
            },
          ],
        },
      ],
      queues: [
        {
          key: "intake",
          label: "Synthetic intake",
          unitId: null,
          categories: ["details", "automation_routing"],
        },
      ],
      enquiryCorrection: {
        queueKey: "intake",
        category: "details",
        priority: "NORMAL",
        dueHours: 24,
      },
      exceptions: [],
    });
    policy = makePolicy();
    policy.routing = [
      {
        key: "north_round_robin",
        order: 1,
        match: { unitId: fixture.north.id },
        strategy: "ROUND_ROBIN",
        skills: ["intake"],
        fallbackQueue: "intake",
        eligibility: [fixture.manager, fixture.reviewer].map(({ id }) => ({
          employeeId: id,
          skills: ["intake"],
        })),
      },
      {
        key: "south_fallback",
        order: 2,
        match: { unitId: fixture.south.id },
        strategy: "LEAST_WORKLOAD",
        skills: ["intake"],
        fallbackQueue: "intake",
        eligibility: [],
      },
    ];
    policy.rules = [
      {
        key: "new_intake",
        event: "ENQUIRY_CREATED",
        match: { unitId: fixture.north.id },
        actions: [
          { kind: "NOTIFY", template: "owner" },
          {
            kind: "TASK",
            queue: "intake",
            category: "details",
            title: "Synthetic task",
            dueMinutes: 60,
          },
        ],
      },
      {
        key: "task_created",
        event: "TASK_CREATED",
        match: {},
        actions: [
          {
            kind: "TASK",
            queue: "intake",
            category: "details",
            title: "Synthetic task review",
            dueMinutes: 60,
          },
        ],
      },
      {
        key: "task_overdue",
        event: "TASK_OVERDUE",
        match: {},
        actions: [
          {
            kind: "ESCALATE",
            roleId: fixture.reviewer.roleId,
            template: "owner",
            task: {
              queue: "intake",
              category: "details",
              title: "Synthetic escalation",
              dueMinutes: 60,
            },
          },
        ],
      },
    ];
    policy.policies = [
      {
        kind: "FOLLOW_UP",
        priority: "NORMAL",
        calendar: "branch_hours",
        targetMinutes: 90,
        pauseReasons: ["awaiting_details"],
        reminders: [{ beforeMinutes: 30, template: "owner" }],
        escalation: [
          {
            afterMinutes: 10,
            roleId: fixture.reviewer.roleId,
            template: "owner",
          },
        ],
      },
    ];
    automationVersion = await fixture.publish(
      "crm-automation",
      "workspace",
      policy,
    );
  }, 60_000);

  afterAll(async () => fixture?.close({ cleanup: true }), 30_000);

  async function enqueue(extra = {}) {
    const { manager, path, call, north, sample } = fixture;
    return call(
      manager,
      "POST",
      path + "/enquiries",
      {
        ...enquiryInput(fixture, sample.customer.id),
        unitId: north.id,
        ...extra,
      },
      201,
    );
  }

  async function drain() {
    for (let index = 0; index < 20; index++) {
      const results = await Promise.all([
        worker.processOne(),
        otherWorker.processOne(),
      ]);
      if (results.every((result) => !result)) return;
    }
    throw new Error("Automation did not settle");
  }

  test("uses independent publication, previews without writes, and distributes concurrent events once across workers", async () => {
    const { path, call, manager, outsider, db } = fixture;
    const enquiries = await Promise.all(
      Array.from({ length: 4 }, () => enqueue()),
    );
    const route = path + "/enquiries/" + enquiries[0].id + "/preview-routing";
    await call(outsider, "POST", route, policy, 403);
    const preview = await call(manager, "POST", route, policy, 201);
    expect(preview.eligibleCount).toBe(2);
    expect(await db.crmRoutingDecision.count({ where })).toBe(0);
    await drain();
    const decisions = await db.crmRoutingDecision.findMany({ where });
    expect(new Set(decisions.map(({ workId }) => workId)).size).toBe(4);
    expect(
      decisions.filter(({ assigneeId }) => assigneeId === manager.id),
    ).toHaveLength(2);
    expect(await db.crmNotification.count({ where })).toBe(4);
    expect(
      await db.crmQueueTask.count({
        where: { ...where, originKey: { startsWith: "automation:" } },
      }),
    ).toBe(4);
    await drain();
    expect(await db.crmNotification.count({ where })).toBe(4);
    const inbox = await call(
      manager,
      "GET",
      path + "/notifications",
      undefined,
      200,
    );
    expect(inbox).toHaveLength(2);
    await call(
      manager,
      "PATCH",
      path + "/notifications/" + inbox[0].id + "/read",
      undefined,
      200,
    );
    expect(
      (
        await call(manager, "GET", path + "/notifications", undefined, 200)
      ).find(({ id }) => id === inbox[0].id).readAt,
    ).toBeTruthy();
    await call(
      fixture.reviewer,
      "PATCH",
      path + "/notifications/" + inbox[0].id + "/unread",
      undefined,
      404,
    );
  }, 45_000);

  test("routes to fallback with no eligible employee and preserves the existing correction task", async () => {
    const { call, manager, south, db, path } = fixture;
    const creator = await fixture.actor(
      fixture.org,
      "south-intake",
      ["crm.records", "crm.write"],
      { unitId: south.id, assured: true },
    );
    const draft = await call(
      creator,
      "POST",
      path + "/enquiries",
      {
        ...enquiryInput(fixture, null),
        unitId: south.id,
        state: "DRAFT",
        requirement: null,
      },
      201,
    );
    await drain();
    expect(
      await db.crmRoutingDecision.findFirst({
        where: { ...where, workId: draft.id },
      }),
    ).toMatchObject({ assigneeId: null, queueKey: "intake" });
    expect(
      await db.crmQueueTask.count({ where: { ...where, workId: draft.id } }),
    ).toBe(2);
    await call(manager, "GET", path + "/enquiries/" + draft.id, undefined, 200);
  }, 30_000);

  test("pauses and resumes a pinned SLA and delivers one authorized escalation across workers", async () => {
    const { call, db, manager, path, sample, reviewer } = fixture;
    const lead = path + "/leads/" + sample.lead.id;
    await call(
      manager,
      "POST",
      lead + "/actions",
      {
        action: "task",
        label: "Follow up",
        dueAt: endOfWorkday.toISOString(),
      },
      201,
    );
    const sla = await db.crmSla.findFirstOrThrow({
      where: { ...where, kind: "FOLLOW_UP" },
    });
    const endpoint = path + "/work/" + sample.lead.id + "/sla/" + sla.id;
    await call(
      manager,
      "POST",
      endpoint,
      { action: "pause", reason: "awaiting_details" },
      201,
    );
    expect(
      (await db.crmSla.findUnique({ where: { id: sla.id } })).nextAt,
    ).toBeNull();
    await call(manager, "POST", endpoint, { action: "resume" }, 201);
    await Promise.all([
      worker.processSchedule(endOfWorkday),
      otherWorker.processSchedule(endOfWorkday),
    ]);
    await drain();
    expect(
      await db.crmNotification.count({
        where: { ...where, effectKey: sla.id + ":warning:30" },
      }),
    ).toBe(1);
    expect(
      await db.crmQueueTask.findMany({
        where: {
          ...where,
          workId: sample.lead.id,
          originKey: { startsWith: "automation-escalation:" },
        },
        select: { ownerId: true },
      }),
    ).toEqual([{ ownerId: reviewer.id }]);
    expect(
      await db.crmAutomationEvent.count({
        where: { ...where, type: "TASK_CREATED" },
      }),
    ).toBe(1);
    expect(await db.crmSla.findUnique({ where: { id: sla.id } })).toMatchObject(
      {
        originalDueAt: sla.dueAt,
        breachAt: expect.any(Date),
        nextAt: null,
      },
    );
    expect(
      await db.crmNotification.count({
        where: {
          ...where,
          effectKey: sla.id + ":escalation:10",
          recipientId: reviewer.id,
        },
      }),
    ).toBe(1);
    await call(
      manager,
      "POST",
      endpoint,
      { action: "pause", reason: "awaiting_details" },
      409,
    );
  }, 30_000);

  test("rolls back partial effects, dead-letters, requires an authorized claim, then re-drives once", async () => {
    const { db, call, path, assigned, manager } = fixture;
    await drain();
    const enquiry = await enqueue();
    const execute = worker.execute.bind(worker);
    worker.execute = async (...args) => {
      await execute(...args);
      throw new Error("Synthetic transaction interruption");
    };
    try {
      for (let i = 0; i < 4; i++)
        await worker.processOne(
          new Date(Date.now() + 60_000 * (2 ** (i + 1) - 1)),
        );
    } finally {
      worker.execute = execute;
    }
    const event = await db.crmAutomationEvent.findFirstOrThrow({
      where: { ...where, targetId: enquiry.id },
    });
    expect(event).toMatchObject({
      attempts: 4,
      status: "DEAD",
      exceptionId: expect.any(String),
    });
    expect(
      await db.crmRoutingDecision.count({
        where: { ...where, workId: enquiry.id },
      }),
    ).toBe(0);
    const endpoint = path + "/exceptions/" + event.exceptionId;
    const reason = "Synthetic recovery verified";
    await call(assigned, "POST", endpoint + "/redrive", { reason }, 404);
    const item = await call(manager, "GET", endpoint, undefined, 200);
    await call(
      manager,
      "PATCH",
      endpoint,
      { action: "claim", revision: item.revision, reason },
      200,
    );
    await call(manager, "POST", endpoint + "/redrive", { reason }, 201);
    await drain();
    expect(
      await db.crmAutomationEvent.findUnique({ where: { id: event.id } }),
    ).toMatchObject({ status: "DONE", recoveryCount: 1 });
    expect(
      await db.crmRoutingDecision.count({
        where: { ...where, workId: enquiry.id },
      }),
    ).toBe(1);
  }, 45_000);

  test("uses current E3 and E4 guards for workflow commands from an active session", async () => {
    const { db, call, manager, reviewer, path } = fixture;
    expect(operationsVersion.id).toBeTruthy();
    automationVersion = await fixture.publish(
      "crm-automation",
      "workspace",
      {
        ...policy,
        routing: [],
        policies: [],
        rules: [
          {
            key: "advance",
            event: "LEAD_CONVERTED",
            match: { priority: "NORMAL" },
            actions: [{ kind: "ADVANCE_LEAD", from: "new", to: "contacted" }],
          },
          {
            key: "seek_review",
            event: "LEAD_CONVERTED",
            match: { priority: "HIGH" },
            actions: [
              { kind: "REQUEST_LEAD_ASSIGNMENT", employeeId: reviewer.id },
            ],
          },
        ],
      },
      automationVersion.id,
    );
    async function convert(priority) {
      const enquiry = await enqueue({ priority });
      return call(
        manager,
        "POST",
        path + "/enquiries/" + enquiry.id + "/actions",
        { action: "convert", revision: enquiry.revision },
        201,
      );
    }
    const staged = await convert("NORMAL");
    const approvalLead = await convert("HIGH");
    await drain();
    expect(
      await db.crmWork.findUnique({ where: { id: staged.id } }),
    ).toMatchObject({ stage: "contacted" });
    expect(
      await db.crmWork.findUnique({ where: { id: approvalLead.id } }),
    ).toMatchObject({ ownerId: manager.id });
    expect(
      await db.crmApproval.findFirst({
        where: { ...where, workId: approvalLead.id },
      }),
    ).toMatchObject({
      state: "PENDING",
      makerId: manager.id,
      operation: "assign-lead",
    });
  }, 45_000);

  test("least workload re-evaluates per committed assignment and suspension reroutes eligible open enquiries", async () => {
    const { db, call, org, manager, reviewer, path } = fixture;
    await fixture.publish(
      "crm-automation",
      "workspace",
      {
        ...policy,
        rules: [],
        policies: [],
        routing: [
          {
            ...policy.routing[0],
            key: "least_workload",
            strategy: "LEAST_WORKLOAD",
          },
        ],
      },
      automationVersion.id,
    );
    const [first, second] = await Promise.all([enqueue(), enqueue()]);
    const candidates = [manager.id, reviewer.id].sort();
    const workloads = new Map(
      await Promise.all(
        candidates.map(async (ownerId) => [
          ownerId,
          await db.crmWork.count({
            where: {
              ...where,
              ownerId,
              OR: [
                { kind: "ENQUIRY", enquiryState: { in: ["OPEN", "DRAFT"] } },
                { kind: "LEAD", lostReason: null },
              ],
            },
          }),
        ]),
      ),
    );
    await drain();
    const decisions = await db.crmRoutingDecision.findMany({
      where: { ...where, workId: { in: [first.id, second.id] } },
      orderBy: { createdAt: "asc" },
    });
    expect(decisions).toHaveLength(2);
    for (const { previousOwner, assigneeId } of decisions) {
      workloads.set(previousOwner, workloads.get(previousOwner) - 1);
      const expected = [...candidates].sort(
        (a, b) => workloads.get(a) - workloads.get(b) || a.localeCompare(b),
      )[0];
      expect(assigneeId).toBe(expected);
      workloads.set(assigneeId, workloads.get(assigneeId) + 1);
    }
    const records = await db.crmWork.findMany({
      where: { ...where, id: { in: [first.id, second.id] } },
    });
    expect(records).toHaveLength(2);
    expect(
      records.every(({ ownerId }) =>
        [manager.id, reviewer.id].includes(ownerId),
      ),
    ).toBe(true);
    const owner = records[0].ownerId === reviewer.id ? reviewer : manager;
    const remaining = owner.id === reviewer.id ? manager : reviewer;
    const suspendAdmin = await fixture.actor(
      org,
      "suspend-admin",
      [employeePermissions.accounts],
      { assured: true },
    );
    const employee = await db.employee.findUniqueOrThrow({
      where: { userId: owner.id },
    });
    // Employee accounts with active role grants require those grants to be ended before suspension.
    await db.roleGrant.update({
      where: { id: owner.grantId },
      data: { effectiveUntil: new Date() },
    });
    await call(
      suspendAdmin,
      "POST",
      "/v1/organizations/" + org.id + "/employees/" + employee.id + "/account",
      { action: "suspend" },
      201,
    );
    await call(owner, "GET", path + "/notifications", undefined, 401);
    await drain();
    const result = await db.crmWork.findUnique({
      where: { id: records[0].id },
    });
    expect(result).toMatchObject({
      ownerId: remaining.id,
      source: records[0].source,
      campaignRef: records[0].campaignRef,
    });
    expect(
      await db.crmRoutingDecision.count({
        where: { ...where, workId: records[0].id },
      }),
    ).toBe(2);
  }, 60_000);
});
