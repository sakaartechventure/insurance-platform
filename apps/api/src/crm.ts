import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  allowsCommunication,
  crmContactPolicy,
  crmPermissions as permission,
  fieldDecision,
  automationRecovery,
  crmAutomation,
  slaCommand,
} from "@insurance/contracts";
import { CrmAutomationService } from "./crm-automation";
import { CrmAutomationModule } from "./crm-automation-module";
import { advanceLead } from "./crm-lead-stage";
import { Prisma } from "@insurance/database";
import {
  crmAction,
  crmBulk,
  crmCustomerEdit,
  crmCustomerStart,
  crmEnquiryEdit,
  crmEnquiryStart,
  crmId,
  crmKinds,
  crmList,
  type CrmAction,
  type CrmBulk,
  type CrmCustomerEdit,
  type CrmCustomerStart,
  type CrmEnquiryEdit,
  type CrmEnquiryStart,
  type CrmList,
  approvalList,
  approvalSubmission,
  approvalUpdate,
  type ApprovalList,
  type ApprovalSubmission,
  type ApprovalUpdate,
  taskCreate,
  taskList,
  taskUpdate,
  taskBulk,
  exceptionList,
  exceptionCreate,
  exceptionUpdate,
  type TaskCreate,
  type TaskList,
  type TaskUpdate,
  type TaskBulk,
  type ExceptionList,
  type ExceptionCreate,
  type ExceptionUpdate,
} from "@insurance/validation";
import { IdentityModule } from "./auth/auth.module";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import { AuthorizationService } from "./auth/authorization";
import { BusinessConfigurationModule } from "./business-configuration";
import { ConfigurationService } from "./configuration-service";
import { crmAccess, type CrmContext, type CrmView } from "./crm-access";
import {
  approvalDefinition,
  approvalDetail,
  listApprovals,
  submitApproval,
  updateApproval,
  type ApprovalDomain,
} from "./crm-approvals";
import type { ApprovalOperation } from "@insurance/contracts";
import {
  queueOptions,
  reconcileEnquiry,
  queueTaskDetail,
  listQueueTasks,
  createQueueTask,
  updateQueueTask,
  bulkQueueTasks,
  listExceptions,
  exceptionDetail,
  createException,
  updateException,
} from "./crm-queues";
import { projectCrmForm, saveCrmForm } from "./crm-forms";
import { requireRevision } from "./edit-revision";
import { Database } from "./infrastructure";
import { parse } from "./validation";

type Kind = "customers" | "enquiries" | "leads";
type Party = Prisma.CrmPartyGetPayload<object>;
type Work = Prisma.CrmWorkGetPayload<object>;
type Action<T extends CrmAction["action"]> = Extract<CrmAction, { action: T }>;
type View = CrmView;
type Target = { partyId: string } | { workId: string };
const size = 20;
const isId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const kindOf = (kind: Exclude<Kind, "customers">) =>
  kind === "enquiries" ? "ENQUIRY" : "LEAD";
const missing = () => new NotFoundException("CRM record is unavailable");
const conflict = (message: string) => new ConflictException(message);
const invalid = (message: string) => new BadRequestException(message);
const order = [
  { updatedAt: "desc" },
  { id: "asc" },
] satisfies Prisma.CrmWorkOrderByWithRelationInput[];
const partySummary = ({
  id,
  name,
  type,
  status,
  unitId,
  ownerId,
  revision,
  updatedAt,
}: Party) => ({ id, name, type, status, unitId, ownerId, revision, updatedAt });
const workSummary = ({
  id,
  categoryId,
  requirement,
  kind,
  enquiryState,
  stage,
  stageVersionId,
  source,
  priority,
  unitId,
  ownerId,
  revision,
  updatedAt,
}: Work) => ({
  id,
  categoryId,
  requirement,
  kind,
  enquiryState,
  stage,
  stageVersionId,
  source,
  priority,
  unitId,
  ownerId,
  revision,
  updatedAt,
});
const normal = (kind: string, value: string) =>
  kind === "PHONE"
    ? value.replace(/\D/g, "")
    : value.normalize("NFKC").toLowerCase();

@Injectable()
class Crm {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(AuthorizationService) private auth: AuthorizationService,
    @Inject(ConfigurationService) private config: ConfigurationService,
    @Inject(CrmAutomationService) private automation: CrmAutomationService,
  ) {}

  private run<T>(
    ctx: CrmContext,
    operation: (view: View) => Promise<T>,
    write = false,
  ) {
    return this.db.$transaction(
      async (tx) => {
        // Serialize CRM mutations with existing organization/governance writes, then recheck grants.
        if (write)
          await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${ctx.org}::uuid FOR UPDATE`;
        if (!(await this.config.syntheticConfigurationAvailable(tx, ctx.org)))
          throw missing();
        const access = await crmAccess(tx, this.auth, ctx);
        if (!access.discoverable) throw new ForbiddenException();
        return operation({ tx, ctx, access });
      },
      {
        isolationLevel: write ? "ReadCommitted" : "RepeatableRead",
        timeout: 12000,
        maxWait: 6000,
      },
    );
  }

  async organizations(actor: CrmContext["actor"]) {
    const grants = await this.db.roleGrant.findMany({
      where: {
        userId: actor.userId,
        role: {
          permissions: {
            some: {
              permissionCode: {
                in: [
                  permission.records,
                  permission.assigned,
                  permission.representative,
                ],
              },
            },
          },
        },
      },
      select: { organizationId: true },
      distinct: ["organizationId"],
    });
    return this.db.$transaction(async (tx) => {
      const result = [];
      for (const { organizationId: org } of grants) {
        if (!(await this.config.syntheticConfigurationAvailable(tx, org)))
          continue;
        if (!(await crmAccess(tx, this.auth, { org, actor })).discoverable)
          continue;
        const company = await tx.organization.findUniqueOrThrow({
          where: { id: org },
          select: { id: true, name: true },
        });
        result.push(company);
      }
      return result.sort((left, right) => left.name.localeCompare(right.name));
    });
  }

  private party({ tx, access }: View, id: string) {
    return tx.crmParty.findFirst({
      where: { AND: [access.partyWhere, { id }] },
    });
  }

  private async getParty(view: View, id: string) {
    const row = await this.party(view, id);
    if (!row) throw missing();
    return row;
  }

  private async work(
    { tx, access }: View,
    kind: Exclude<Kind, "customers">,
    id: string,
  ) {
    const row = await tx.crmWork.findFirst({
      where: { AND: [access.workWhere, { id, kind: kindOf(kind) }] },
    });
    if (!row) throw missing();
    return row;
  }

  private async log(
    { tx, ctx }: View,
    target: Target,
    action: string,
    content?: string,
    metadata?: Prisma.InputJsonValue,
  ) {
    const organizationId = ctx.org;
    const actorId = ctx.actor.userId;
    await tx.crmActivity.create({
      data: { organizationId, actorId, ...target, action, content, metadata },
    });
    await tx.auditEvent.create({
      data: {
        organizationId,
        actorId,
        action: "crm." + action,
        targetId: "partyId" in target ? target.partyId : target.workId,
        correlationId: ctx.actor.correlationId,
        reasonCode: "SYNTHETIC_CRM",
      },
    });
  }

  private writeable({ access }: View, row: Party | Work) {
    if (!access.writable(row))
      throw new ForbiddenException("CRM write permission is unavailable");
  }

  private async unit({ tx, ctx }: View, unitId: string | null) {
    if (
      unitId &&
      !(await tx.orgUnit.findFirst({
        where: { id: unitId, organizationId: ctx.org, active: true },
      }))
    )
      throw invalid("Select an active unit in this organization");
  }

  private formRights({ access }: View, row: Party | Work) {
    const allowed = new Set(["read.standard"]);
    if (access.writable(row)) allowed.add("write.standard");
    return allowed;
  }

  options(ctx: CrmContext) {
    return this.run(ctx, async ({ tx, access }) => {
      const [snapshot, pipeline, allUnits, notice, categories] =
        await Promise.all([
          this.config.formSnapshot(tx, ctx.org),
          this.config.resolveCrmPipeline(tx, ctx.org),
          tx.orgUnit.findMany({
            where: { organizationId: ctx.org, active: true },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          }),
          this.config.resolvePrivacy(tx, ctx.org, new Date()),
          tx.insuranceCategory.findMany({
            select: { id: true, name: true },
            orderBy: { name: "asc" },
          }),
        ]);
      const units = allUnits.filter(({ id }) =>
        [
          permission.records,
          permission.assigned,
          permission.representative,
          permission.assign,
        ].some((code) => access.has(code, id)),
      );
      return {
        units,
        categories,
        pipeline,
        notice: notice && { versionId: notice.id, text: notice.notice },
        creationUnits: [null, ...units.map(({ id }) => id)].filter(
          access.canCreate,
        ),
        assignmentUnits: [null, ...units.map(({ id }) => id)].filter((id) =>
          access.has(permission.assign, id),
        ),
        forms:
          snapshot?.bundle.forms
            .filter(({ retired }) => !retired)
            .map(({ key, label, product }) => ({
              key,
              label,
              versionId: snapshot.version.id,
              channel: product?.channel,
            })) ?? [],
      };
    });
  }

  staff(ctx: CrmContext, unitId: string | null) {
    return this.run(ctx, async (view) => {
      view.access.require(permission.assign, unitId);
      await this.unit(view, unitId);
      return this.staffList(view, unitId);
    });
  }

  private async staffList(
    { tx, ctx }: View,
    unitId: string | null,
    ownerId?: string,
  ) {
    const now = new Date();
    const candidates = await tx.employee.findMany({
      where: {
        organizationId: ctx.org,
        status: "ACTIVE",
        userId: ownerId,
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
      select: { userId: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { userId: "asc" }],
      take: 100,
    });
    return candidates.map(({ userId, firstName, lastName }) => ({
      id: userId,
      label: firstName + " " + lastName,
    }));
  }

  list(ctx: CrmContext, kind: Kind, query: CrmList) {
    return this.run(ctx, async ({ tx, access }) => {
      const placement = { unitId: query.unit, ownerId: query.owner };
      const sorting = [
        { updatedAt: query.sort === "oldest" ? "asc" : "desc" },
        { id: "asc" },
      ] as const;
      const pageArgs = {
        skip: (query.page - 1) * size,
        take: size,
        orderBy: [...sorting],
      };
      if (kind === "customers") {
        const where: Prisma.CrmPartyWhereInput = {
          AND: [
            query.selectable ? access.regularPartyWhere : access.partyWhere,
            placement,
            {
              ...(["ACTIVE", "PROSPECT", "INACTIVE"].includes(
                query.status ?? "",
              )
                ? { status: query.status as Party["status"] }
                : {}),
              ...(query.q && {
                OR: [
                  { name: { contains: query.q, mode: "insensitive" } },
                  ...(isId.test(query.q) ? [{ id: query.q }] : []),
                ],
              }),
            },
          ],
        };
        const [rows, total] = await Promise.all([
          tx.crmParty.findMany({ where, ...pageArgs }),
          tx.crmParty.count({ where }),
        ]);
        return {
          items: rows.map((row) =>
            access.regular(row)
              ? partySummary(row)
              : {
                  id: row.id,
                  name: row.name,
                  type: row.type,
                  status: row.status,
                },
          ),
          total,
          page: query.page,
          size,
        };
      }
      const where: Prisma.CrmWorkWhereInput = {
        AND: [
          access.workWhere,
          placement,
          {
            kind: kindOf(kind),
            source: query.source,
            ...(kind === "leads" ? { stage: query.status } : null),
            ...(kind === "enquiries" &&
            ["DRAFT", "OPEN", "CLOSED", "CONVERTED"].includes(
              query.status ?? "",
            )
              ? { enquiryState: query.status as Work["enquiryState"] }
              : {}),
            ...(query.q && {
              OR: [
                { requirement: { contains: query.q, mode: "insensitive" } },
                {
                  customer: {
                    AND: [
                      access.partyWhere,
                      { name: { contains: query.q, mode: "insensitive" } },
                    ],
                  },
                },
                ...(isId.test(query.q) ? [{ id: query.q }] : []),
              ],
            }),
          },
        ],
      };
      const [rows, total] = await Promise.all([
        tx.crmWork.findMany({
          where,
          ...pageArgs,
          include: {
            tasks: {
              where: { completedAt: null },
              orderBy: { dueAt: "asc" },
              take: 1,
              select: { dueAt: true },
            },
          },
        }),
        tx.crmWork.count({ where }),
      ]);
      const customers = await tx.crmParty.findMany({
        where: {
          AND: [
            access.partyWhere,
            {
              id: {
                in: rows.flatMap(({ customerId }) =>
                  customerId ? [customerId] : [],
                ),
              },
            },
          ],
        },
        select: { id: true, name: true },
      });
      const names = new Map(customers.map(({ id, name }) => [id, name]));
      const stageVersions = await Promise.all(
        [
          ...new Set(
            rows.flatMap(({ stageVersionId }) =>
              stageVersionId ? [stageVersionId] : [],
            ),
          ),
        ].map((id) => this.config.resolveCrmPipeline(tx, ctx.org, id)),
      );
      const stagesByVersion = new Map(
        stageVersions.flatMap((version) =>
          version ? [[version.id, version.stages] as const] : [],
        ),
      );
      return {
        items: rows.map((row) => ({
          ...workSummary(row),
          customer: row.customerId ? names.get(row.customerId) : undefined,
          stageLabel: row.stageVersionId
            ? stagesByVersion
                .get(row.stageVersionId)
                ?.find(({ key }) => key === row.stage)?.label
            : undefined,
          canAssign: access.has(permission.assign, row.unitId),
          nextAction: row.tasks[0]?.dueAt ?? null,
        })),
        total,
        page: query.page,
        size,
      };
    });
  }

  pipeline(ctx: CrmContext) {
    return this.run(ctx, async ({ tx, access }) => {
      const current = await this.config.resolveCrmPipeline(tx, ctx.org);
      const grouped = await tx.crmWork.groupBy({
        by: ["stage", "stageVersionId"],
        where: { AND: [access.workWhere, { kind: "LEAD" }] },
        _count: { id: true },
      });
      const versions = await Promise.all(
        [
          ...new Set(grouped.map(({ stageVersionId }) => stageVersionId)),
        ].flatMap((id) =>
          id && id !== current?.id
            ? [this.config.resolveCrmPipeline(tx, ctx.org, id)]
            : [],
        ),
      );
      return [current, ...versions].flatMap((pipeline) =>
        pipeline
          ? [
              {
                id: pipeline.id,
                current: pipeline.id === current?.id,
                stages: pipeline.stages.map(({ key, label }) => ({
                  key,
                  label,
                  count:
                    grouped.find(
                      (item) =>
                        item.stageVersionId === pipeline.id &&
                        item.stage === key,
                    )?._count.id ?? 0,
                })),
              },
            ]
          : [],
      );
    });
  }

  followups(ctx: CrmContext, query: CrmList) {
    return this.run(ctx, async ({ tx, access }) => {
      const where: Prisma.CrmTaskWhereInput = {
        organizationId: ctx.org,
        completedAt: null,
        work: {
          AND: [access.workWhere, { unitId: query.unit, ownerId: query.owner }],
        },
      };
      const [tasks, total] = await Promise.all([
        tx.crmTask.findMany({
          where,
          orderBy: [{ dueAt: "asc" }, { id: "asc" }],
          skip: (query.page - 1) * size,
          take: size,
          include: { work: true },
        }),
        tx.crmTask.count({ where }),
      ]);
      return {
        items: tasks.map(({ id, label, dueAt, work }) => ({
          id,
          label,
          dueAt,
          work: workSummary(work),
        })),
        total,
        page: query.page,
        size,
      };
    });
  }

  private async history(
    { tx, ctx, access }: View,
    target: Target,
    unitId: string | null,
  ) {
    const canRead = access.has(permission.contactRead, unitId);
    const events = await tx.crmActivity.findMany({
      where: { organizationId: ctx.org, ...target },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return events.map(
      ({ id, action, actorId, createdAt, content, metadata }) => ({
        id,
        action,
        actorId,
        createdAt,
        ...(canRead ? { content } : {}),
        ...(action === "assigned" || action === "stage-changed"
          ? { metadata }
          : {}),
      }),
    );
  }

  private async preference({ tx, ctx }: View, partyId: string) {
    const [latest, notice] = await Promise.all([
      tx.crmConsent.findFirst({
        where: { organizationId: ctx.org, partyId },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      }),
      this.config.resolvePrivacy(tx, ctx.org, new Date()),
    ]);
    const published = notice && {
      versionId: notice.id,
      text: notice.notice,
      digest: notice.digest,
      purpose: "OPTIONAL_MARKETING" as const,
    };
    return {
      notice: published,
      evidence: latest && {
        decision: latest.decision,
        noticeVersionId: latest.noticeVersionId,
        recordedAt: latest.recordedAt,
        channel: latest.channel,
      },
      outreachSuppressed: !allowsCommunication(
        "OPTIONAL_MARKETING",
        false,
        published,
        latest?.noticeVersionId
          ? { ...latest, noticeVersionId: latest.noticeVersionId }
          : null,
      ),
    };
  }

  detail(ctx: CrmContext, kind: Kind, id: string) {
    return this.run(ctx, async (view) => {
      const { tx, access } = view;
      if (kind !== "customers") {
        const row = await this.work(view, kind, id);
        const [
          customer,
          timeline,
          tasks,
          pipeline,
          form,
          linkedEnquiry,
          linkedLead,
        ] = await Promise.all([
          row.customerId ? this.party(view, row.customerId) : null,
          this.history(view, { workId: id }, row.unitId),
          tx.crmTask.findMany({
            where: { organizationId: ctx.org, workId: id },
            orderBy: [
              { completedAt: { sort: "desc", nulls: "first" } },
              { dueAt: "asc" },
            ],
            take: 100,
          }),
          row.stageVersionId
            ? this.config.resolveCrmPipeline(tx, ctx.org, row.stageVersionId)
            : this.config.resolveCrmPipeline(tx, ctx.org),
          projectCrmForm(
            this.config,
            tx,
            ctx.org,
            row,
            this.formRights(view, row),
          ),
          row.enquiryId
            ? tx.crmWork.findFirst({
                where: { AND: [access.workWhere, { id: row.enquiryId }] },
                select: { id: true },
              })
            : null,
          row.kind === "ENQUIRY"
            ? tx.crmWork.findFirst({
                where: { AND: [access.workWhere, { enquiryId: id }] },
                select: { id: true },
              })
            : null,
        ]);
        const missingFields = [
          ...(!row.customerId ? ["Customer or prospect"] : []),
          ...(!row.categoryId ? ["Product category"] : []),
          ...(!row.requirement ? ["Insurance requirement"] : []),
          ...(form && !form.complete ? ["Required form answers"] : []),
        ];
        const deadlines = await tx.crmSla.findMany({
          where: {
            organizationId: ctx.org,
            workId: id,
            kind: { in: ["FIRST_RESPONSE", "FOLLOW_UP"] },
          },
          orderBy: { createdAt: "desc" },
          take: 25,
        });
        const slaVersions = new Map(
          await Promise.all(
            [...new Set(deadlines.map(({ versionId }) => versionId))].map(
              async (versionId) =>
                [
                  versionId,
                  await this.config.resolveCrmAutomation(
                    tx,
                    ctx.org,
                    new Date(),
                    versionId,
                  ),
                ] as const,
            ),
          ),
        );
        return {
          ...workSummary(row),
          automation: {
            sla: deadlines.map(
              ({
                id,
                kind,
                priority,
                versionId,
                dueAt,
                originalDueAt,
                breachAt,
                pausedAt,
                completedAt,
              }) => ({
                id,
                kind,
                dueAt,
                originalDueAt,
                breachAt,
                pausedAt,
                completedAt,
                pauseReasons:
                  slaVersions
                    .get(versionId)
                    ?.payload.policies.find(
                      (policy) =>
                        policy.kind === kind && policy.priority === priority,
                    )?.pauseReasons ?? [],
              }),
            ),
            routing: await tx.crmRoutingDecision.findMany({
              where: { organizationId: ctx.org, workId: id },
              select: {
                eventId: true,
                ruleKey: true,
                assigneeId: true,
                queueKey: true,
                createdAt: true,
              },
              orderBy: { createdAt: "desc" },
              take: 25,
            }),
          },
          channel: row.channel,
          campaignRef: row.campaignRef,
          referralRef: row.referralRef,
          customer: customer && { id: customer.id, name: customer.name },
          enquiryId: linkedEnquiry?.id,
          leadId: linkedLead?.id,
          lostReason: row.lostReason,
          missingFields,
          timeline,
          tasks,
          pipeline,
          form,
          consent:
            customer && access.regular(customer)
              ? await this.preference(view, customer.id)
              : null,
          consentHistory:
            customer && access.regular(customer)
              ? await tx.crmConsent.findMany({
                  where: { organizationId: ctx.org, workId: row.id },
                  orderBy: { recordedAt: "desc" },
                  take: 50,
                  select: {
                    id: true,
                    decision: true,
                    noticeVersionId: true,
                    recordedAt: true,
                    channel: true,
                  },
                })
              : [],
          canWrite: access.writable(row),
          canAssign: access.has(permission.assign, row.unitId),
          canNote:
            access.writable(row) &&
            access.has(permission.contactWrite, row.unitId),
          canConsent:
            !!customer &&
            access.regular(customer) &&
            access.has(permission.consent, customer.unitId) &&
            access.writable(row),
        };
      }

      const row = await this.getParty(view, id);
      if (!access.regular(row))
        return {
          id,
          name: row.name,
          type: row.type,
          status: row.status,
          representativeView: true,
        };
      const readable = access.has(permission.contactRead, row.unitId);
      const writable = access.writable(row);
      const [
        contacts,
        timeline,
        work,
        relations,
        links,
        form,
        preference,
        consentHistory,
      ] = await Promise.all([
        tx.crmReference.findMany({
          where: { organizationId: ctx.org, partyId: id },
          orderBy: [{ kind: "asc" }, { id: "asc" }],
        }),
        this.history(view, { partyId: id }, row.unitId),
        tx.crmWork.findMany({
          where: { AND: [access.workWhere, { customerId: id }] },
          orderBy: order,
          take: 100,
        }),
        tx.crmRelationship.findMany({
          where: {
            organizationId: ctx.org,
            OR: [{ partyId: id }, { relatedPartyId: id }],
          },
          orderBy: { validFrom: "desc" },
        }),
        tx.crmDuplicate.findMany({
          where: {
            organizationId: ctx.org,
            OR: [{ leftId: id }, { rightId: id }],
          },
          orderBy: { decidedAt: "desc" },
        }),
        projectCrmForm(
          this.config,
          tx,
          ctx.org,
          row,
          this.formRights(view, row),
        ),
        this.preference(view, id),
        tx.crmConsent.findMany({
          where: { organizationId: ctx.org, partyId: id },
          orderBy: { recordedAt: "desc" },
          take: 50,
          select: {
            id: true,
            decision: true,
            noticeVersionId: true,
            recordedAt: true,
            channel: true,
          },
        }),
      ]);
      const peers = new Set([
        ...relations.map((r) =>
          r.partyId === id ? r.relatedPartyId : r.partyId,
        ),
        ...links.map((r) => (r.leftId === id ? r.rightId : r.leftId)),
      ]);
      const visible = new Map(
        (
          await tx.crmParty.findMany({
            where: { AND: [access.partyWhere, { id: { in: [...peers] } }] },
          })
        )
          .filter(access.regular)
          .map(({ id, name }) => [id, name]),
      );
      return {
        ...partySummary(row),
        canWrite: writable,
        canAssign: access.has(permission.assign, row.unitId),
        canReview: readable && access.has(permission.review, row.unitId),
        canNote: writable && access.has(permission.contactWrite, row.unitId),
        canWriteContact:
          readable &&
          writable &&
          access.has(permission.contactWrite, row.unitId),
        canConsent: access.has(permission.consent, row.unitId),
        form,
        consent: preference,
        consentHistory,
        timeline,
        work: work.map(workSummary),
        contacts: contacts
          .map(({ id, kind, value, verified }) =>
            readable
              ? { id, kind, value, verified }
              : fieldDecision(
                    crmContactPolicy,
                    "read",
                    new Set(["visible-record"]),
                  ) === "mask" && kind !== "IDENTITY"
                ? { kind, value: "••••", verified: null }
                : null,
          )
          .filter(Boolean),
        addresses: readable ? row.addresses : [],
        relationships: relations.flatMap(
          ({ partyId, relatedPartyId, granteeId, ...item }) => {
            const peer = partyId === id ? relatedPartyId : partyId;
            return visible.has(peer)
              ? [
                  {
                    id: item.id,
                    kind: item.kind,
                    scope: item.scope,
                    validFrom: item.validFrom,
                    validUntil: item.validUntil,
                    revokedAt: item.revokedAt,
                    direction: partyId === id ? "OUTGOING" : "INCOMING",
                    peer,
                    name: visible.get(peer),
                    ...(writable ? { granteeId } : {}),
                  },
                ]
              : [];
          },
        ),
        duplicateReviews: links.flatMap(({ leftId, rightId, ...item }) => {
          const peer = leftId === id ? rightId : leftId;
          return visible.has(peer) &&
            readable &&
            access.has(permission.review, row.unitId)
            ? [
                {
                  id: item.id,
                  decision: item.decision,
                  reason: item.reason,
                  decidedBy: item.decidedBy,
                  decidedAt: item.decidedAt,
                  correctedAt: item.correctedAt,
                  correctedBy: item.correctedBy,
                  correctionReason: item.correctionReason,
                  canCorrect:
                    !item.correctedAt && item.decidedBy !== ctx.actor.userId,
                  peer,
                  name: visible.get(peer),
                },
              ]
            : [];
        }),
      };
    });
  }

  private async contacts(
    view: View,
    row: Party,
    values: CrmCustomerStart["contacts"],
  ) {
    if (values === undefined) return;
    const { tx, ctx, access } = view;
    access.require(permission.contactRead, row.unitId);
    access.require(permission.contactWrite, row.unitId);
    const mapped = values.map(({ kind, value }) => ({
      kind,
      value,
      normalized: normal(kind, value),
    }));
    const key = (item: { kind: string; normalized: string }) =>
      item.kind + ":" + item.normalized;
    if (new Set(mapped.map(key)).size !== mapped.length)
      throw invalid("Contact references must be distinct");
    const where = { organizationId: ctx.org, partyId: row.id };
    const existing = await tx.crmReference.findMany({ where });
    const before = new Map(existing.map((contact) => [key(contact), contact]));
    const after = new Set(mapped.map(key));
    const removed = existing
      .filter((item) => !after.has(key(item)))
      .map(({ id }) => id);
    if (removed.length)
      await tx.crmReference.deleteMany({
        where: { ...where, id: { in: removed } },
      });
    for (const item of mapped) {
      const old = before.get(key(item));
      if (!old) await tx.crmReference.create({ data: { ...where, ...item } });
      else if (old.value !== item.value)
        await tx.crmReference.update({
          where: { id: old.id },
          data: { value: item.value },
        });
    }
  }

  customer(
    ctx: CrmContext,
    input: CrmCustomerStart | CrmCustomerEdit,
    id?: string,
  ) {
    return this.run(
      ctx,
      async (view) => {
        const { tx, access } = view;
        const existing = id ? await this.getParty(view, id) : undefined;
        const unitId = existing
          ? existing.unitId
          : "unitId" in input
            ? input.unitId
            : null;
        if (existing) {
          this.writeable(view, existing);
          requireRevision(
            "revision" in input ? input.revision : undefined,
            existing.revision,
          );
        } else {
          await this.unit(view, unitId);
          if (!access.canCreate(unitId)) throw new ForbiddenException();
        }
        if (input.addresses !== undefined) {
          access.require(permission.contactRead, unitId);
          access.require(permission.contactWrite, unitId);
        }
        const form = await saveCrmForm(
          this.config,
          tx,
          ctx.org,
          existing,
          "form" in input ? input.form : undefined,
          input.responses,
          false,
          existing
            ? this.formRights(view, existing)
            : new Set(["read.standard", "write.standard"]),
        );
        const fields = {
          ...form,
          name: input.name,
          status: input.status,
          addresses: input.addresses,
        };
        const row = existing
          ? await tx.crmParty.update({
              where: { id: existing.id },
              data: { ...fields, revision: { increment: 1 } },
            })
          : await tx.crmParty.create({
              data: {
                ...fields,
                organizationId: ctx.org,
                unitId,
                ownerId: ctx.actor.userId,
                type: "type" in input ? input.type : "INDIVIDUAL",
              },
            });
        await this.contacts(view, row, input.contacts);
        await this.log(
          view,
          { partyId: row.id },
          existing ? "customer-edited" : "customer-created",
          undefined,
          {
            revision: row.revision,
            previousStatus: existing?.status ?? null,
            status: row.status,
            formVersionId: row.formVersionId,
          },
        );
        return partySummary(row);
      },
      true,
    );
  }

  enquiry(
    ctx: CrmContext,
    input: CrmEnquiryStart | CrmEnquiryEdit,
    id?: string,
  ) {
    return this.run(
      ctx,
      async (view) => {
        const { tx, access } = view;
        const previous = id
          ? await this.work(view, "enquiries", id)
          : undefined;
        const {
          state,
          responses,
          form: pin,
          customerId: selectedCustomer,
          ...rest
        } = input;
        const customerId =
          selectedCustomer === undefined
            ? (previous?.customerId ?? null)
            : selectedCustomer;
        const unitId = previous
          ? previous.unitId
          : "unitId" in rest
            ? rest.unitId
            : null;
        if (previous) {
          this.writeable(view, previous);
          requireRevision(
            "revision" in input ? input.revision : undefined,
            previous.revision,
          );
          if (previous.enquiryState === "CONVERTED")
            throw conflict("A converted enquiry is historical");
          if (
            previous.customerId &&
            previous.customerId !== customerId &&
            (await tx.crmConsent.count({
              where: { organizationId: ctx.org, workId: previous.id },
            }))
          )
            throw conflict(
              "Customer attribution is pinned by consent evidence",
            );
          if (
            previous.formVersionId &&
            (previous.categoryId !== rest.categoryId ||
              previous.source !== rest.source ||
              previous.channel !== rest.channel)
          )
            throw conflict(
              "Category, source and channel are pinned by the attached form",
            );
        } else {
          await this.unit(view, unitId);
          if (!access.canCreate(unitId)) throw new ForbiddenException();
        }
        if (customerId && previous?.customerId !== customerId) {
          const customer = await this.getParty(view, customerId);
          if (!access.regular(customer)) throw missing();
        }
        if (
          rest.categoryId &&
          !(await tx.insuranceCategory.findUnique({
            where: { id: rest.categoryId },
          }))
        )
          throw invalid("Select a catalog category");
        if (
          state === "OPEN" &&
          !(customerId && rest.requirement && rest.categoryId)
        )
          throw invalid(
            "An open enquiry needs a customer or prospect, category and requirement. Save a draft to continue later",
          );
        const form = await saveCrmForm(
          this.config,
          tx,
          ctx.org,
          previous,
          pin,
          responses,
          state === "OPEN",
          previous
            ? this.formRights(view, previous)
            : new Set(["read.standard", "write.standard"]),
          { source: rest.source, categoryId: rest.categoryId },
        );
        const {
          categoryId,
          requirement,
          source,
          channel,
          campaignRef,
          referralRef,
          priority,
        } = rest;
        const fields = {
          ...form,
          customerId,
          categoryId,
          requirement,
          source,
          channel,
          campaignRef,
          referralRef,
          priority,
          enquiryState: state,
        };
        const row = previous
          ? await tx.crmWork.update({
              where: { id: previous.id },
              data: { ...fields, revision: { increment: 1 } },
            })
          : await tx.crmWork.create({
              data: {
                ...fields,
                organizationId: ctx.org,
                unitId,
                ownerId: ctx.actor.userId,
                kind: "ENQUIRY",
              },
            });
        const correction = await reconcileEnquiry(this.config, view, row);
        if (!previous) {
          await this.automation.emit(
            tx,
            ctx,
            "ENQUIRY_CREATED",
            row.id,
            row.id,
          );
          await this.automation.startSla(
            tx,
            ctx,
            "FIRST_RESPONSE",
            { ...row, workId: row.id },
            row.createdAt,
          );
        }
        if (correction === "TASK_OPENED" || correction === "TASK_CLOSED") {
          const task = await tx.crmQueueTask.findUniqueOrThrow({
            where: {
              organizationId_originKey: {
                organizationId: ctx.org,
                originKey: "enquiry-correction:" + row.id,
              },
            },
          });
          if (correction === "TASK_OPENED") {
            await this.automation.emit(
              tx,
              ctx,
              "CORRECTION_REQUIRED",
              task.id,
              task.id + ":" + task.revision,
            );
            await this.automation.startSla(
              tx,
              ctx,
              "TASK",
              task,
              task.createdAt,
              task.dueAt,
            );
          } else
            await this.automation.completeSla(tx, ctx.org, "TASK", task.id);
        }
        if (row.enquiryState === "CLOSED")
          await this.automation.completeSla(
            tx,
            ctx.org,
            "FIRST_RESPONSE",
            row.id,
          );
        const attribution = (work: Work) => ({
          customerId: work.customerId,
          categoryId: work.categoryId,
          requirement: work.requirement,
          source: work.source,
          channel: work.channel,
          campaignRef: work.campaignRef,
          referralRef: work.referralRef,
          state: work.enquiryState,
          formVersionId: work.formVersionId,
          priority: work.priority,
        });
        await this.log(
          view,
          { workId: row.id },
          previous ? "enquiry-edited" : "enquiry-created",
          undefined,
          {
            revision: row.revision,
            before: previous ? attribution(previous) : null,
            after: attribution(row),
          },
        );
        return workSummary(row);
      },
      true,
    );
  }

  candidates(ctx: CrmContext, id: string) {
    return this.run(ctx, async (view) => {
      const row = await this.getParty(view, id);
      if (!view.access.regular(row)) throw missing();
      view.access.require(permission.review, row.unitId);
      view.access.require(permission.contactRead, row.unitId);
      const refs = await view.tx.crmReference.findMany({
        where: { organizationId: ctx.org, partyId: id },
        select: { kind: true, normalized: true },
      });
      if (!refs.length) return [];
      const permitted = [
        null,
        ...(
          await view.tx.orgUnit.findMany({
            where: { organizationId: ctx.org },
            select: { id: true },
          })
        ).map(({ id }) => id),
      ].filter(
        (unit) =>
          view.access.has(permission.review, unit) &&
          view.access.has(permission.contactRead, unit),
      );
      const branches = permitted.filter(
        (unit): unit is string => unit !== null,
      );
      const matches = await view.tx.crmParty.findMany({
        where: {
          organizationId: ctx.org,
          id: { not: id },
          AND: [
            view.access.regularPartyWhere,
            {
              OR: [
                ...(permitted.includes(null) ? [{ unitId: null }] : []),
                { unitId: { in: branches } },
              ],
            },
            { contacts: { some: { OR: refs } } },
          ],
        },
        include: { contacts: { where: { OR: refs }, select: { kind: true } } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 50,
      });
      return matches.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        matchKinds: [...new Set(item.contacts.map(({ kind }) => kind))],
      }));
    });
  }

  private async assign(
    view: View,
    row: Party | Work,
    target: Target,
    input: Action<"assign">,
    guard?: Parameters<ApprovalDomain>[2],
  ) {
    const { tx, access } = view;
    if (!access.regular(row)) throw missing();
    access.require(permission.assign, row.unitId);
    access.require(permission.assign, input.unitId);
    await this.unit(view, input.unitId);
    requireRevision(input.revision, row.revision);
    if (!(await this.staffList(view, input.unitId, input.ownerId)).length)
      throw invalid(
        "Select an active employee with a current assignment to the destination",
      );
    if (row.unitId === input.unitId && row.ownerId === input.ownerId) return;
    if (guard) {
      if (!(await guard(row))) return;
    } else if ("kind" in row && row.kind === "LEAD") {
      await this.requireApproval(view, "assign-lead", row, input);
    }
    const patch = {
      unitId: input.unitId,
      ownerId: input.ownerId,
      revision: { increment: 1 },
    };
    if ("partyId" in target)
      await tx.crmParty.update({ where: { id: target.partyId }, data: patch });
    else await tx.crmWork.update({ where: { id: target.workId }, data: patch });
    await this.log(view, target, "assigned", undefined, {
      fromUnitId: row.unitId,
      toUnitId: input.unitId,
      fromOwnerId: row.ownerId,
      toOwnerId: input.ownerId,
    });
    if ("workId" in target)
      await this.automation.emit(
        tx,
        view.ctx,
        "ASSIGNMENT_CHANGED",
        target.workId,
        target.workId + ":" + (row.revision + 1),
      );
  }

  bulk(ctx: CrmContext, input: CrmBulk) {
    return this.run(
      ctx,
      async (view) => {
        if (
          new Set(input.records.map(({ id }) => id)).size !==
          input.records.length
        )
          throw invalid("Select unique lead records");
        for (const record of input.records) {
          const row = await this.work(view, "leads", record.id);
          await this.assign(
            view,
            row,
            { workId: row.id },
            {
              action: "assign",
              ownerId: input.ownerId,
              unitId: input.unitId,
              revision: record.revision,
            },
          );
        }
        return { assigned: input.records.length };
      },
      true,
    );
  }

  private async convert(view: View, row: Work, input: Action<"convert">) {
    const { tx, ctx } = view;
    this.writeable(view, row);
    requireRevision(input.revision, row.revision);
    if (
      row.kind !== "ENQUIRY" ||
      row.enquiryState !== "OPEN" ||
      !row.customerId ||
      !row.categoryId ||
      !row.requirement
    )
      throw conflict("Only a complete, open enquiry can be converted");
    if (
      !(await tx.crmParty.findFirst({
        where: {
          organizationId: ctx.org,
          id: row.customerId,
          status: { not: "INACTIVE" },
        },
      }))
    )
      throw conflict("The enquiry customer is inactive");
    const form = await projectCrmForm(
      this.config,
      tx,
      ctx.org,
      row,
      this.formRights(view, row),
    );
    if (form && !form.complete)
      throw conflict("Complete the pinned form first");
    const pipeline = await this.config.resolveCrmPipeline(tx, ctx.org);
    if (!pipeline) throw conflict("An approved lead pipeline is required");
    const {
      unitId,
      ownerId,
      customerId,
      categoryId,
      requirement,
      source,
      channel,
      campaignRef,
      referralRef,
      priority,
      formKey,
      formVersionId,
      answers,
      groupAnswers,
    } = row;
    const lead = await tx.crmWork.create({
      data: {
        organizationId: ctx.org,
        enquiryId: row.id,
        kind: "LEAD",
        stage: pipeline.initial,
        stageVersionId: pipeline.id,
        unitId,
        ownerId,
        customerId,
        categoryId,
        requirement,
        source,
        channel,
        campaignRef,
        referralRef,
        priority,
        formKey,
        formVersionId,
        answers: answers as Prisma.InputJsonValue,
        groupAnswers: groupAnswers as Prisma.InputJsonValue,
      },
    });
    await tx.crmWork.update({
      where: { id: row.id },
      data: { enquiryState: "CONVERTED", revision: { increment: 1 } },
    });
    await this.log(view, { workId: row.id }, "enquiry-converted");
    await this.log(view, { workId: lead.id }, "lead-created");
    await this.automation.completeSla(tx, ctx.org, "FIRST_RESPONSE", row.id);
    await this.automation.emit(tx, ctx, "LEAD_CONVERTED", lead.id, lead.id);
    return { id: lead.id };
  }

  private async stage(view: View, row: Work, input: Action<"stage">) {
    const transition = await advanceLead(this.config, view, row, input);
    await this.log(
      view,
      { workId: row.id },
      "stage-changed",
      undefined,
      transition,
    );
    await this.automation.emit(
      view.tx,
      view.ctx,
      "LEAD_STAGE_CHANGED",
      row.id,
      row.id + ":" + (row.revision + 1),
    );
  }

  private async relationship(
    view: View,
    row: Party,
    input: Action<"relationship">,
  ) {
    const { tx, ctx, access } = view;
    const peer = await this.getParty(view, input.relatedPartyId);
    if (!access.regular(peer) || !access.writable(peer))
      throw new ForbiddenException();
    if (
      row.id === peer.id ||
      peer.status !== "ACTIVE" ||
      (input.validUntil && input.validFrom >= input.validUntil)
    )
      throw invalid(
        "Select a different active party and an ordered validity period",
      );
    const household = input.kind === "HOUSEHOLD";
    if (
      household
        ? row.type !== "INDIVIDUAL" ||
          peer.type !== "INDIVIDUAL" ||
          !!input.scope ||
          !!input.granteeId
        : peer.type !== "INDIVIDUAL" ||
          input.scope !== "PROFILE_READ" ||
          !input.validUntil
    )
      throw invalid(
        "Households need two individuals. Representatives need an individual, profile scope and an expiry",
      );
    if (input.granteeId) {
      access.require(permission.assign, row.unitId);
      if (!(await this.staffList(view, peer.unitId, input.granteeId)).length)
        throw invalid(
          "An employee delegate must have a current assignment in the related party’s unit",
        );
    }
    const forward = { partyId: row.id, relatedPartyId: peer.id };
    if (
      await tx.crmRelationship.findFirst({
        where: {
          organizationId: ctx.org,
          kind: input.kind,
          revokedAt: null,
          OR: [
            forward,
            ...(household
              ? [{ partyId: peer.id, relatedPartyId: row.id }]
              : []),
          ],
          AND: [
            {
              OR: [
                { validUntil: null },
                { validUntil: { gt: input.validFrom } },
              ],
            },
            ...(input.validUntil
              ? [{ validFrom: { lt: input.validUntil } }]
              : []),
          ],
        },
      })
    )
      throw conflict("A relationship already covers this period");
    await tx.crmRelationship.create({
      data: {
        organizationId: ctx.org,
        ...forward,
        granteeId: input.granteeId,
        kind: input.kind,
        scope: input.scope,
        validFrom: input.validFrom,
        validUntil: input.validUntil,
      },
    });
    await this.log(view, { partyId: row.id }, "relationship-added");
  }

  private async review(
    view: View,
    row: Party,
    input: Action<"review-duplicate"> | Action<"correct-duplicate">,
    guard?: Parameters<ApprovalDomain>[2],
  ) {
    const { tx, ctx, access } = view;
    const review = (party: Party) => {
      if (!access.regular(party)) throw missing();
      access.require(permission.review, party.unitId);
      access.require(permission.contactRead, party.unitId);
    };
    review(row);
    let relatedId: string;
    if (input.action === "review-duplicate") {
      const peer = await this.getParty(view, input.relatedPartyId);
      review(peer);
      relatedId = peer.id;
      if (row.id === peer.id) throw invalid("Select a different customer");
      const [leftId, rightId] = [row.id, peer.id].sort();
      if (
        await tx.crmDuplicate.findFirst({
          where: {
            organizationId: ctx.org,
            leftId,
            rightId,
            correctedAt: null,
          },
        })
      )
        throw conflict("Correct the existing review before recording another");
      const refs = await tx.crmReference.findMany({
        where: { organizationId: ctx.org, partyId: row.id },
        select: { kind: true, normalized: true },
      });
      if (
        !refs.length ||
        !(await tx.crmReference.findFirst({
          where: { organizationId: ctx.org, partyId: peer.id, OR: refs },
        }))
      )
        throw invalid(
          "A duplicate review needs a matching normalized reference",
        );
      if (guard) {
        if (!(await guard(row, peer))) return;
      } else await this.requireApproval(view, input.action, row, input);
      await tx.crmDuplicate.create({
        data: {
          organizationId: ctx.org,
          leftId: leftId!,
          rightId: rightId!,
          decision: input.decision,
          reason: input.reason,
          decidedBy: ctx.actor.userId,
        },
      });
      await this.log(view, { partyId: row.id }, "duplicate-reviewed");
      await this.log(view, { partyId: peer.id }, "duplicate-reviewed");
    } else {
      const record = await tx.crmDuplicate.findFirst({
        where: {
          organizationId: ctx.org,
          id: input.id,
          correctedAt: null,
          OR: [{ leftId: row.id }, { rightId: row.id }],
        },
      });
      if (!record) throw missing();
      const peer = await this.getParty(
        view,
        record.leftId === row.id ? record.rightId : record.leftId,
      );
      review(peer);
      relatedId = peer.id;
      if (record.decidedBy === ctx.actor.userId)
        throw new ForbiddenException(
          "A different reviewer must correct this decision",
        );
      if (guard) {
        if (!(await guard(row, peer))) return;
      } else await this.requireApproval(view, input.action, row, input);
      await tx.crmDuplicate.update({
        where: { id: record.id },
        data: {
          correctedAt: new Date(),
          correctedBy: ctx.actor.userId,
          correctionReason: input.reason,
        },
      });
      await this.log(view, { partyId: row.id }, "duplicate-corrected");
      await this.log(view, { partyId: peer.id }, "duplicate-corrected");
    }
    if (guard) {
      await tx.crmParty.updateMany({
        where: { organizationId: ctx.org, id: { in: [row.id, relatedId] } },
        data: { revision: { increment: 1 } },
      });
    }
  }

  private async requireApproval(
    view: View,
    operation: ApprovalOperation,
    record: Party | Work,
    command: ApprovalSubmission["command"],
  ) {
    const policy = await this.config.resolveCrmOperations(
      view.tx,
      view.ctx.org,
    );
    if (
      policy &&
      approvalDefinition(policy.payload.approvals, operation, record, command)
    )
      throw new ConflictException({
        message: "This change requires an approval request",
        code: "CRM_APPROVAL_REQUIRED",
      });
  }

  private approvalDomain(view: View): ApprovalDomain {
    return async (target, command, guard) => {
      if (target.kind === "leads" && command.action === "assign") {
        const row = await this.work(view, "leads", target.id);
        await this.assign(view, row, { workId: row.id }, command, guard);
      } else if (target.kind === "customers" && command.action !== "assign") {
        await this.review(
          view,
          await this.getParty(view, target.id),
          command,
          guard,
        );
      } else throw invalid("This CRM command does not support approval");
    };
  }

  approvals(ctx: CrmContext, query: ApprovalList) {
    return this.run(ctx, (view) => listApprovals(view, query));
  }

  approval(ctx: CrmContext, id: string) {
    return this.run(ctx, (view) => approvalDetail(this.config, view, id));
  }

  requestApproval(ctx: CrmContext, input: ApprovalSubmission) {
    return this.run(
      ctx,
      async (view) => {
        const approval = await submitApproval(
          this.config,
          view,
          input,
          this.approvalDomain(view),
        );
        const row = await view.tx.crmApproval.findFirstOrThrow({
          where: { organizationId: ctx.org, id: approval.id },
        });
        await this.automation.emit(
          view.tx,
          ctx,
          "APPROVAL_REQUESTED",
          approval.id,
          approval.id + ":" + approval.revision,
        );
        await this.automation.startSla(
          view.tx,
          ctx,
          "APPROVAL",
          { ...row, ownerId: row.makerId, priority: "NORMAL" },
          row.createdAt,
          row.expiresAt,
        );
        return approval;
      },
      true,
    );
  }

  decideApproval(ctx: CrmContext, id: string, input: ApprovalUpdate) {
    return this.run(
      ctx,
      async (view) => {
        const result = await updateApproval(
          this.config,
          view,
          id,
          input,
          this.approvalDomain(view),
        );
        const approval = await view.tx.crmApproval.findFirstOrThrow({
          where: { organizationId: ctx.org, id },
        });
        if (approval.state !== "PENDING") {
          await this.automation.completeSla(view.tx, ctx.org, "APPROVAL", id);
          await this.automation.emit(
            view.tx,
            ctx,
            "APPROVAL_COMPLETED",
            id,
            id + ":" + approval.revision,
          );
        }
        return result;
      },
      true,
    );
  }

  queueOptions(ctx: CrmContext) {
    return this.run(ctx, (view) => queueOptions(this.config, view));
  }

  queueTasks(ctx: CrmContext, query: TaskList) {
    return this.run(ctx, (view) => listQueueTasks(view, query));
  }

  queueTask(ctx: CrmContext, id: string) {
    return this.run(ctx, (view) => queueTaskDetail(view, id));
  }

  createTask(ctx: CrmContext, input: TaskCreate) {
    return this.run(
      ctx,
      async (view) => {
        const task = await createQueueTask(this.config, view, input);
        await this.automation.emit(
          view.tx,
          ctx,
          "TASK_CREATED",
          task.id,
          task.id,
        );
        await this.automation.startSla(
          view.tx,
          ctx,
          "TASK",
          task,
          task.createdAt,
          task.dueAt,
        );
        return task;
      },
      true,
    );
  }

  updateTask(ctx: CrmContext, id: string, input: TaskUpdate) {
    return this.run(
      ctx,
      async (view) => {
        const result = await updateQueueTask(this.config, view, id, input);
        await this.closeTaskSla(view, id);
        return result;
      },
      true,
    );
  }

  bulkTasks(ctx: CrmContext, input: TaskBulk) {
    return this.run(
      ctx,
      async (view) => {
        const result = await bulkQueueTasks(this.config, view, input);
        for (const { id } of input.records) await this.closeTaskSla(view, id);
        return result;
      },
      true,
    );
  }

  private async closeTaskSla({ tx, ctx }: View, id: string) {
    const row = await tx.crmQueueTask.findFirst({
      where: { id, organizationId: ctx.org },
    });
    if (row && (row.state === "COMPLETED" || row.state === "CANCELLED"))
      await this.automation.completeSla(tx, ctx.org, "TASK", id);
  }

  exceptions(ctx: CrmContext, query: ExceptionList) {
    return this.run(ctx, (view) => listExceptions(view, query));
  }

  exception(ctx: CrmContext, id: string) {
    return this.run(ctx, async (view) => {
      const item = await exceptionDetail(this.config, view, id);
      const event = await view.tx.crmAutomationEvent.findFirst({
        where: { organizationId: ctx.org, exceptionId: id },
        select: {
          id: true,
          status: true,
          type: true,
          attempts: true,
          recoveryCount: true,
          versionId: true,
        },
      });
      return {
        ...item,
        automation: event && {
          ...event,
          canRedrive:
            item.canManage &&
            item.ownerId === ctx.actor.userId &&
            item.state !== "RESOLVED" &&
            event.status === "DEAD" &&
            event.recoveryCount < 2,
        },
      };
    });
  }

  redrive(ctx: CrmContext, id: string, reason: string) {
    return this.run(
      ctx,
      async (view) => {
        const { tx, access } = view;
        const item = await exceptionDetail(this.config, view, id);
        if (
          !item.canManage ||
          !access.member(item.unitId) ||
          item.ownerId !== ctx.actor.userId
        )
          throw new ForbiddenException(
            "Claim the exception with current assignment authority and fresh MFA",
          );
        const event = await tx.crmAutomationEvent.findFirst({
          where: {
            organizationId: ctx.org,
            exceptionId: id,
            status: "DEAD",
            recoveryCount: { lt: 2 },
          },
        });
        const active = await this.automation.publication(tx, ctx.org);
        if (
          !event ||
          event.versionId !== active?.id ||
          item.state === "RESOLVED"
        )
          throw conflict("This automation event cannot be replayed");
        const target = await this.automation.eventTarget(tx, event);
        if (!target || target.unitId !== item.unitId)
          throw conflict("The target scope changed");
        await tx.crmAutomationEvent.update({
          where: { id: event.id },
          data: {
            status: "READY",
            attempts: 0,
            recoveryCount: { increment: 1 },
            nextAttemptAt: new Date(),
            finishedAt: null,
          },
        });
        await tx.crmException.update({
          where: { id },
          data: {
            revision: { increment: 1 },
            events: {
              create: {
                actorId: ctx.actor.userId,
                action: "automation-redrive",
                reason,
                revision: item.revision + 1,
              },
            },
          },
        });
        return { queued: true };
      },
      true,
    );
  }

  inbox(ctx: CrmContext, notificationId?: string, read?: boolean) {
    return this.run(
      ctx,
      async ({ tx, access }) => {
        if (
          !access.discoverable ||
          !(await tx.employee.count({
            where: {
              organizationId: ctx.org,
              userId: ctx.actor.userId,
              status: "ACTIVE",
            },
          }))
        )
          throw new ForbiddenException();
        const where = {
          organizationId: ctx.org,
          recipientId: ctx.actor.userId,
        };
        if (notificationId) {
          const result = await tx.crmNotification.updateMany({
            where: { ...where, id: notificationId },
            data: { readAt: read ? new Date() : null },
          });
          if (!result.count) throw missing();
          return { applied: true };
        }
        return tx.crmNotification.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 50,
          select: {
            id: true,
            title: true,
            message: true,
            readAt: true,
            createdAt: true,
          },
        });
      },
      Boolean(notificationId),
    );
  }

  previewAutomation(
    ctx: CrmContext,
    id: string,
    payload: ReturnType<typeof crmAutomation.parse>,
  ) {
    return this.run(ctx, async (view) => {
      const row = await this.work(view, "enquiries", id);
      view.access.require(permission.assign, row.unitId);
      if (!view.access.assured)
        throw new ForbiddenException("Fresh MFA is required");
      return (
        (await this.automation.previewRouting(
          view.tx,
          ctx.org,
          row,
          payload,
        )) ?? { eligibleCount: 0 }
      );
    });
  }

  changeSla(
    ctx: CrmContext,
    workId: string,
    id: string,
    command: ReturnType<typeof slaCommand.parse>,
  ) {
    return this.run(
      ctx,
      async (view) => {
        const row = await view.tx.crmWork.findFirst({
          where: { AND: [view.access.workWhere, { id: workId }] },
        });
        if (!row) throw missing();
        this.writeable(view, row);
        const item = await view.tx.crmSla.findFirst({
          where: {
            organizationId: ctx.org,
            workId,
            id,
            kind: { in: ["FIRST_RESPONSE", "FOLLOW_UP"] },
          },
        });
        if (!item) throw missing();
        if (command.action === "responded") {
          if (item.kind !== "FIRST_RESPONSE")
            throw invalid("Only a first-response SLA supports this action");
          await this.automation.completeSla(
            view.tx,
            ctx.org,
            "FIRST_RESPONSE",
            workId,
          );
        } else {
          await this.automation.updateSla(
            view.tx,
            ctx.org,
            id,
            command.action,
            command.action === "pause" ? command.reason : undefined,
          );
        }
        await this.log(view, { workId }, "sla-" + command.action, undefined, {
          slaId: id,
          reason: command.action === "pause" ? command.reason : null,
        });
        return { applied: true };
      },
      true,
    );
  }

  createException(ctx: CrmContext, input: ExceptionCreate) {
    return this.run(
      ctx,
      async (view) => {
        const item = await createException(this.config, view, input);
        await this.automation.emit(
          view.tx,
          ctx,
          "EXCEPTION_CREATED",
          item.id,
          item.id,
        );
        return item;
      },
      true,
    );
  }

  updateException(ctx: CrmContext, id: string, input: ExceptionUpdate) {
    return this.run(
      ctx,
      async (view) => {
        const item = await updateException(this.config, view, id, input);
        if (item.state === "RESOLVED")
          await this.automation.emit(
            view.tx,
            ctx,
            "EXCEPTION_RESOLVED",
            id,
            id + ":" + item.revision,
          );
        return item;
      },
      true,
    );
  }

  private async consent(
    view: View,
    row: Party,
    input: Action<"consent">,
    work?: Work,
  ) {
    const { tx, ctx, access } = view;
    if (!access.regular(row)) throw missing();
    access.require(permission.consent, row.unitId);
    const { notice, evidence } = await this.preference(view, row.id);
    if (
      input.decision === "GRANTED" &&
      (!notice || notice.versionId !== input.noticeVersionId)
    )
      throw conflict("Granting consent requires the current published notice");
    const noticeVersionId =
      input.decision === "GRANTED"
        ? notice!.versionId
        : (evidence?.noticeVersionId ?? notice?.versionId ?? null);
    await tx.crmConsent.create({
      data: {
        organizationId: ctx.org,
        actorId: ctx.actor.userId,
        partyId: row.id,
        workId: work?.id,
        decision: input.decision,
        recordedAt: new Date(
          Math.max(Date.now(), (evidence?.recordedAt.getTime() ?? 0) + 1),
        ),
        noticeVersionId,
        channel: work?.channel ?? "EMPLOYEE_CRM",
      },
    });
    await this.log(
      view,
      { partyId: row.id },
      input.decision === "GRANTED" ? "consent-granted" : "consent-withdrawn",
    );
    if (work) await this.log(view, { workId: work.id }, "consent-recorded");
  }

  action(ctx: CrmContext, kind: Kind, id: string, input: CrmAction) {
    return this.run(
      ctx,
      async (view) => {
        const { tx, access } = view;
        if (kind === "customers") {
          const row = await this.getParty(view, id);
          const target = { partyId: id };
          if (input.action === "assign")
            return this.assign(view, row, target, input);
          if (
            input.action === "review-duplicate" ||
            input.action === "correct-duplicate"
          )
            return this.review(view, row, input);
          if (input.action === "consent") return this.consent(view, row, input);
          this.writeable(view, row);
          switch (input.action) {
            case "note":
              access.require(permission.contactWrite, row.unitId);
              return this.log(view, target, "note", input.content);
            case "relationship":
              return this.relationship(view, row, input);
            case "revoke-relationship": {
              const change = await tx.crmRelationship.updateMany({
                where: {
                  organizationId: ctx.org,
                  partyId: id,
                  id: input.id,
                  revokedAt: null,
                },
                data: { revokedAt: new Date() },
              });
              if (!change.count) throw missing();
              return this.log(view, target, "relationship-revoked");
            }
            case "verify-contact": {
              access.require(permission.contactRead, row.unitId);
              access.require(permission.contactWrite, row.unitId);
              requireRevision(input.revision, row.revision);
              const change = await tx.crmReference.updateMany({
                where: {
                  organizationId: ctx.org,
                  partyId: id,
                  id: input.id,
                  kind: { not: "IDENTITY" },
                },
                data: { verified: input.verified },
              });
              if (!change.count) throw missing();
              await tx.crmParty.update({
                where: { id },
                data: { revision: { increment: 1 } },
              });
              return this.log(
                view,
                target,
                input.verified
                  ? "contact-attested"
                  : "contact-attestation-cleared",
              );
            }
            default:
              throw invalid("This action is unavailable for customers");
          }
        }
        const row = await this.work(view, kind, id);
        const target = { workId: id };
        if (input.action === "assign")
          return this.assign(view, row, target, input);
        this.writeable(view, row);
        switch (input.action) {
          case "convert":
            return this.convert(view, row, input);
          case "stage":
            return this.stage(view, row, input);
          case "note":
            access.require(permission.contactWrite, row.unitId);
            return this.log(view, target, "note", input.content);
          case "contact-attempt":
            await this.automation.completeSla(
              tx,
              ctx.org,
              "FIRST_RESPONSE",
              id,
            );
            return this.log(
              view,
              target,
              "contact-" + input.result.toLowerCase(),
            );
          case "task": {
            const task = await tx.crmTask.create({
              data: {
                organizationId: ctx.org,
                workId: id,
                createdBy: ctx.actor.userId,
                label: input.label,
                dueAt: input.dueAt,
              },
            });
            await this.automation.emit(
              tx,
              ctx,
              "TASK_CREATED",
              task.id,
              "FOLLOW_UP:" + task.id,
            );
            await this.automation.startSla(
              tx,
              ctx,
              "FOLLOW_UP",
              { ...row, id: task.id, workId: id },
              task.createdAt,
              task.dueAt,
            );
            return this.log(view, target, "task-created");
          }
          case "complete-task": {
            const task = await tx.crmTask.updateMany({
              where: {
                organizationId: ctx.org,
                workId: id,
                id: input.id,
                completedAt: null,
              },
              data: { completedAt: new Date(), completedBy: ctx.actor.userId },
            });
            if (!task.count) throw missing();
            await this.automation.completeSla(
              tx,
              ctx.org,
              "FOLLOW_UP",
              input.id,
            );
            return this.log(view, target, "task-completed");
          }
          case "consent": {
            if (!row.customerId)
              throw invalid("Associate a customer before recording consent");
            return this.consent(
              view,
              await this.getParty(view, row.customerId),
              input,
              row,
            );
          }
          default:
            throw invalid("This action is unavailable for enquiries and leads");
        }
      },
      true,
    );
  }
}

@UseGuards(SessionGuard)
@Controller("v1/crm")
class CrmController {
  constructor(@Inject(Crm) private readonly crm: Crm) {}
  private context(req: AuthenticatedRequest, org: string) {
    return { actor: principalFrom(req), org: parse(crmId, org) };
  }
  @Get("organizations")
  organizations(@Req() req: AuthenticatedRequest) {
    return this.crm.organizations(principalFrom(req));
  }
  @Get(":org/options")
  options(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.crm.options(this.context(req, org));
  }
  @Get(":org/staff")
  staff(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query("unit") unit?: string,
  ) {
    return this.crm.staff(
      this.context(req, org),
      unit ? parse(crmId, unit) : null,
    );
  }
  @Get(":org/pipeline")
  pipeline(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.crm.pipeline(this.context(req, org));
  }
  @Get(":org/followups")
  followups(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.crm.followups(this.context(req, org), parse(crmList, query));
  }
  @Get(":org/approvals")
  approvals(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.crm.approvals(
      this.context(req, org),
      parse(approvalList, query),
    );
  }

  @Get(":org/notifications")
  notifications(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.crm.inbox(this.context(req, org));
  }

  @Patch(":org/notifications/:id/:status")
  markNotification(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Param("status") status: string,
  ) {
    if (!["read", "unread"].includes(status))
      throw invalid("Choose read or unread");
    return this.crm.inbox(
      this.context(req, org),
      parse(crmId, id),
      status === "read",
    );
  }

  @Post(":org/exceptions/:id/redrive")
  redrive(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.redrive(
      this.context(req, org),
      parse(crmId, id),
      parse(automationRecovery, body).reason,
    );
  }

  @Post(":org/enquiries/:id/preview-routing")
  previewAutomation(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.previewAutomation(
      this.context(req, org),
      parse(crmId, id),
      parse(crmAutomation, body),
    );
  }

  @Post(":org/work/:id/sla/:sla")
  changeSla(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Param("sla") sla: string,
    @Body() body: unknown,
  ) {
    return this.crm.changeSla(
      this.context(req, org),
      parse(crmId, id),
      parse(crmId, sla),
      parse(slaCommand, body),
    );
  }

  @Get(":org/approvals/:id")
  approval(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.crm.approval(this.context(req, org), parse(crmId, id));
  }

  @Post(":org/approvals")
  requestApproval(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.requestApproval(
      this.context(req, org),
      parse(approvalSubmission, body),
    );
  }

  @Patch(":org/approvals/:id")
  decideApproval(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.decideApproval(
      this.context(req, org),
      parse(crmId, id),
      parse(approvalUpdate, body),
    );
  }

  @Get(":org/queue-options")
  queueOptions(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.crm.queueOptions(this.context(req, org));
  }

  @Get(":org/queue-tasks")
  queueTasks(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.crm.queueTasks(this.context(req, org), parse(taskList, query));
  }

  @Get(":org/queue-tasks/:id")
  queueTask(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.crm.queueTask(this.context(req, org), parse(crmId, id));
  }

  @Post(":org/queue-tasks")
  createTask(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.createTask(this.context(req, org), parse(taskCreate, body));
  }

  @Post(":org/queue-tasks/bulk")
  bulkTasks(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.bulkTasks(this.context(req, org), parse(taskBulk, body));
  }

  @Patch(":org/queue-tasks/:id")
  updateTask(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.updateTask(
      this.context(req, org),
      parse(crmId, id),
      parse(taskUpdate, body),
    );
  }

  @Get(":org/exceptions")
  exceptions(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Query() query: unknown,
  ) {
    return this.crm.exceptions(
      this.context(req, org),
      parse(exceptionList, query),
    );
  }

  @Get(":org/exceptions/:id")
  exception(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.crm.exception(this.context(req, org), parse(crmId, id));
  }

  @Post(":org/exceptions")
  createException(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.createException(
      this.context(req, org),
      parse(exceptionCreate, body),
    );
  }

  @Patch(":org/exceptions/:id")
  updateException(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.updateException(
      this.context(req, org),
      parse(crmId, id),
      parse(exceptionUpdate, body),
    );
  }

  @Get(":org/:kind")
  list(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("kind") kind: string,
    @Query() query: unknown,
  ) {
    return this.crm.list(
      this.context(req, org),
      parse(crmKinds, kind),
      parse(crmList, query),
    );
  }
  @Get(":org/:kind/:id")
  detail(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("kind") kind: string,
    @Param("id") id: string,
  ) {
    return this.crm.detail(
      this.context(req, org),
      parse(crmKinds, kind),
      parse(crmId, id),
    );
  }
  @Get(":org/customers/:id/candidates")
  candidates(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
  ) {
    return this.crm.candidates(this.context(req, org), parse(crmId, id));
  }
  @Get(":org/:kind/:id/export")
  export() {
    throw new ForbiddenException("CRM exports are disabled in E3");
  }
  @Post(":org/customers")
  customer(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.customer(
      this.context(req, org),
      parse(crmCustomerStart, body),
    );
  }
  @Patch(":org/customers/:id")
  editCustomer(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.customer(
      this.context(req, org),
      parse(crmCustomerEdit, body),
      parse(crmId, id),
    );
  }
  @Post(":org/enquiries")
  enquiry(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.enquiry(
      this.context(req, org),
      parse(crmEnquiryStart, body),
    );
  }
  @Patch(":org/enquiries/:id")
  editEnquiry(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.crm.enquiry(
      this.context(req, org),
      parse(crmEnquiryEdit, body),
      parse(crmId, id),
    );
  }
  @Post(":org/leads/bulk-assignment")
  bulk(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.crm.bulk(this.context(req, org), parse(crmBulk, body));
  }
  @Post(":org/:kind/:id/actions")
  async action(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("kind") kind: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const result = await this.crm.action(
      this.context(req, org),
      parse(crmKinds, kind),
      parse(crmId, id),
      parse(crmAction, body),
    );
    return result ?? { applied: true };
  }
}

@Module({
  imports: [IdentityModule, BusinessConfigurationModule, CrmAutomationModule],
  controllers: [CrmController],
  providers: [Crm],
})
export class CrmModule {}
