import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import {
  crmPermissions as permission,
  type CrmOperations,
} from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import type {
  ExceptionCreate,
  ExceptionList,
  ExceptionUpdate,
  TaskBulk,
  TaskCreate,
  TaskList,
  TaskUpdate,
} from "@insurance/validation";
import type { ConfigurationService } from "./configuration-service";
import type { CrmView } from "./crm-access";
import { requireRevision } from "./edit-revision";
import { isCrmFormComplete } from "./crm-forms";

type Task = Prisma.CrmQueueTaskGetPayload<object>;
type Case = Prisma.CrmExceptionGetPayload<object>;
type Source = { id: string; unitId: string | null; ownerId: string };
const size = 20;
const activeStates = ["PENDING", "IN_PROGRESS", "BLOCKED"] as const;
const missing = () => new NotFoundException("Work item is unavailable");
const conflict = (message: string) => new ConflictException(message);
const includes = {
  party: { select: { id: true, name: true, unitId: true, ownerId: true } },
  work: { select: { id: true, kind: true, unitId: true, ownerId: true } },
} as const;

function sourceScope(view: CrmView) {
  return {
    OR: [
      { party: { is: view.access.regularPartyWhere } },
      { work: { is: view.access.workWhere } },
    ],
  };
}

function scope(view: CrmView) {
  return {
    organizationId: view.ctx.org,
    AND: [view.access.operationalScope, sourceScope(view)],
  };
}

function taskScope(view: CrmView) {
  return {
    organizationId: view.ctx.org,
    AND: [
      view.access.operationalScope,
      {
        OR: [sourceScope(view), { ownerId: view.ctx.actor.userId }],
      },
    ],
  };
}

async function source(view: CrmView, target: TaskCreate["target"]) {
  const { tx, access } = view;
  const row =
    target.kind === "customers"
      ? await tx.crmParty.findFirst({
          where: { id: target.id, ...access.regularPartyWhere },
        })
      : await tx.crmWork.findFirst({
          where: {
            id: target.id,
            kind: target.kind === "leads" ? "LEAD" : "ENQUIRY",
            ...access.workWhere,
          },
        });
  if (!row) throw missing();
  return row;
}

function sourceIds(target: TaskCreate["target"]) {
  return target.kind === "customers"
    ? { partyId: target.id }
    : { workId: target.id };
}

async function current(config: ConfigurationService, { tx, ctx }: CrmView) {
  const policy = await config.resolveCrmOperations(tx, ctx.org);
  if (!policy) throw conflict("Publish a CRM work queue configuration");
  return policy;
}

function queueFor(
  payload: CrmOperations,
  key: string,
  unitId: string | null,
  category?: string,
) {
  const queue = payload.queues.find((row) => row.key === key);
  if (
    !queue ||
    (queue.unitId !== null && queue.unitId !== unitId) ||
    (category !== undefined && !queue.categories.includes(category))
  )
    throw new BadRequestException(
      "Select a queue and category available to the source branch",
    );
  return queue;
}

async function eligible(
  { ctx, tx }: CrmView,
  unitId: string | null,
  ownerId: string | null,
) {
  if (ownerId === null) return true;
  const now = new Date();
  return !!(await tx.employee.findFirst({
    where: {
      organizationId: ctx.org,
      userId: ownerId,
      status: "ACTIVE",
      user: {
        status: "ACTIVE",
        memberships: {
          some: {
            organizationId: ctx.org,
            unitId,
            effectiveFrom: { lte: now },
            OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
          },
        },
      },
    },
    select: { userId: true },
  }));
}

async function audit(view: CrmView, id: string, action: string) {
  const { tx, ctx } = view;
  await tx.auditEvent.create({
    data: {
      organizationId: ctx.org,
      actorId: ctx.actor.userId,
      action,
      targetId: id,
      correlationId: ctx.actor.correlationId,
      reasonCode: "SYNTHETIC_CRM",
    },
  });
}

async function taskEvent(
  view: CrmView,
  row: Task,
  action: string,
  details: Prisma.InputJsonValue,
) {
  await view.tx.crmQueueTaskEvent.create({
    data: {
      organizationId: view.ctx.org,
      taskId: row.id,
      actorId: view.ctx.actor.userId,
      revision: row.revision,
      action,
      details,
    },
  });
  await audit(view, row.id, "crm.queue-task." + action);
}

async function caseEvent(
  view: CrmView,
  row: Case,
  action: string,
  reason: string,
  evidence?: string,
  outcome?: string,
) {
  await view.tx.crmExceptionEvent.create({
    data: {
      organizationId: view.ctx.org,
      exceptionId: row.id,
      actorId: view.ctx.actor.userId,
      revision: row.revision,
      action,
      reason,
      evidence,
      outcome,
    },
  });
  await audit(view, row.id, "crm.exception." + action);
}

function taskActions(view: CrmView, task: Task, record: Source) {
  const { access, ctx } = view;
  const open = (activeStates as readonly string[]).includes(task.state);
  const working =
    open &&
    access.has(permission.write, task.unitId) &&
    access.member(task.unitId);
  const managing =
    open && access.assured && access.has(permission.assign, task.unitId);
  const own = task.ownerId === ctx.actor.userId;
  return {
    claim: working && !task.ownerId && access.regular(record),
    release: working && own,
    manage: managing,
    work: (working && own) || managing,
  };
}

export async function queueOptions(
  config: ConfigurationService,
  view: CrmView,
) {
  const policy = await config.resolveCrmOperations(view.tx, view.ctx.org);
  const visible = (unit: string | null) =>
    unit === null ||
    view.access.has(permission.records, unit) ||
    view.access.member(unit);
  const queues =
    policy?.payload.queues.filter(({ unitId }) => visible(unitId)) ?? [];
  return {
    queues,
    exceptions:
      policy?.payload.exceptions.filter(({ queueKey }) =>
        queues.some(({ key }) => key === queueKey),
      ) ?? [],
    approvalOperations: [
      ...new Set(
        policy?.payload.approvals
          .filter(({ unitId }) => visible(unitId))
          .map(({ operation }) => operation),
      ),
    ],
  };
}

export async function listQueueTasks(view: CrmView, query: TaskList) {
  const where: Prisma.CrmQueueTaskWhereInput = {
    AND: [
      taskScope(view),
      {
        queueKey: query.queue,
        category: query.category,
        unitId: query.unit,
        ownerId: query.mine ? view.ctx.actor.userId : undefined,
        priority: query.priority,
        state: query.state,
      },
      query.target
        ? {
            AND: [sourceScope(view)],
            OR: [
              { partyId: query.target },
              { workId: query.target },
              {
                work: {
                  is: {
                    customerId: query.target,
                    customer: { is: view.access.regularPartyWhere },
                  },
                },
              },
            ],
          }
        : {},
      query.overdue
        ? { dueAt: { lt: new Date() }, state: { in: [...activeStates] } }
        : {},
      query.q
        ? {
            OR: [
              { nextAction: { contains: query.q, mode: "insensitive" } },
              { category: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {},
    ],
  };
  const orderBy: Prisma.CrmQueueTaskOrderByWithRelationInput[] =
    query.sort === "recent"
      ? [{ updatedAt: "desc" }]
      : query.sort === "priority"
        ? [{ priority: "desc" }, { dueAt: "asc" }]
        : [{ dueAt: "asc" }];
  const [items, total] = await Promise.all([
    view.tx.crmQueueTask.findMany({
      where,
      include: includes,
      take: size,
      skip: (query.page - 1) * size,
      orderBy: [...orderBy, { id: "asc" }],
    }),
    view.tx.crmQueueTask.count({ where }),
  ]);
  return {
    items: items.map((row) => taskProjection(view, row)),
    total,
    page: query.page,
    size,
  };
}

function taskProjection(
  view: CrmView,
  row: Prisma.CrmQueueTaskGetPayload<{ include: typeof includes }>,
) {
  const {
    party,
    work,
    id,
    revision,
    queueKey,
    category,
    state,
    priority,
    dueAt,
    nextAction,
    unitId,
    ownerId,
  } = row;
  return {
    id,
    revision,
    queueKey,
    category,
    state,
    priority,
    dueAt,
    nextAction,
    unitId,
    ownerId,
    target: !view.access.regular((party ?? work)!)
      ? null
      : party
        ? { id: party.id, label: party.name, kind: "customers" }
        : {
            id: work!.id,
            label: work!.kind === "LEAD" ? "Lead" : "Enquiry",
            kind: work!.kind === "LEAD" ? "leads" : "enquiries",
          },
    actions: taskActions(view, row, (party ?? work)!),
    overdue:
      (activeStates as readonly string[]).includes(state) && dueAt < new Date(),
  };
}

export async function queueTaskDetail(view: CrmView, id: string) {
  const row = await view.tx.crmQueueTask.findFirst({
    where: { id, ...taskScope(view) },
    include: includes,
  });
  if (!row) throw missing();
  return {
    ...taskProjection(view, row),
    events: await view.tx.crmQueueTaskEvent.findMany({
      where: { organizationId: view.ctx.org, taskId: id },
      orderBy: { revision: "desc" },
      take: 100,
    }),
  };
}

export async function createQueueTask(
  config: ConfigurationService,
  view: CrmView,
  input: TaskCreate,
) {
  const { ctx, tx, access } = view;
  const record = await source(view, input.target);
  if (!access.writable(record) || !access.member(record.unitId))
    throw new ForbiddenException();
  if (input.ownerId && input.ownerId !== ctx.actor.userId)
    access.require(permission.assign, record.unitId);
  if (!(await eligible(view, record.unitId, input.ownerId)))
    throw new BadRequestException("Select an eligible employee");
  const policy = await current(config, view);
  queueFor(policy.payload, input.queueKey, record.unitId, input.category);
  const { target, ...fields } = input;
  const task = await tx.crmQueueTask.create({
    data: {
      ...fields,
      ...sourceIds(target),
      organizationId: ctx.org,
      versionId: policy.id,
      unitId: record.unitId,
    },
  });
  await taskEvent(view, task, "create", {
    queueKey: task.queueKey,
    ownerId: task.ownerId,
    dueAt: task.dueAt.toISOString(),
    nextAction: task.nextAction,
  });
  return task;
}

export async function updateQueueTask(
  config: ConfigurationService,
  view: CrmView,
  id: string,
  input: TaskUpdate,
) {
  const { tx, ctx } = view;
  const row = await tx.crmQueueTask.findFirst({
    where: { id, ...taskScope(view) },
    include: includes,
  });
  if (!row) throw missing();
  requireRevision(input.revision, row.revision);
  const record = (row.party ?? row.work)!;
  const actions = taskActions(view, row, record);
  const data: Prisma.CrmQueueTaskUncheckedUpdateInput = {
    revision: { increment: 1 },
  };
  switch (input.action) {
    case "claim":
      if (!actions.claim)
        throw conflict("The task cannot be claimed by this employee");
      data.ownerId = ctx.actor.userId;
      data.state = "IN_PROGRESS";
      break;
    case "release":
      if (!actions.release) throw new ForbiddenException();
      data.ownerId = null;
      data.state = "PENDING";
      break;
    case "transfer":
    case "reassign": {
      if (!actions.manage) throw new ForbiddenException();
      let unitId = row.unitId;
      if (input.action === "transfer") {
        const policy = await current(config, view);
        const destination = policy.payload.queues.find(
          ({ key }) => key === input.queueKey,
        );
        unitId = destination?.unitId ?? row.unitId;
        queueFor(policy.payload, input.queueKey, unitId, row.category);
        view.access.require(permission.assign, unitId);
        if (
          unitId &&
          !(await tx.orgUnit.findFirst({
            where: { id: unitId, organizationId: ctx.org, active: true },
            select: { id: true },
          }))
        )
          throw new BadRequestException("Choose an active destination branch");
        data.unitId = unitId;
        data.queueKey = input.queueKey;
        data.versionId = policy.id;
      }
      if (!(await eligible(view, unitId, input.ownerId)))
        throw new BadRequestException("Select an eligible employee");
      data.ownerId = input.ownerId;
      data.state = input.ownerId ? "IN_PROGRESS" : "PENDING";
      break;
    }
    case "state":
      if (!actions.work || (input.state === "CANCELLED" && !actions.manage))
        throw new ForbiddenException();
      if (
        input.state === row.state ||
        (input.state === "IN_PROGRESS" && !row.ownerId)
      )
        throw conflict("The requested task state is unavailable");
      data.state = input.state;
      break;
    case "schedule":
      if (!actions.work) throw new ForbiddenException();
      data.nextAction = input.nextAction;
      data.dueAt = input.dueAt;
      break;
    case "note":
      if (!actions.work) throw new ForbiddenException();
      break;
  }
  const task = await tx.crmQueueTask.update({ where: { id }, data });
  await taskEvent(view, task, input.action, {
    oldOwnerId: row.ownerId,
    ownerId: task.ownerId,
    oldQueueKey: row.queueKey,
    queueKey: task.queueKey,
    oldState: row.state,
    state: task.state,
    oldUnitId: row.unitId,
    unitId: task.unitId,
    ...("reason" in input ? { reason: input.reason } : {}),
    ...("note" in input ? { note: input.note } : {}),
    ...(input.action === "schedule"
      ? { dueAt: task.dueAt.toISOString(), nextAction: task.nextAction }
      : {}),
  });
  const { unitId, ownerId, queueKey, state, revision } = task;
  return { id, unitId, ownerId, queueKey, state, revision };
}

export async function bulkQueueTasks(
  config: ConfigurationService,
  view: CrmView,
  input: TaskBulk,
) {
  if (new Set(input.records.map(({ id }) => id)).size !== input.records.length)
    throw new BadRequestException("Select unique task records");
  for (const { id, revision } of input.records) {
    const action: TaskUpdate =
      input.action === "claim" || input.action === "release"
        ? { action: input.action, revision }
        : {
            action: "state",
            revision,
            state: input.action === "complete" ? "COMPLETED" : "CANCELLED",
            reason: input.reason,
          };
    await updateQueueTask(config, view, id, action);
  }
  return { updated: input.records.length };
}

export async function reconcileEnquiry(
  config: ConfigurationService,
  view: CrmView,
  row: Prisma.CrmWorkGetPayload<object>,
) {
  const { tx, ctx } = view;
  const originKey = "enquiry-correction:" + row.id;
  const existing = await tx.crmQueueTask.findUnique({
    where: { organizationId_originKey: { organizationId: ctx.org, originKey } },
  });
  const draft = row.kind === "ENQUIRY" && row.enquiryState === "DRAFT";
  const policy = draft
    ? await config.resolveCrmOperations(tx, ctx.org)
    : undefined;
  const incomplete =
    draft &&
    (!(row.customerId && row.categoryId && row.requirement) ||
      (!!(policy?.payload.enquiryCorrection || existing) &&
        !(await isCrmFormComplete(config, tx, ctx.org, row))));
  if (!incomplete) {
    if (
      !existing ||
      !(activeStates as readonly string[]).includes(existing.state)
    )
      return "NO_OPEN_TASK";
    const completed = await tx.crmQueueTask.update({
      where: { id: existing.id },
      data: {
        state: row.enquiryState === "CLOSED" ? "CANCELLED" : "COMPLETED",
        revision: { increment: 1 },
      },
    });
    await taskEvent(view, completed, "source-updated", {
      state: completed.state,
      sourceRevision: row.revision,
    });
    return "TASK_CLOSED";
  }
  const rule = policy?.payload.enquiryCorrection;
  if (!policy || !rule) return "RULE_UNAVAILABLE";
  if (existing && (activeStates as readonly string[]).includes(existing.state))
    return "TASK_EXISTS";
  const data = {
    organizationId: ctx.org,
    versionId: policy.id,
    originKey,
    queueKey: rule.queueKey,
    category: rule.category,
    priority: rule.priority,
    unitId: row.unitId,
    ownerId: (await eligible(view, row.unitId, row.ownerId))
      ? row.ownerId
      : null,
    workId: row.id,
    nextAction: "Complete the missing enquiry details",
    dueAt: new Date(Date.now() + rule.dueHours * 3600000),
  };
  const task = existing
    ? await tx.crmQueueTask.update({
        where: { id: existing.id },
        data: { ...data, state: "PENDING", revision: { increment: 1 } },
      })
    : await tx.crmQueueTask.create({ data });
  await taskEvent(view, task, existing ? "source-reopened" : "source-created", {
    sourceRevision: row.revision,
    ownerId: task.ownerId,
  });
  return "TASK_OPENED";
}

export async function listExceptions(view: CrmView, query: ExceptionList) {
  const where: Prisma.CrmExceptionWhereInput = {
    AND: [
      scope(view),
      { state: query.state, queueKey: query.queue },
      query.q
        ? {
            OR: [
              { category: { contains: query.q, mode: "insensitive" } },
              { correlationId: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {},
    ],
  };
  const [items, total] = await Promise.all([
    view.tx.crmException.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: size,
      skip: (query.page - 1) * size,
    }),
    view.tx.crmException.count({ where }),
  ]);
  return { items, total, page: query.page, size };
}

async function exceptionRule(
  config: ConfigurationService,
  view: CrmView,
  row: Case,
) {
  const policy = await config.resolveCrmOperations(
    view.tx,
    view.ctx.org,
    row.versionId,
  );
  return policy?.payload.exceptions.find(({ key }) => key === row.category);
}

export async function exceptionDetail(
  config: ConfigurationService,
  view: CrmView,
  id: string,
) {
  const row = await view.tx.crmException.findFirst({
    where: { id, ...scope(view) },
    include: includes,
  });
  if (!row) throw missing();
  const rule = await exceptionRule(config, view, row);
  const { party, work, ...item } = row;
  const target = party
    ? { kind: "customers", id: party.id }
    : work
      ? { kind: work.kind === "LEAD" ? "leads" : "enquiries", id: work.id }
      : null;
  return {
    ...item,
    target,
    canManage:
      view.access.assured && view.access.has(permission.assign, row.unitId),
    canClaim:
      !row.ownerId &&
      row.state !== "RESOLVED" &&
      view.access.member(row.unitId),
    canRetry:
      row.state === "OPEN" &&
      row.classification === "INTERNAL_TRANSIENT" &&
      rule?.operation === "ENQUIRY_CORRECTION" &&
      row.attempts < rule.maxAttempts,
    events: await view.tx.crmExceptionEvent.findMany({
      where: { organizationId: view.ctx.org, exceptionId: id },
      orderBy: { revision: "desc" },
      take: 100,
    }),
  };
}

export async function createException(
  config: ConfigurationService,
  view: CrmView,
  input: ExceptionCreate,
) {
  const { tx, ctx, access } = view;
  const row = await source(view, input.target);
  access.require(permission.assign, row.unitId);
  if (!access.assured) throw new ForbiddenException("Fresh MFA is required");
  const policy = await current(config, view);
  const rule = policy.payload.exceptions.find(
    ({ key }) => key === input.category,
  );
  if (
    !rule ||
    (rule.operation === "ENQUIRY_CORRECTION" &&
      input.target.kind !== "enquiries")
  )
    throw new BadRequestException(
      "Choose an exception category supported by this record",
    );
  queueFor(policy.payload, rule.queueKey, row.unitId);
  const item = await tx.crmException.create({
    data: {
      ...sourceIds(input.target),
      organizationId: ctx.org,
      versionId: policy.id,
      unitId: row.unitId,
      queueKey: rule.queueKey,
      category: rule.key,
      classification: input.classification,
      correlationId: ctx.actor.correlationId ?? randomUUID(),
      state:
        input.classification === "AMBIGUOUS_EXTERNAL"
          ? "MANUAL_REVIEW"
          : "OPEN",
    },
  });
  await caseEvent(view, item, "create", input.reason);
  return item;
}

export async function updateException(
  config: ConfigurationService,
  view: CrmView,
  id: string,
  input: ExceptionUpdate,
) {
  const { tx, ctx, access } = view;
  const row = await tx.crmException.findFirst({
    where: { id, ...scope(view) },
    include: includes,
  });
  if (!row) throw missing();
  requireRevision(input.revision, row.revision);
  if (!access.assured) throw new ForbiddenException("Fresh MFA is required");
  access.require(permission.assign, row.unitId);
  if ((row.state === "RESOLVED") !== (input.action === "reopen"))
    throw conflict("Select an action available to this exception state");
  const data: Prisma.CrmExceptionUncheckedUpdateInput = {
    revision: { increment: 1 },
  };
  let outcome: string | undefined;
  switch (input.action) {
    case "claim":
      if (row.ownerId || !access.member(row.unitId))
        throw conflict("The exception cannot be claimed by this employee");
      data.ownerId = ctx.actor.userId;
      break;
    case "review":
      data.state = "MANUAL_REVIEW";
      break;
    case "resolve":
      if (!input.evidence)
        throw new BadRequestException("Resolution evidence is required");
      data.state = "RESOLVED";
      break;
    case "reopen":
      if (!input.evidence)
        throw new BadRequestException("Reopening evidence is required");
      data.state = "MANUAL_REVIEW";
      break;
    case "retry": {
      const rule = await exceptionRule(config, view, row);
      if (
        row.state !== "OPEN" ||
        row.classification !== "INTERNAL_TRANSIENT" ||
        rule?.operation !== "ENQUIRY_CORRECTION" ||
        !row.workId ||
        row.attempts >= rule.maxAttempts
      )
        throw conflict("This exception requires manual review");
      const enquiry = await tx.crmWork.findFirstOrThrow({
        where: { ...access.workWhere, id: row.workId, kind: "ENQUIRY" },
      });
      if (enquiry.unitId !== row.unitId || !access.writable(enquiry))
        throw new ForbiddenException();
      outcome = await reconcileEnquiry(config, view, enquiry);
      data.attempts = { increment: 1 };
      if (
        outcome !== "RULE_UNAVAILABLE" ||
        row.attempts + 1 >= rule.maxAttempts
      )
        data.state = "MANUAL_REVIEW";
      break;
    }
  }
  const item = await tx.crmException.update({ where: { id }, data });
  await caseEvent(
    view,
    item,
    input.action,
    input.reason,
    input.evidence,
    outcome,
  );
  return item;
}
