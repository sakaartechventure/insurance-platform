import { randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import {
  crmPermissions,
  type AutomationEventType,
  type CrmAutomation,
  type SlaKind,
} from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import {
  AuthorizationService,
  coversScope,
  currentGrant,
  organizationParents,
} from "./auth/authorization";
import { activeSession } from "./auth/auth.service";
import { crmAccess, type CrmContext, type Tx } from "./crm-access";
import { submitApproval } from "./crm-approvals";
import { advanceLead } from "./crm-lead-stage";
import {
  addBusinessMinutes,
  remainingBusinessMinutes,
} from "./crm-business-calendar";
import { ConfigurationService } from "./configuration-service";
import { crmForm } from "./crm-forms";
import { Database } from "./infrastructure";

type Policy = { id: string; payload: CrmAutomation };
type Event = Prisma.CrmAutomationEventGetPayload<object>;
type Work = Prisma.CrmWorkGetPayload<object>;
type Sla = Prisma.CrmSlaGetPayload<object>;
type Target = {
  id: string;
  workId: string | null;
  unitId: string | null;
  ownerId: string | null;
  priority: string;
};
type Match = CrmAutomation["rules"][number]["match"];
const matches = (
  match: Match,
  target: Target,
  work: Work | null,
  productId?: string,
) =>
  (match.unitId === undefined || match.unitId === target.unitId) &&
  (match.categoryId === undefined || match.categoryId === work?.categoryId) &&
  (match.productId === undefined || match.productId === productId) &&
  (match.source === undefined || match.source === work?.source) &&
  (match.channel === undefined || match.channel === work?.channel) &&
  (match.priority === undefined || match.priority === target.priority) &&
  (match.stage === undefined || match.stage === work?.stage);
const openWork = {
  OR: [
    { kind: "ENQUIRY", enquiryState: { in: ["OPEN", "DRAFT"] } },
    { kind: "LEAD", lostReason: null },
  ],
} satisfies Prisma.CrmWorkWhereInput;
const openTasks = ["PENDING", "IN_PROGRESS", "BLOCKED"] as const;
const retryLimit = 4;
const minute = 60_000;

export async function lockAutomationOrg(tx: Tx, org: string) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org}::uuid FOR UPDATE`;
}

@Injectable()
export class CrmAutomationService {
  private readonly log = new Logger("CrmAutomation");

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ConfigurationService) private readonly config: ConfigurationService,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
  ) {}

  async publication(tx: Tx, org: string, at?: Date) {
    const policy = await this.config.resolveCrmAutomation(tx, org, at);
    return policy?.payload.enabled ? policy : undefined;
  }

  async emit(
    tx: Tx,
    ctx: CrmContext,
    type: AutomationEventType,
    targetId: string,
    key: string,
    policy?: Policy,
  ) {
    policy ??= await this.publication(tx, ctx.org);
    if (
      !policy ||
      (type !== "ENQUIRY_CREATED" &&
        type !== "OWNER_UNAVAILABLE" &&
        !policy.payload.rules.some((rule) => rule.event === type))
    )
      return;
    await tx.crmAutomationEvent.createMany({
      data: {
        organizationId: ctx.org,
        versionId: policy.id,
        targetId,
        type,
        eventKey: type + ":" + key,
        actorId: ctx.actor.userId,
        actorSessionId: ctx.actor.sessionId,
        correlationId: ctx.actor.correlationId ?? randomUUID(),
      },
      skipDuplicates: true,
    });
  }

  async ownerUnavailable(tx: Tx, ctx: CrmContext, ownerId: string) {
    const policy = await this.publication(tx, ctx.org);
    if (!policy) return;
    const affected = await tx.crmWork.findMany({
      where: {
        organizationId: ctx.org,
        ownerId,
        kind: "ENQUIRY",
        enquiryState: { in: ["DRAFT", "OPEN"] },
      },
      select: { id: true, revision: true },
    });
    for (const { id, revision } of affected)
      await this.emit(
        tx,
        ctx,
        "OWNER_UNAVAILABLE",
        id,
        id + ":" + revision,
        policy,
      );
  }

  private async staff(
    tx: Tx,
    org: string,
    unitId: string | null,
    roleId?: string,
    departmentId?: string,
    supervisor = false,
  ) {
    const now = new Date();
    const membership = {
      organizationId: org,
      effectiveFrom: { lte: now },
      OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
    };
    if (
      unitId &&
      !(await tx.orgUnit.count({
        where: { id: unitId, organizationId: org, active: true },
      }))
    )
      return [];
    if (
      departmentId &&
      !(await tx.orgUnit.count({
        where: { id: departmentId, organizationId: org, active: true },
      }))
    )
      return [];
    const [parents, grants] = await Promise.all([
      organizationParents(tx, org),
      tx.roleGrant.findMany({
        where: {
          organizationId: org,
          ...currentGrant(now),
          roleId,
          role: {
            active: true,
            organization: { active: true },
            permissions: {
              some: {
                permissionCode: {
                  in: [crmPermissions.records, crmPermissions.assigned],
                },
              },
            },
            ...(supervisor && {
              AND: [
                {
                  permissions: {
                    some: { permissionCode: crmPermissions.assign },
                  },
                },
              ],
            }),
          },
          user: {
            status: "ACTIVE",
            employee: { organizationId: org, status: "ACTIVE" },
            memberships: { some: { ...membership, unitId } },
            ...(departmentId && {
              AND: [
                {
                  memberships: {
                    some: { ...membership, unitId: departmentId },
                  },
                },
              ],
            }),
          },
        },
        orderBy: { userId: "asc" },
        select: { userId: true, unitId: true, descendants: true },
      }),
    ]);
    return [
      ...new Set(
        grants
          .filter((grant) =>
            coversScope(grant, { unitId, descendants: false }, parents),
          )
          .map(({ userId }) => userId),
      ),
    ];
  }

  private async pinnedProduct(
    tx: Tx,
    org: string,
    work: Work | null,
    matches: Match[],
  ) {
    if (
      !work?.formKey ||
      !work.formVersionId ||
      !matches.some(({ productId }) => productId)
    )
      return;
    return (
      await crmForm(
        this.config,
        tx,
        org,
        { key: work.formKey, versionId: work.formVersionId },
        "historical",
      )
    ).productId;
  }

  private async routingChoice(
    tx: Tx,
    org: string,
    policy: Policy,
    work: Work,
    productId?: string,
  ) {
    const rule = [...policy.payload.routing]
      .sort((a, b) => a.order - b.order)
      .find(({ match }) =>
        matches(match, { ...work, workId: work.id }, work, productId),
      );
    if (!rule) return;
    const candidates = await this.staff(
      tx,
      org,
      work.unitId,
      rule.roleId,
      rule.departmentId,
    );
    const now = new Date().toISOString();
    const roster = new Map(
      rule.eligibility.map((item) => [item.employeeId, item]),
    );
    const eligible = candidates.filter((id) => {
      const entry = roster.get(id);
      return (
        (!roster.size || !!entry) &&
        (!entry?.availableFrom || entry.availableFrom <= now) &&
        (!entry?.availableUntil || entry.availableUntil > now) &&
        rule.skills.every((skill) => entry?.skills.includes(skill))
      );
    });
    const placement = {
      organizationId: org,
      ruleKey: rule.key,
      scopeKey: work.unitId ?? "organization",
    };
    const counts =
      rule.maxWorkload || rule.strategy === "LEAST_WORKLOAD"
        ? await tx.crmWork.groupBy({
            by: ["ownerId"],
            where: {
              ...openWork,
              organizationId: org,
              ownerId: { in: eligible },
              id: { not: work.id },
            },
            _count: { _all: true },
          })
        : [];
    const workload = new Map(
      counts.map(({ ownerId, _count }) => [ownerId, _count._all]),
    );
    const available = eligible.filter(
      (id) => (workload.get(id) ?? 0) < (rule.maxWorkload ?? Infinity),
    );
    let assigneeId: string | undefined;
    switch (rule.strategy) {
      case "ROUND_ROBIN": {
        const cursor = await tx.crmRoutingCursor.findUnique({
          where: { organizationId_ruleKey_scopeKey: placement },
        });
        assigneeId =
          available.find((id) => !cursor || id > cursor.lastAssigneeId) ??
          available[0];
        break;
      }
      case "LEAST_WORKLOAD":
        assigneeId = available.sort(
          (a, b) =>
            (workload.get(a) ?? 0) - (workload.get(b) ?? 0) ||
            a.localeCompare(b),
        )[0];
        break;
      case "CUSTOMER_OWNER": {
        const customer =
          work.customerId &&
          (await tx.crmParty.findFirst({
            where: {
              organizationId: org,
              id: work.customerId,
              status: { not: "INACTIVE" },
            },
            select: { ownerId: true },
          }));
        if (customer && available.includes(customer.ownerId))
          assigneeId = customer.ownerId;
        break;
      }
      case "EXPLICIT":
        assigneeId = available.find((id) => id === rule.employeeId);
        break;
      case "QUEUE":
        break;
    }
    return {
      rule,
      placement,
      assigneeId: assigneeId ?? null,
      eligibleCount: available.length,
    };
  }

  async previewRouting(
    tx: Tx,
    org: string,
    work: Work,
    payload: CrmAutomation,
  ) {
    const productId = await this.pinnedProduct(
      tx,
      org,
      work,
      [...payload.routing, ...payload.rules].map(({ match }) => match),
    );
    const decision = await this.routingChoice(
      tx,
      org,
      { id: "", payload },
      work,
      productId,
    );
    return (
      decision && {
        ruleKey: decision.rule.key,
        eligibleCount: decision.eligibleCount,
        assigneeId: decision.assigneeId,
        queueKey: decision.assigneeId ? null : decision.rule.fallbackQueue,
        rules: payload.rules
          .filter(
            ({ event, match }) =>
              event === "ENQUIRY_CREATED" &&
              matches(match, { ...work, workId: work.id }, work, productId),
          )
          .map(({ key }) => key),
      }
    );
  }

  private async queueTask(
    tx: Tx,
    event: Event,
    target: Target,
    input: {
      originKey: string;
      queue: string;
      category: string;
      title: string;
      dueAt: Date;
      ownerId?: string;
    },
  ) {
    const policy = await this.config.resolveCrmOperations(
      tx,
      event.organizationId,
    );
    if (
      !policy?.payload.queues.some(
        ({ key, unitId, categories }) =>
          key === input.queue &&
          (unitId === null || unitId === target.unitId) &&
          categories.includes(input.category),
      )
    )
      throw new Error("E4_QUEUE_UNAVAILABLE");
    await tx.crmQueueTask.create({
      data: {
        originKey: input.originKey,
        dueAt: input.dueAt,
        category: input.category,
        queueKey: input.queue,
        nextAction: input.title,
        organizationId: event.organizationId,
        versionId: policy.id,
        unitId: target.unitId,
        ownerId: input.ownerId,
        workId: target.workId,
        priority: "NORMAL",
        events: {
          create: {
            actorId: event.actorId,
            action: "automation-created",
            details: { eventId: event.id },
            revision: 1,
          },
        },
      },
    });
  }

  private async route(
    tx: Tx,
    event: Event,
    policy: Policy,
    work: Work,
    productId?: string,
  ) {
    const org = event.organizationId;
    if (
      work.kind !== "ENQUIRY" ||
      !["DRAFT", "OPEN"].includes(work.enquiryState ?? "")
    )
      return;
    // A later deliberate assignment takes precedence over a queued initial routing decision.
    if (
      event.type === "ENQUIRY_CREATED" &&
      (await tx.crmActivity.count({
        where: {
          organizationId: org,
          workId: work.id,
          action: "assigned",
          createdAt: { gte: event.createdAt },
        },
      }))
    )
      return;
    if (
      event.type === "OWNER_UNAVAILABLE" &&
      (await this.staff(tx, org, work.unitId)).includes(work.ownerId)
    )
      return;
    const choice = await this.routingChoice(tx, org, policy, work, productId);
    if (!choice) return;
    const { rule, placement, assigneeId } = choice;
    const previousOwner = work.ownerId;
    if (assigneeId) {
      if (rule.strategy === "ROUND_ROBIN") {
        await tx.crmRoutingCursor.upsert({
          where: { organizationId_ruleKey_scopeKey: placement },
          create: { ...placement, lastAssigneeId: assigneeId },
          update: { lastAssigneeId: assigneeId },
        });
      }
      if (assigneeId !== work.ownerId) {
        await tx.crmWork.update({
          where: { id: work.id },
          data: { ownerId: assigneeId, revision: { increment: 1 } },
        });
        await tx.crmActivity.create({
          data: {
            organizationId: org,
            workId: work.id,
            actorId: event.actorId,
            action: "automatically-assigned",
            metadata: {
              fromOwnerId: work.ownerId,
              toOwnerId: assigneeId,
              eventId: event.id,
              versionId: policy.id,
            },
          },
        });
        const correction = await tx.crmQueueTask.findFirst({
          where: {
            organizationId: org,
            workId: work.id,
            originKey: "enquiry-correction:" + work.id,
            ownerId: work.ownerId,
            state: { in: [...openTasks] },
          },
        });
        if (correction)
          await tx.crmQueueTask.update({
            where: { id: correction.id },
            data: {
              ownerId: assigneeId,
              revision: { increment: 1 },
              events: {
                create: {
                  actorId: event.actorId,
                  action: "automation-transfer",
                  revision: correction.revision + 1,
                  details: {
                    fromOwnerId: work.ownerId,
                    toOwnerId: assigneeId,
                    eventId: event.id,
                  },
                },
              },
            },
          });
        work.ownerId = assigneeId;
      }
    } else {
      await this.queueTask(
        tx,
        event,
        { ...work, workId: work.id },
        {
          originKey: "automation-route:" + event.id,
          queue: rule.fallbackQueue,
          category: "automation_routing",
          title: "Review enquiry routing",
          dueAt: new Date(),
        },
      );
    }
    await tx.crmRoutingDecision.create({
      data: {
        organizationId: org,
        eventId: event.id,
        workId: work.id,
        versionId: policy.id,
        ruleKey: rule.key,
        previousOwner,
        assigneeId,
        queueKey: assigneeId ? null : rule.fallbackQueue,
      },
    });
  }

  private async notify(
    tx: Tx,
    org: string,
    policy: Policy,
    target: Target,
    effectKey: string,
    templateKey: string,
    roleId?: string,
  ) {
    // In-app delivery is limited to current employees with CRM access. This path does not contact customers.
    const eligible = await this.staff(
      tx,
      org,
      target.unitId,
      roleId,
      undefined,
      Boolean(roleId),
    );
    const recipients = roleId
      ? eligible
      : eligible.filter((id) => id === target.ownerId);
    const template = policy.payload.templates.find(
      ({ key }) => key === templateKey,
    );
    if (!template || !recipients.length) return [];
    await tx.crmNotification.createMany({
      skipDuplicates: true,
      data: recipients.map((recipientId) => ({
        organizationId: org,
        recipientId,
        versionId: policy.id,
        effectKey,
        title: template.title,
        message: template.message,
      })),
    });
    return recipients;
  }

  private async target(
    tx: Tx,
    org: string,
    kind: string,
    id: string,
  ): Promise<Target | null> {
    const where = { organizationId: org, id };
    if (kind === "TASK" || kind === "CORRECTION_REQUIRED")
      return tx.crmQueueTask.findFirst({ where });
    if (kind === "APPROVAL") {
      const item = await tx.crmApproval.findFirst({ where });
      return item && { ...item, ownerId: item.makerId, priority: "NORMAL" };
    }
    if (kind === "EXCEPTION") {
      const item = await tx.crmException.findFirst({ where });
      return item && { ...item, priority: "NORMAL" };
    }
    if (kind === "FOLLOW_UP") {
      const item = await tx.crmTask.findFirst({
        where,
        include: { work: true },
      });
      return item && { ...item.work, id: item.id, workId: item.workId };
    }
    const item = await tx.crmWork.findFirst({ where });
    return item && { ...item, workId: item.id };
  }

  async eventTarget(tx: Tx, event: Event) {
    const { type, organizationId: org, targetId } = event;
    const kind = type.startsWith("APPROVAL_")
      ? "APPROVAL"
      : type.startsWith("EXCEPTION_")
        ? "EXCEPTION"
        : type === "CORRECTION_REQUIRED"
          ? "CORRECTION_REQUIRED"
          : type.startsWith("TASK_")
            ? event.eventKey.includes(":FOLLOW_UP:")
              ? "FOLLOW_UP"
              : "TASK"
            : "WORK";
    return this.target(tx, org, kind, targetId);
  }

  private async leadCommand(
    tx: Tx,
    event: Event,
    work: Work | null,
    action: Extract<
      CrmAutomation["rules"][number]["actions"][number],
      { kind: "ADVANCE_LEAD" | "REQUEST_LEAD_ASSIGNMENT" }
    >,
  ) {
    const expected =
      event.type === "LEAD_CONVERTED"
        ? 1
        : Number(event.eventKey.split(":").at(-1));
    if (
      !work ||
      work.kind !== "LEAD" ||
      work.revision !== expected ||
      (action.kind === "ADVANCE_LEAD" && work.stage !== action.from)
    )
      return;
    const session =
      event.actorSessionId &&
      (await tx.session.findFirst({
        where: {
          id: event.actorSessionId,
          userId: event.actorId,
          ...activeSession(new Date()),
        },
        select: { id: true, tokenDigest: true },
      }));
    if (!session)
      throw new ForbiddenException("The initiating session is unavailable");
    const ctx = {
      org: event.organizationId,
      actor: {
        sessionId: session.id,
        userId: event.actorId,
        tokenDigest: session.tokenDigest,
        correlationId: event.correlationId,
      },
    };
    const access = await crmAccess(tx, this.auth, ctx);
    if (!access.writable(work) || !access.member(work.unitId))
      throw new ForbiddenException();
    const view = { ctx, tx, access };
    if (action.kind === "ADVANCE_LEAD") {
      const transition = await advanceLead(this.config, view, work, {
        revision: expected,
        stage: action.to,
      });
      await tx.crmActivity.create({
        data: {
          organizationId: ctx.org,
          workId: work.id,
          actorId: event.actorId,
          action: "stage-changed",
          metadata: {
            ...transition,
            eventId: event.id,
            versionId: event.versionId,
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: ctx.org,
          actorId: event.actorId,
          targetId: work.id,
          correlationId: event.correlationId,
          action: "crm.automation.stage-changed",
          reasonCode: "PUBLISHED_AUTOMATION",
        },
      });
      return;
    }
    if (action.employeeId === work.ownerId) return;
    access.require(crmPermissions.assign, work.unitId);
    if (
      !(await this.staff(tx, ctx.org, work.unitId)).includes(action.employeeId)
    )
      throw new ForbiddenException("The proposed assignee is unavailable");
    const approval = await submitApproval(
      this.config,
      view,
      {
        target: { kind: "leads", id: work.id },
        targetRevision: expected,
        command: {
          action: "assign",
          revision: expected,
          ownerId: action.employeeId,
          unitId: work.unitId,
        },
        reason: "Request created by published CRM automation",
      },
      async (_target, _command, guard) => {
        await guard(work);
      },
    );
    const row = await tx.crmApproval.findFirstOrThrow({
      where: { organizationId: ctx.org, id: approval.id },
    });
    await this.startSla(
      tx,
      ctx,
      "APPROVAL",
      { ...row, ownerId: row.makerId, priority: "NORMAL" },
      row.createdAt,
      row.expiresAt,
    );
  }

  private async execute(tx: Tx, event: Event, policy: Policy, target: Target) {
    const org = event.organizationId;
    const work = target.workId
      ? await tx.crmWork.findFirst({
          where: { organizationId: org, id: target.workId },
        })
      : null;
    const productId = await this.pinnedProduct(
      tx,
      org,
      work,
      [
        ...policy.payload.routing,
        ...policy.payload.rules.filter(
          ({ event: type }) => type === event.type,
        ),
      ].map(({ match }) => match),
    );
    if (work && ["ENQUIRY_CREATED", "OWNER_UNAVAILABLE"].includes(event.type)) {
      await this.route(tx, event, policy, work, productId);
      target.ownerId = work.ownerId;
    }
    const rules = policy.payload.rules.filter(
      ({ event: trigger, match }) =>
        trigger === event.type && matches(match, target, work, productId),
    );
    const actions = new Map(
      rules.flatMap(({ actions }) =>
        actions.map((action) => [JSON.stringify(action), action] as const),
      ),
    );
    if (
      [...actions.values()].filter(
        ({ kind }) =>
          kind === "ADVANCE_LEAD" || kind === "REQUEST_LEAD_ASSIGNMENT",
      ).length > 1
    )
      throw new ConflictException(
        "Overlapping lead commands require independent review",
      );
    for (const [index, action] of [...actions.values()].entries()) {
      const effectKey = event.id + ":" + index;
      if (action.kind === "TASK") {
        await this.queueTask(tx, event, target, {
          ...action,
          originKey: "automation:" + effectKey,
          dueAt: new Date(Date.now() + action.dueMinutes * minute),
        });
      } else if (action.kind === "NOTIFY" || action.kind === "ESCALATE") {
        const recipients = await this.notify(
          tx,
          org,
          policy,
          target,
          effectKey,
          action.template,
          action.kind === "ESCALATE" ? action.roleId : undefined,
        );
        if (action.kind === "ESCALATE" && action.task)
          await this.queueTask(tx, event, target, {
            ...action.task,
            originKey: "automation-escalation:" + effectKey,
            ownerId: recipients[0],
            dueAt: new Date(Date.now() + action.task.dueMinutes * minute),
          });
      } else if (
        action.kind === "ADVANCE_LEAD" ||
        action.kind === "REQUEST_LEAD_ASSIGNMENT"
      ) {
        await this.leadCommand(tx, event, work, action);
      }
    }
  }

  async processOne(now = new Date()) {
    const candidate = await this.db.crmAutomationEvent.findFirst({
      where: { status: "READY", nextAttemptAt: { lte: now } },
      orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    });
    if (!candidate) return false;
    const org = candidate.organizationId;
    try {
      await this.db.$transaction(
        async (tx) => {
          await lockAutomationOrg(tx, org);
          const event = await tx.crmAutomationEvent.findUnique({
            where: { id: candidate.id },
          });
          if (event?.status !== "READY" || event.nextAttemptAt > now) return;
          const [active, pinned, target] = await Promise.all([
            this.publication(tx, org, now),
            this.config.resolveCrmAutomation(tx, org, now, event.versionId),
            this.eventTarget(tx, event),
          ]);
          // Retiring a policy stops its outstanding actions. SLA history is handled independently.
          const runnable =
            active &&
            pinned &&
            target &&
            active.id === pinned.id &&
            (await this.config.syntheticConfigurationAvailable(tx, org));
          if (runnable) await this.execute(tx, event, pinned, target);
          if (runnable && event.exceptionId) {
            const item = await tx.crmException.findFirst({
              where: {
                organizationId: org,
                id: event.exceptionId,
                state: { not: "RESOLVED" },
              },
            });
            if (item)
              await tx.crmException.update({
                where: { id: item.id },
                data: {
                  state: "RESOLVED",
                  revision: { increment: 1 },
                  events: {
                    create: {
                      actorId: event.actorId,
                      action: "automation-recovered",
                      reason: "The controlled replay completed",
                      revision: item.revision + 1,
                    },
                  },
                },
              });
          }
          await tx.crmAutomationEvent.update({
            where: { id: event.id },
            data: { status: runnable ? "DONE" : "CANCELLED", finishedAt: now },
          });
        },
        { timeout: 15000 },
      );
    } catch {
      await this.recordFailure(candidate, now);
    }
    return true;
  }

  private async recordFailure(candidate: Event, now: Date) {
    const org = candidate.organizationId;
    await this.db.$transaction(async (tx) => {
      await lockAutomationOrg(tx, org);
      const event = await tx.crmAutomationEvent.findUnique({
        where: { id: candidate.id },
      });
      if (
        event?.status !== "READY" ||
        event.attempts !== candidate.attempts ||
        event.recoveryCount !== candidate.recoveryCount ||
        event.nextAttemptAt > now
      )
        return;
      const attempts = event.attempts + 1;
      const dead = attempts >= retryLimit;
      let exceptionId = event.exceptionId;
      if (dead && !exceptionId) {
        const target = await this.eventTarget(tx, event);
        const policy = await this.config.resolveCrmAutomation(
          tx,
          org,
          now,
          event.versionId,
        );
        if (policy) {
          const item = await tx.crmException.create({
            data: {
              organizationId: org,
              versionId: policy.id,
              queueKey: policy.payload.failureQueue,
              category: "automation-failed",
              classification: "INTERNAL_TRANSIENT",
              correlationId: event.correlationId,
              unitId: target?.unitId,
              workId: target?.workId,
              events: {
                create: {
                  actorId: event.actorId,
                  action: "automation-failed",
                  reason: "Automation exhausted its retry budget",
                  revision: 1,
                },
              },
            },
          });
          exceptionId = item.id;
        }
      }
      await tx.crmAutomationEvent.update({
        where: { id: event.id },
        data: {
          attempts,
          exceptionId,
          failureCode: "INTERNAL_ACTION_FAILED",
          status: dead ? "DEAD" : "READY",
          finishedAt: dead ? now : null,
          nextAttemptAt: new Date(now.getTime() + minute * 2 ** (attempts - 1)),
        },
      });
      this.log.warn(`Automation attempt failed [${event.id}, ${attempts}]`);
    });
  }

  private schedule(
    policy: Policy,
    sla: Pick<Sla, "kind" | "priority" | "dueAt" | "delivered">,
  ) {
    const rule = policy.payload.policies.find(
      (item) => item.kind === sla.kind && item.priority === sla.priority,
    );
    const calendar = policy.payload.calendars.find(
      ({ key }) => key === rule?.calendar,
    );
    if (!rule || !calendar)
      throw new ConflictException("The pinned SLA calendar is unavailable");
    const steps = [
      ...rule.reminders.map((item) => ({
        ...item,
        key: "warning:" + item.beforeMinutes,
        at: addBusinessMinutes(calendar, sla.dueAt, -item.beforeMinutes),
        roleId: undefined,
      })),
      { key: "breach", at: sla.dueAt, template: undefined, roleId: undefined },
      ...rule.escalation.map((item) => ({
        ...item,
        key: "escalation:" + item.afterMinutes,
        at: addBusinessMinutes(calendar, sla.dueAt, item.afterMinutes),
      })),
    ]
      .filter(({ key }) => !sla.delivered.includes(key))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    return { rule, calendar, steps };
  }

  async startSla(
    tx: Tx,
    ctx: CrmContext,
    kind: SlaKind,
    target: Target,
    createdAt: Date,
    existingDueAt?: Date,
  ) {
    const policy = await this.publication(tx, ctx.org, createdAt);
    const rule = policy?.payload.policies.find(
      (item) => item.kind === kind && item.priority === target.priority,
    );
    const calendar = policy?.payload.calendars.find(
      ({ key }) => key === rule?.calendar,
    );
    if (!policy || !rule || !calendar) return;
    const calculated = addBusinessMinutes(
      calendar,
      createdAt,
      rule.targetMinutes,
    );
    const dueAt =
      existingDueAt && existingDueAt < calculated ? existingDueAt : calculated;
    const { steps } = this.schedule(policy, {
      kind,
      priority: target.priority,
      dueAt,
      delivered: [],
    });
    await tx.crmSla.createMany({
      skipDuplicates: true,
      data: {
        organizationId: ctx.org,
        versionId: policy.id,
        actorId: ctx.actor.userId,
        kind,
        priority: target.priority,
        workId: target.workId,
        targetId: target.id,
        dueAt,
        originalDueAt: dueAt,
        nextAt: steps[0]?.at,
      },
    });
  }

  async completeSla(
    tx: Tx,
    org: string,
    kind: SlaKind,
    targetId: string,
    now = new Date(),
  ) {
    const where = { organizationId: org, kind, targetId, completedAt: null };
    const sla = await tx.crmSla.findFirst({ where });
    if (sla && !sla.breachAt && !sla.pausedAt && sla.dueAt < now)
      await tx.crmSla.update({
        where: { id: sla.id },
        data: { breachAt: sla.dueAt },
      });
    await tx.crmSla.updateMany({
      where,
      data: { nextAt: null, completedAt: now },
    });
  }

  async updateSla(
    tx: Tx,
    org: string,
    id: string,
    command: "pause" | "resume",
    reason?: string,
    now = new Date(),
  ) {
    const sla = await tx.crmSla.findFirst({
      where: { organizationId: org, id, completedAt: null },
    });
    if (!sla) throw new ConflictException("The SLA is unavailable");
    const policy = await this.config.resolveCrmAutomation(
      tx,
      org,
      now,
      sla.versionId,
    );
    if (!policy) throw new ConflictException("The pinned SLA is unavailable");
    const { rule, calendar } = this.schedule(policy, sla);
    if (command === "pause") {
      if (
        sla.pausedAt ||
        sla.breachAt ||
        sla.dueAt <= now ||
        !reason ||
        !rule.pauseReasons.includes(reason)
      )
        throw new ConflictException(
          "The current SLA cannot be paused for this reason",
        );
      return tx.crmSla.update({
        where: { id },
        data: { pausedAt: now, pauseReason: reason, nextAt: null },
      });
    }
    if (!sla.pausedAt) throw new ConflictException("The SLA is running");
    const dueAt = addBusinessMinutes(
      calendar,
      now,
      remainingBusinessMinutes(calendar, sla.pausedAt, sla.dueAt),
    );
    const { steps } = this.schedule(policy, { ...sla, dueAt });
    return tx.crmSla.update({
      where: { id },
      data: { dueAt, nextAt: steps[0]?.at, pausedAt: null, pauseReason: null },
    });
  }

  async processSchedule(now = new Date()) {
    const candidate = await this.db.crmSla.findFirst({
      where: { nextAt: { lte: now } },
      orderBy: [{ nextAt: "asc" }, { id: "asc" }],
    });
    if (!candidate) return false;
    const org = candidate.organizationId;
    await this.db.$transaction(
      async (tx) => {
        await lockAutomationOrg(tx, org);
        const sla = await tx.crmSla.findUnique({ where: { id: candidate.id } });
        if (!sla?.nextAt || sla.nextAt > now || sla.completedAt || sla.pausedAt)
          return;
        const active = await this.publication(tx, org, now);
        const policy = await this.config.resolveCrmAutomation(
          tx,
          org,
          now,
          sla.versionId,
        );
        const target = await this.target(tx, org, sla.kind, sla.targetId);
        if (!policy || !target) {
          await tx.crmSla.update({
            where: { id: sla.id },
            data: { nextAt: null },
          });
          return;
        }
        const { steps } = this.schedule(policy, sla);
        const delivered = steps.filter(({ at }) => at <= now);
        for (const step of delivered) {
          if (active && step.template)
            await this.notify(
              tx,
              org,
              policy,
              target,
              sla.id + ":" + step.key,
              step.template,
              step.roleId,
            );
          if (
            active &&
            step.key === "breach" &&
            (sla.kind === "TASK" || sla.kind === "FOLLOW_UP")
          )
            await tx.crmAutomationEvent.createMany({
              skipDuplicates: true,
              data: {
                organizationId: org,
                versionId: active.id,
                targetId: sla.targetId,
                type: "TASK_OVERDUE",
                eventKey: "TASK_OVERDUE:" + sla.kind + ":" + sla.id,
                actorId: sla.actorId,
                correlationId: sla.id,
              },
            });
        }
        await tx.crmSla.update({
          where: { id: sla.id },
          data: {
            breachAt: sla.breachAt ?? (sla.dueAt <= now ? sla.dueAt : null),
            delivered: [...sla.delivered, ...delivered.map(({ key }) => key)],
            nextAt: steps.find(({ at }) => at > now)?.at ?? null,
          },
        });
      },
      { timeout: 15000 },
    );
    return true;
  }
}
