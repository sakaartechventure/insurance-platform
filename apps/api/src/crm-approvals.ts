import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import {
  crmPermissions as permission,
  type ApprovalDefinition,
  type ApprovalOperation,
} from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import {
  approvalCommand,
  type ApprovalList,
  type ApprovalSubmission,
  type ApprovalUpdate,
} from "@insurance/validation";
import type { ConfigurationService } from "./configuration-service";
import type { CrmView } from "./crm-access";
import {
  coversScope,
  currentGrant,
  organizationParents,
} from "./auth/authorization";
import { requireRevision } from "./edit-revision";
import { parse } from "./validation";

type Approval = Prisma.CrmApprovalGetPayload<object>;
type Command = ApprovalSubmission["command"];
type Target = ApprovalSubmission["target"];
type Placement = {
  id: string;
  unitId: string | null;
  ownerId: string;
  revision: number;
};
type Guard = (record: Placement, peer?: Placement) => Promise<boolean>;
export type ApprovalDomain = (
  target: Target,
  command: Command,
  guard: Guard,
) => Promise<void>;

const expired = (row: Approval) =>
  (row.state === "PENDING" || row.state === "CORRECTION_REQUIRED") &&
  row.expiresAt <= new Date();
const conflict = (message: string) => new ConflictException(message);
const unavailable = () => new NotFoundException("Approval is unavailable");
const targetOf = (row: Approval): Target =>
  row.partyId
    ? { kind: "customers", id: row.partyId }
    : { kind: "leads", id: row.workId! };
const canonical = (input: unknown) =>
  JSON.stringify(input, (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
const digest = (value: unknown) =>
  createHash("sha256").update(canonical(value)).digest("hex");
const seal = (
  row: Pick<
    Approval,
    | "organizationId"
    | "versionId"
    | "operation"
    | "makerId"
    | "unitId"
    | "ruleUnitId"
    | "partyId"
    | "workId"
    | "targetRevision"
    | "peerRevision"
    | "command"
    | "reason"
    | "evidence"
    | "expiresAt"
  >,
) =>
  digest([
    row.organizationId,
    row.versionId,
    row.operation,
    row.makerId,
    row.unitId,
    row.ruleUnitId,
    row.partyId,
    row.workId,
    row.targetRevision,
    row.peerRevision,
    row.command,
    row.reason,
    row.evidence,
    row.expiresAt,
  ]);

export function approvalDefinition(
  definitions: ApprovalDefinition[],
  operation: ApprovalOperation,
  record: Placement & { priority?: string },
  command: Command,
) {
  const applicable = definitions.filter(
    (item) =>
      item.operation === operation &&
      (item.unitId === null || item.unitId === record.unitId) &&
      (item.condition === "ALWAYS" ||
        (item.condition === "CROSS_UNIT" &&
          command.action === "assign" &&
          command.unitId !== record.unitId) ||
        (item.condition === "HIGH_PRIORITY" && record.priority === "HIGH")),
  );
  return applicable.find(({ unitId }) => unitId !== null) ?? applicable[0];
}

const operationOf = (target: Target, command: Command): ApprovalOperation => {
  if (target.kind === "leads" && command.action === "assign")
    return "assign-lead";
  if (target.kind === "customers" && command.action !== "assign")
    return command.action;
  throw new BadRequestException("This CRM command does not support approval");
};

function reviewer(
  { ctx, access }: CrmView,
  row: Approval,
  definition: ApprovalDefinition,
  unitId = row.unitId,
) {
  const role = definition.steps[row.step]?.roleId;
  return (
    ctx.actor.userId !== row.makerId &&
    !!role &&
    access.member(unitId) &&
    (row.operation === "assign-lead"
      ? access.has(permission.assign, unitId)
      : access.has(permission.review, unitId) &&
        access.has(permission.contactRead, unitId)) &&
    access.hasRole(role, unitId)
  );
}

async function audit(
  view: CrmView,
  row: Approval,
  action: string,
  reason: string,
  evidence?: string,
  snapshot?: Prisma.InputJsonValue,
) {
  const { tx, ctx } = view;
  await tx.crmApprovalEvent.create({
    data: {
      organizationId: ctx.org,
      approvalId: row.id,
      actorId: ctx.actor.userId,
      action,
      reason,
      evidence,
      revision: row.revision,
      step: row.step,
      snapshot,
    },
  });
  await tx.auditEvent.create({
    data: {
      organizationId: ctx.org,
      actorId: ctx.actor.userId,
      action: "crm.approval." + action,
      targetId: row.id,
      correlationId: ctx.actor.correlationId,
      reasonCode: "SYNTHETIC_CRM",
    },
  });
}

async function definitionFor(
  config: ConfigurationService,
  { tx, ctx }: CrmView,
  row: Approval,
) {
  const policy = await config.resolveCrmOperations(tx, ctx.org, row.versionId);
  const definition = policy?.payload.approvals.find(
    ({ operation, unitId }) =>
      operation === row.operation && unitId === row.ruleUnitId,
  );
  return definition;
}

const includesTarget = {
  party: { select: { id: true, revision: true, unitId: true, ownerId: true } },
  work: { select: { id: true, revision: true, unitId: true, ownerId: true } },
} as const;
type WithTarget = Prisma.CrmApprovalGetPayload<{
  include: typeof includesTarget;
}>;
function canSee(view: CrmView, row: WithTarget) {
  const target = row.party ?? row.work;
  return !!target && view.access.regular(target);
}

function approvalScope({ access, ctx }: CrmView): Prisma.CrmApprovalWhereInput {
  return {
    organizationId: ctx.org,
    OR: [
      { party: { is: access.regularPartyWhere } },
      { work: { is: access.workWhere } },
    ],
  };
}

export async function listApprovals(view: CrmView, query: ApprovalList) {
  const now = new Date();
  const open = ["PENDING", "CORRECTION_REQUIRED"] as const;
  const where: Prisma.CrmApprovalWhereInput = {
    AND: [
      approvalScope(view),
      query.mine ? { makerId: view.ctx.actor.userId } : {},
      query.q
        ? {
            operation: {
              contains: query.q.replaceAll(" ", "-"),
              mode: "insensitive",
            },
          }
        : {},
      query.status === "EXPIRED"
        ? {
            OR: [
              { state: "EXPIRED" },
              { state: { in: [...open] }, expiresAt: { lte: now } },
            ],
          }
        : query.status
          ? {
              state: query.status,
              ...((open as readonly string[]).includes(query.status)
                ? { expiresAt: { gt: now } }
                : {}),
            }
          : {},
    ],
  };
  const [rows, total] = await Promise.all([
    view.tx.crmApproval.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * 20,
      take: 20,
      select: {
        id: true,
        operation: true,
        state: true,
        step: true,
        expiresAt: true,
        createdAt: true,
        makerId: true,
        partyId: true,
        workId: true,
      },
    }),
    view.tx.crmApproval.count({ where }),
  ]);
  return {
    items: rows.map((row) => ({
      ...row,
      state:
        (row.state === "PENDING" || row.state === "CORRECTION_REQUIRED") &&
        row.expiresAt <= now
          ? "EXPIRED"
          : row.state,
    })),
    total,
    page: query.page,
    size: 20,
  };
}

export async function approvalDetail(
  config: ConfigurationService,
  view: CrmView,
  id: string,
) {
  const row = await view.tx.crmApproval.findFirst({
    where: { id, ...approvalScope(view) },
    include: includesTarget,
  });
  if (!row || !canSee(view, row)) throw unavailable();
  const definition = await definitionFor(config, view, row);
  const maker = row.makerId === view.ctx.actor.userId;
  const canReadProposal =
    maker ||
    !!definition?.steps.some(({ roleId }) =>
      view.access.hasRole(roleId, row.unitId),
    );
  const state = expired(row) ? "EXPIRED" : row.state;
  const events = await view.tx.crmApprovalEvent.findMany({
    where: { organizationId: view.ctx.org, approvalId: id },
    orderBy: { revision: "asc" },
    select: {
      id: true,
      actorId: true,
      action: true,
      reason: true,
      evidence: true,
      step: true,
      createdAt: true,
      revision: true,
    },
  });
  return {
    id,
    state,
    operation: row.operation,
    revision: row.revision,
    step: row.step,
    steps: definition?.steps.map(({ label }) => label) ?? [],
    makerId: row.makerId,
    target: targetOf(row),
    targetRevision: row.targetRevision,
    versionId: row.versionId,
    ...(canReadProposal
      ? { command: row.command, reason: row.reason, evidence: row.evidence }
      : {}),
    expiresAt: row.expiresAt,
    events: canReadProposal
      ? events
      : events.map(({ id, action, step, revision, createdAt }) => ({
          id,
          action,
          step,
          revision,
          createdAt,
        })),
    evidenceRequired: definition?.evidenceRequired ?? false,
    canDecide:
      state === "PENDING" &&
      !!definition &&
      reviewer(view, row, definition) &&
      view.access.assured,
    canCancel:
      maker &&
      (state === "PENDING" || state === "CORRECTION_REQUIRED") &&
      view.access.assured,
    canResubmit:
      maker && state === "CORRECTION_REQUIRED" && view.access.assured,
  };
}

export async function submitApproval(
  config: ConfigurationService,
  view: CrmView,
  input: ApprovalSubmission,
  domain: ApprovalDomain,
  original?: Approval,
) {
  const { tx, ctx, access } = view;
  if (!access.assured) throw new ForbiddenException("Fresh MFA is required");
  const operation = operationOf(input.target, input.command);
  const active = await config.resolveCrmOperations(tx, ctx.org);
  if (!active)
    throw conflict("Publish an approval workflow for this operation");
  let result: Approval | undefined;
  await domain(input.target, input.command, async (record, peer) => {
    requireRevision(input.targetRevision, record.revision);
    const definition = approvalDefinition(
      active.payload.approvals,
      operation,
      record,
      input.command,
    );
    if (!definition)
      throw conflict("No mandatory approval matches this change");
    if (definition.evidenceRequired && !input.evidence)
      throw new BadRequestException("Synthetic evidence reference is required");
    const target =
      input.target.kind === "customers"
        ? { partyId: input.target.id, workId: null }
        : { partyId: null, workId: input.target.id };
    const now = new Date();
    const activeStates = ["PENDING", "CORRECTION_REQUIRED"] as const;
    const opposite =
      peer && input.command.action !== "assign"
        ? {
            partyId: peer.id,
            command:
              input.command.action === "review-duplicate"
                ? { path: ["relatedPartyId"], equals: input.target.id }
                : { path: ["id"], equals: input.command.id },
          }
        : undefined;
    const matching: Prisma.CrmApprovalWhereInput = {
      organizationId: ctx.org,
      operation,
      id: original ? { not: original.id } : undefined,
      state: { in: [...activeStates] },
      OR: opposite ? [target, opposite] : [target],
    };
    const expiredRows = await tx.crmApproval.findMany({
      where: { ...matching, expiresAt: { lte: now } },
    });
    for (const previous of expiredRows) {
      const closed = await tx.crmApproval.update({
        where: { id: previous.id },
        data: { state: "EXPIRED", revision: { increment: 1 } },
      });
      await audit(view, closed, "expire", "Review window elapsed");
    }
    if (
      await tx.crmApproval.findFirst({
        where: { ...matching, expiresAt: { gt: now } },
      })
    )
      throw conflict("An open approval already exists for this change");
    const values = {
      organizationId: ctx.org,
      versionId: active.id,
      operation,
      unitId: record.unitId,
      ruleUnitId: definition.unitId,
      makerId: ctx.actor.userId,
      ...target,
      targetRevision: record.revision,
      peerRevision: peer?.revision ?? null,
      command: input.command,
      reason: input.reason,
      evidence: input.evidence ?? null,
      expiresAt: new Date(now.getTime() + definition.expiresHours * 3600000),
    };
    const fields = {
      ...values,
      digest: seal(values),
      step: 0,
      state: "PENDING" as const,
    };
    result = original
      ? await tx.crmApproval.update({
          where: { id: original.id },
          data: { ...fields, revision: { increment: 1 } },
        })
      : await tx.crmApproval.create({ data: fields });
    await audit(
      view,
      result,
      original ? "resubmit" : "submit",
      input.reason,
      input.evidence,
      {
        versionId: active.id,
        digest: fields.digest,
        targetRevision: record.revision,
        command: input.command,
      },
    );
    return false;
  });
  if (!result)
    throw conflict("The proposed command does not change the target");
  return { id: result.id, state: result.state, revision: result.revision };
}

async function verifyPriorDecisions(
  view: CrmView,
  row: Approval,
  definition: ApprovalDefinition,
  unitIds: (string | null)[],
) {
  const { tx, ctx } = view;
  const now = new Date();
  const prior = await tx.crmApprovalEvent.findMany({
    where: {
      organizationId: ctx.org,
      approvalId: row.id,
      action: "approve",
      revision: { gt: row.revision - row.step },
    },
    orderBy: { step: "asc" },
  });
  if (prior.some(({ actorId }) => actorId === ctx.actor.userId))
    throw new ForbiddenException(
      "An earlier decision was made by this reviewer",
    );
  const parents = await organizationParents(tx, ctx.org);
  const units = [...new Set(unitIds)];
  if (prior.length !== row.step)
    throw conflict("Prior decisions are unavailable");
  for (const vote of prior) {
    const roleId = definition.steps[vote.step - 1]?.roleId;
    if (!roleId)
      throw conflict("A prior decision does not match the pinned workflow");
    const grants = await tx.roleGrant.findMany({
      where: {
        organizationId: ctx.org,
        roleId,
        userId: vote.actorId,
        ...currentGrant(now),
        role: { active: true },
        user: {
          status: "ACTIVE",
          employee: { organizationId: ctx.org, status: "ACTIVE" },
        },
      },
      select: {
        unitId: true,
        descendants: true,
        user: {
          select: {
            memberships: {
              where: {
                organizationId: ctx.org,
                effectiveFrom: { lte: now },
                OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
              },
              select: { unitId: true },
            },
          },
        },
      },
    });
    if (
      !units.every((unitId) =>
        grants.some(
          (grant) =>
            coversScope(grant, { unitId, descendants: false }, parents) &&
            grant.user.memberships.some(
              (membership) => membership.unitId === unitId,
            ),
        ),
      )
    )
      throw conflict(
        "A prior reviewer is no longer eligible. Request a correction to restart review.",
      );
  }
}

export async function updateApproval(
  config: ConfigurationService,
  view: CrmView,
  id: string,
  input: ApprovalUpdate,
  domain: ApprovalDomain,
) {
  const { tx, ctx, access } = view;
  if (!access.assured) throw new ForbiddenException("Fresh MFA is required");
  const row = await tx.crmApproval.findFirst({
    where: { id, ...approvalScope(view) },
    include: includesTarget,
  });
  if (!row || !canSee(view, row)) throw unavailable();
  requireRevision(input.revision, row.revision);
  const maker = ctx.actor.userId === row.makerId;
  if (!["PENDING", "CORRECTION_REQUIRED"].includes(row.state))
    throw conflict("Approval is closed");
  if (expired(row)) {
    const closed = await tx.crmApproval.update({
      where: { id },
      data: { state: "EXPIRED", revision: { increment: 1 } },
    });
    await audit(view, closed, "expire", "Review window elapsed");
    return { id, state: closed.state, revision: closed.revision };
  }
  if (input.action === "resubmit") {
    if (!maker) throw new ForbiddenException();
    if (
      row.state !== "CORRECTION_REQUIRED" ||
      canonical(input.submission.target) !== canonical(targetOf(row)) ||
      operationOf(input.submission.target, input.submission.command) !==
        row.operation
    )
      throw conflict(
        "Resubmit the same operation and target after a correction request",
      );
    return submitApproval(config, view, input.submission, domain, row);
  }
  let state: Approval["state"] = "CANCELLED";
  let step = row.step;
  if (input.action === "cancel") {
    if (!maker) throw new ForbiddenException();
  } else {
    const definition = await definitionFor(config, view, row);
    if (
      !definition ||
      row.state !== "PENDING" ||
      !reviewer(view, row, definition)
    )
      throw new ForbiddenException(
        "Only an independent eligible reviewer can decide",
      );
    if (
      input.action === "approve" &&
      definition.evidenceRequired &&
      !input.evidence
    )
      throw new BadRequestException("Synthetic decision evidence is required");
    if (seal(row) !== row.digest)
      throw conflict("Approval payload has changed");
    const command = parse(approvalCommand, row.command);
    const final = row.step + 1 === definition.steps.length;
    await domain(targetOf(row), command, async (record, peer) => {
      requireRevision(row.targetRevision, record.revision);
      if (peer && !reviewer(view, row, definition, peer.unitId))
        throw new ForbiddenException(
          "Reviewer role must cover the related customer",
        );
      if (
        command.action === "assign" &&
        !reviewer(view, row, definition, command.unitId)
      )
        throw new ForbiddenException(
          "Reviewer role must cover the destination",
        );
      if (input.action === "approve" && row.step)
        await verifyPriorDecisions(view, row, definition, [
          record.unitId,
          ...(peer ? [peer.unitId] : []),
          ...(command.action === "assign" ? [command.unitId] : []),
        ]);
      if ((peer?.revision ?? null) !== row.peerRevision)
        throw conflict("Related customer revision has changed");
      return input.action === "approve" && final;
    });
    if (input.action === "approve") {
      step += 1;
      state = final ? "APPROVED" : "PENDING";
    } else
      state = input.action === "return" ? "CORRECTION_REQUIRED" : "REJECTED";
  }
  const updated = await tx.crmApproval.update({
    where: { id },
    data: { state, step, revision: { increment: 1 } },
  });
  await audit(view, updated, input.action, input.reason, input.evidence);
  return { id, state, revision: updated.revision };
}
