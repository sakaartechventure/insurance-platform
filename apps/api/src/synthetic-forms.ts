import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  configurationPermissions,
  evaluateForm,
  evaluateGroup,
  clearInvalidSelections,
  fieldDecision,
  formFieldPolicy,
  formBundle,
  formKey,
  formValues,
  groupValues,
  matchesFormCondition,
  foundationPermissions,
  placements,
  valueError,
  type DynamicForm,
  type FormBundle,
  type FormValue,
  type GroupValues,
} from "@insurance/contracts";
import { type Prisma } from "@insurance/database";
import {
  resourceId,
  syntheticFormStart,
  syntheticFormEdit,
  syntheticFormMigration,
  type SyntheticFormEdit as Edit,
} from "@insurance/validation";
import {
  principalFrom,
  SessionGuard,
  type AuthenticatedRequest,
} from "./auth/auth.controller";
import type { Principal } from "./auth/auth.service";
import { AuthorizationService } from "./auth/authorization";
import { ConfigurationService } from "./configuration-service";
import { requireRevision } from "./edit-revision";
import { Database } from "./infrastructure";
import { parse } from "./validation";
import { canRead, canWrite, checkGroups } from "./household-answers";

type Tx = Prisma.TransactionClient;
type Response = Prisma.SyntheticFormResponseGetPayload<object>;
type Snapshot = NonNullable<
  Awaited<ReturnType<ConfigurationService["formSnapshot"]>>
>;
const id = (value: string) => parse(resourceId, value).toLowerCase();

function lookup(bundle: FormBundle, key: string) {
  const form = bundle.forms.find((item) => item.key === key && !item.retired);
  if (!form) throw new NotFoundException("Form is unavailable in this version");
  return form;
}

export function checkAnswers(
  bundle: FormBundle,
  form: DynamicForm,
  stored: Record<string, FormValue>,
  input: Pick<Edit, "values" | "clear" | "submit">,
  allowed: ReadonlySet<string>,
) {
  let values = { ...stored, ...input.values };
  for (const key of input.clear) delete values[key];
  const issues: { field: string; message: string }[] = [];
  const available = clearInvalidSelections(bundle.fields, values);
  for (const key of available.cleared) {
    if (Object.hasOwn(input.values, key))
      issues.push({
        field: key,
        message: "Choose a compatible allowed option",
      });
    if (
      Object.hasOwn(stored, key) &&
      !canWrite(
        bundle.fields.find((field) => field.key === key)!,
        allowed,
      )
    )
      issues.push({
        field: "",
        message: "A protected answer prevents this dependency change",
      });
  }
  values = available.values;
  const active = new Map(
    evaluateForm(bundle, form, values).map((item) => [item.field.key, item]),
  );
  for (const key of new Set([...Object.keys(input.values), ...input.clear])) {
    const item = active.get(key);
    if (
      !item ||
      fieldDecision(formFieldPolicy(item.field), "write", allowed) !==
        "allow" ||
      fieldDecision(formFieldPolicy(item.field), "read", allowed) !== "allow"
    ) {
      issues.push({
        field: key,
        message: "Field is hidden or cannot be changed",
      });
      continue;
    }
    if (Object.hasOwn(input.values, key) && input.clear.includes(key)) {
      issues.push({
        field: key,
        message: "Field cannot be set and cleared together",
      });
    }
  }
  for (const key of Object.keys(values)) {
    if (active.has(key)) continue;
    const previous = bundle.fields.find((field) => field.key === key);
    if (
      previous &&
      Object.hasOwn(stored, key) &&
      fieldDecision(formFieldPolicy(previous), "write", allowed) !== "allow"
    ) {
      issues.push({
        field: "",
        message: "A protected answer prevents this visibility change",
      });
    }
    delete values[key];
  }
  for (const [key, { field, required }] of active) {
    const answer = Object.hasOwn(values, key) ? values[key] : undefined;
    const error =
      answer === undefined
        ? input.submit && required
          ? "Required field is missing"
          : undefined
        : valueError(field, answer, values);
    if (error) {
      const readable =
        fieldDecision(formFieldPolicy(field), "read", allowed) === "allow";
      issues.push({
        field: readable ? key : "",
        message: readable
          ? error
          : "A protected answer requires authorized completion",
      });
    }
  }
  return { values, issues };
}

@Injectable()
export class SyntheticForms {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ConfigurationService) private readonly config: ConfigurationService,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
  ) {}

  private async grants(actor: Principal, org: string, tx: Tx, write = false) {
    await this.auth.requirePermission(
      actor,
      configurationPermissions.read,
      { organizationId: org },
      tx,
    );
    if (!(await this.config.syntheticConfigurationAvailable(tx, org)))
      throw new NotFoundException("Synthetic forms are unavailable");
    const optional = async (permission: string) => {
      try {
        await this.auth.requirePermission(
          actor,
          permission,
          { organizationId: org },
          tx,
        );
        return true;
      } catch (error) {
        if (error instanceof ForbiddenException) return false;
        throw error;
      }
    };
    if (write)
      await this.auth.requirePermission(
        actor,
        configurationPermissions.draft,
        { organizationId: org },
        tx,
      );
    const allowed = new Set(["read.standard"]);
    if (write || (await optional(configurationPermissions.draft)))
      allowed.add("write.standard");
    if (allowed.has("write.standard")) allowed.add("export.standard");
    if (await this.auth.hasFreshAssurance(actor, tx)) {
      if (await optional(foundationPermissions.privacyRead))
        allowed.add("read.protected");
      if (
        allowed.has("read.protected") &&
        allowed.has("write.standard") &&
        (await optional(foundationPermissions.privacyWrite))
      )
        allowed.add("write.protected");
    }
    return allowed;
  }

  async directory(actor: Principal, org: string) {
    const allowed = await this.grants(actor, org, this.db);
    const active = await this.config.formSnapshot(this.db, org);
    return {
      versionId: active?.version.id ?? null,
      canStart: allowed.has("write.standard"),
      forms:
        active?.bundle.forms
          .filter((form) => !form.retired)
          .map(({ key, label }) => ({ key, label })) ?? [],
      responses: await this.db.syntheticFormResponse.findMany({
        where: { organizationId: org, ownerId: actor.userId },
        select: { id: true, formKey: true, submittedAt: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    };
  }

  async preview(actor: Principal, org: string, body: unknown) {
    await this.grants(actor, org, this.db);
    const { bundle: payload, key } =
      (body as { bundle?: unknown; key?: unknown }) ?? {};
    const bundle = parse(formBundle, payload);
    const form = lookup(bundle, parse(formKey, key));
    return this.config.materializeForm(
      this.db,
      org,
      bundle,
      form,
      new Date(),
      "new",
    );
  }

  private async owned(tx: Tx, actor: Principal, org: string, recordId: string) {
    const response = await tx.syntheticFormResponse.findFirst({
      where: { id: recordId, organizationId: org, ownerId: actor.userId },
    });
    if (!response) throw new NotFoundException("Synthetic response not found");
    return response;
  }

  private project(
    response: Response,
    snapshot: Snapshot,
    allowed: Set<string>,
    materialized: Awaited<ReturnType<ConfigurationService["materializeForm"]>>,
    unavailable = false,
  ) {
    const { form, bundle, documents } = materialized;
    const raw = parse(formValues, response.answers);
    const storedGroups = parse(groupValues, response.groupAnswers);
    const fields = bundle.fields.filter(
      ({ key }) =>
        placements(form).some((item) => item.field === key) ||
        form.repeating?.some((group) =>
          group.fields.some((item) => item.field === key),
        ),
    );
    const readable = fields.filter((field) => canRead(field, allowed));
    const masked = evaluateForm(bundle, form, raw).flatMap(({ field }) =>
      fieldDecision(formFieldPolicy(field), "read", allowed) === "mask" &&
      Object.hasOwn(raw, field.key)
        ? [{ key: field.key, label: field.label }]
        : [],
    );
    const groups: GroupValues = {};
    for (const group of form.repeating ?? []) {
      const rows = storedGroups[group.key] ?? [];
      groups[group.key] = rows.map(({ rowId, values }) => {
        const active = evaluateGroup(bundle, form, group, raw, values) ?? [];
        for (const { field } of active) {
          if (
            Object.hasOwn(values, field.key) &&
            fieldDecision(formFieldPolicy(field), "read", allowed) === "mask"
          )
            masked.push({
              key: group.key + "/" + rowId + "/" + field.key,
              label: field.label,
            });
        }
        return {
          rowId,
          values: Object.fromEntries(
            active
              .filter(
                ({ field }) =>
                  canRead(field, allowed) && Object.hasOwn(values, field.key),
              )
              .map(({ field }) => [field.key, values[field.key]!]),
          ),
        };
      });
    }
    const values = Object.fromEntries(
      readable
        .filter(({ key }) => Object.hasOwn(raw, key))
        .map(({ key }) => [key, raw[key]!]),
    );
    const writable = readable
      .filter(
        (field) =>
          !response.submittedAt &&
          fieldDecision(formFieldPolicy(field), "write", allowed) === "allow",
      )
      .map(({ key }) => key);
    return {
      id: response.id,
      versionId: response.versionId,
      revision: response.revision,
      submittedAt: response.submittedAt,
      form: {
        ...form,
        ...(form.repeating && {
          repeating: form.repeating.map((group) => ({
            ...group,
            fields: group.fields.filter((item) =>
              readable.some(({ key }) => key === item.field),
            ),
          })),
        }),
        steps: form.steps.map((step) => ({
          ...step,
          groups: step.groups.map((group) => ({
            ...group,
            fields: group.fields.filter((item) =>
              readable.some(({ key }) => key === item.field),
            ),
          })),
        })),
      },
      fields: readable,
      masked,
      values,
      groups,
      documents,
      requiredDocuments: documents
        .filter(
          ({ when }) => !when || matchesFormCondition(bundle, form, raw, when),
        )
        .map(({ key, typeId, label }) => ({ key, typeId, label })),
      writable,
      editable:
        !response.submittedAt &&
        !unavailable &&
        allowed.has("write.standard") &&
        snapshot.version.stopAction !== "disable",
      canExport: !!response.submittedAt && allowed.has("export.standard"),
    };
  }

  private async snapshot(tx: Tx, org: string, versionId: string) {
    const snapshot = await this.config.formSnapshot(tx, org, versionId);
    if (!snapshot)
      throw new NotFoundException("Published form version not found");
    return snapshot;
  }

  async get(actor: Principal, org: string, recordId: string) {
    const allowed = await this.grants(actor, org, this.db);
    const response = await this.owned(this.db, actor, org, recordId);
    const snapshot = await this.snapshot(this.db, org, response.versionId);
    const form = lookup(snapshot.bundle, response.formKey);
    if (!response.submittedAt) {
      try {
        return this.project(
          response,
          snapshot,
          allowed,
          await this.config.materializeForm(
            this.db,
            org,
            snapshot.bundle,
            form,
            new Date(),
            "edit",
          ),
        );
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
      }
    }
    return this.project(
      response,
      snapshot,
      allowed,
      await this.config.materializeForm(
        this.db,
        org,
        snapshot.bundle,
        form,
        new Date(),
        "historical",
      ),
      true,
    );
  }

  private transaction<T>(org: string, work: (tx: Tx) => Promise<T>) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org}::uuid FOR UPDATE`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261213, 3)`;
        return work(tx);
      },
      { maxWait: 5000, timeout: 15_000 },
    );
  }

  async start(actor: Principal, org: string, key: string, versionId: string) {
    return this.transaction(org, async (tx) => {
      const allowed = await this.grants(actor, org, tx, true);
      const snapshot = await this.config.formSnapshot(tx, org);
      if (!snapshot || snapshot.version.id !== versionId)
        throw new ConflictException(
          "The effective form has changed. Reload before starting.",
        );
      const materialized = await this.config.materializeForm(
        tx,
        org,
        snapshot.bundle,
        lookup(snapshot.bundle, key),
        new Date(),
        "new",
      );
      const { bundle, form } = materialized;
      const defaults = Object.fromEntries(
        bundle.fields
          .filter(
            (field) =>
              field.defaultValue !== undefined &&
              fieldDecision(formFieldPolicy(field), "write", allowed) ===
                "allow" &&
              fieldDecision(formFieldPolicy(field), "read", allowed) ===
                "allow" &&
              placements(form).some((item) => item.field === field.key),
          )
          .map((field) => [field.key, field.defaultValue!]),
      );
      const values = checkAnswers(
        bundle,
        form,
        defaults,
        { values: {}, clear: [], submit: false },
        allowed,
      ).values;
      const response = await tx.syntheticFormResponse.create({
        data: {
          organizationId: org,
          ownerId: actor.userId,
          versionId,
          formKey: key,
          answers: values,
        },
      });
      return this.project(response, snapshot, allowed, materialized);
    });
  }

  async edit(actor: Principal, org: string, recordId: string, input: Edit) {
    return this.transaction(org, async (tx) => {
      const allowed = await this.grants(actor, org, tx, true);
      const response = await this.owned(tx, actor, org, recordId);
      requireRevision(input.expectedRevision, response.revision);
      if (input.versionId !== response.versionId || response.submittedAt)
        throw new ConflictException(
          "Response is pinned to another version or already submitted",
        );
      const snapshot = await this.snapshot(tx, org, response.versionId);
      if (snapshot.version.stopAction === "disable")
        throw new ConflictException("This version has been disabled");
      const materialized = await this.config.materializeForm(
        tx,
        org,
        snapshot.bundle,
        lookup(snapshot.bundle, response.formKey),
        new Date(),
        "edit",
      );
      const { bundle, form } = materialized;
      const { values, issues } = checkAnswers(
        bundle,
        form,
        parse(formValues, response.answers),
        input,
        allowed,
      );
      const grouped = checkGroups(
        bundle,
        form,
        values,
        parse(groupValues, response.groupAnswers),
        input.groups,
        input.submit,
        allowed,
      );
      issues.push(...grouped.issues);
      if (issues.length)
        throw new BadRequestException({
          message: issues.map(({ field, message }) =>
            field ? field + ": " + message : message,
          ),
          issues,
        });
      const updated = await tx.syntheticFormResponse.update({
        where: { id: recordId },
        data: {
          answers: values,
          groupAnswers: grouped.groups,
          revision: { increment: 1 },
          submittedAt: input.submit ? new Date() : null,
        },
      });
      return this.project(updated, snapshot, allowed, materialized);
    });
  }

  private async migrationPlan(
    tx: Tx,
    org: string,
    response: Response,
    allowed: Set<string>,
  ) {
    const pinned = await this.snapshot(tx, org, response.versionId);
    const target = await this.config.formSnapshot(tx, org);
    if (
      !target ||
      target.version.id === response.versionId ||
      response.submittedAt ||
      !target.bundle.forms.some(
        (form) => form.key === response.formKey && !form.retired,
      )
    )
      return null;
    const source = await this.config.materializeForm(
      tx,
      org,
      pinned.bundle,
      lookup(pinned.bundle, response.formKey),
      new Date(),
      "historical",
    );
    const materialized = await this.config.materializeForm(
      tx,
      org,
      target.bundle,
      lookup(target.bundle, response.formKey),
      new Date(),
      "new",
    );
    const { bundle, form } = materialized;
    const values = parse(formValues, response.answers);
    const groups = parse(groupValues, response.groupAnswers);
    const issues: { field: string; message: string }[] = [];
    function compatible(answerKeys: string[], path: string) {
      for (const key of answerKeys) {
        const before = source.bundle.fields.find((field) => field.key === key);
        const after = bundle.fields.find(
          (field) => field.key === key && !field.retired,
        );
        if (
          !before ||
          !canWrite(before, allowed) ||
          (after && !canWrite(after, allowed))
        ) {
          issues.push({
            field: "",
            message: "A protected answer requires authorized migration",
          });
        } else if (
          !after ||
          before.type !== after.type ||
          before.master?.namespace !== after.master?.namespace
        ) {
          issues.push({
            field: path + key,
            message: "Field definition changed or is unavailable",
          });
        }
      }
    }
    compatible(Object.keys(values), "");
    for (const [key, rows] of Object.entries(groups)) {
      for (const row of rows)
        compatible(Object.keys(row.values), key + "/" + row.rowId + "/");
    }
    if (!issues.length) {
      issues.push(
        ...checkAnswers(
          bundle,
          form,
          {},
          { values, clear: [], submit: false },
          allowed,
        ).issues,
      );
      const next = checkGroups(
        bundle,
        form,
        values,
        {},
        groups,
        false,
        allowed,
      );
      issues.push(...next.issues);
    }
    return { issues, target, materialized, values, groups };
  }

  async migration(actor: Principal, org: string, recordId: string) {
    const allowed = await this.grants(actor, org, this.db);
    const response = await this.owned(this.db, actor, org, recordId);
    const plan = await this.migrationPlan(this.db, org, response, allowed);
    return {
      sourceVersionId: response.versionId,
      targetVersionId: plan?.target.version.id ?? null,
      issues: plan?.issues ?? [],
    };
  }

  async migrate(
    actor: Principal,
    org: string,
    recordId: string,
    input: ReturnType<typeof syntheticFormMigration.parse>,
  ) {
    return this.transaction(org, async (tx) => {
      const allowed = await this.grants(actor, org, tx, true);
      const response = await this.owned(tx, actor, org, recordId);
      requireRevision(input.expectedRevision, response.revision);
      const plan = await this.migrationPlan(tx, org, response, allowed);
      if (!plan || plan.target.version.id !== input.targetVersionId)
        throw new ConflictException(
          "This draft or its migration target changed",
        );
      if (plan.issues.length)
        throw new BadRequestException({
          message: "Resolve incompatible answers before migrating",
          issues: plan.issues,
        });
      const updated = await tx.syntheticFormResponse.update({
        where: { id: recordId },
        data: { versionId: plan.target.version.id, revision: { increment: 1 } },
      });
      await tx.auditEvent.create({
        data: {
          organizationId: org,
          actorId: actor.userId,
          targetId: recordId,
          action: "synthetic-form.migrated",
          reasonCode: "EXPLICIT_DRAFT_MIGRATION",
          correlationId: actor.correlationId,
          details: {
            sourceVersionId: response.versionId,
            targetVersionId: input.targetVersionId,
          },
        },
      });
      return this.project(updated, plan.target, allowed, plan.materialized);
    });
  }

  async export(actor: Principal, org: string, recordId: string) {
    const allowed = await this.grants(actor, org, this.db);
    const response = await this.owned(this.db, actor, org, recordId);
    if (!response.submittedAt || !allowed.has("export.standard"))
      throw new ForbiddenException();
    const snapshot = await this.snapshot(this.db, org, response.versionId);
    const materialized = await this.config.materializeForm(
      this.db,
      org,
      snapshot.bundle,
      lookup(snapshot.bundle, response.formKey),
      new Date(),
      "historical",
    );
    const projected = this.project(
      response,
      snapshot,
      allowed,
      materialized,
      true,
    );
    const values = Object.fromEntries(
      projected.fields
        .filter(
          (field) =>
            Object.hasOwn(projected.values, field.key) &&
            fieldDecision(formFieldPolicy(field), "export", allowed) ===
              "allow",
        )
        .map(({ key }) => [key, projected.values[key]]),
    );
    return { formKey: response.formKey, versionId: response.versionId, values };
  }
}

@UseGuards(SessionGuard)
@Controller("v1/organizations/:org/synthetic-forms")
export class SyntheticFormsController {
  constructor(
    @Inject(SyntheticForms) private readonly service: SyntheticForms,
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  directory(@Req() req: AuthenticatedRequest, @Param("org") org: string) {
    return this.service.directory(principalFrom(req), id(org));
  }

  @Post("preview")
  @Header("Cache-Control", "no-store")
  preview(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    return this.service.preview(principalFrom(req), id(org), body);
  }

  @Post("responses")
  start(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Body() body: unknown,
  ) {
    const { versionId, formKey } = parse(syntheticFormStart, body);
    return this.service.start(
      principalFrom(req),
      id(org),
      formKey,
      id(versionId),
    );
  }

  @Get("responses/:id")
  @Header("Cache-Control", "no-store")
  get(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") recordId: string,
  ) {
    return this.service.get(principalFrom(req), id(org), id(recordId));
  }

  @Patch("responses/:id")
  edit(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") recordId: string,
    @Body() body: unknown,
  ) {
    return this.service.edit(
      principalFrom(req),
      id(org),
      id(recordId),
      parse(syntheticFormEdit, body),
    );
  }

  @Get("responses/:id/migration-preview")
  @Header("Cache-Control", "no-store")
  migration(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") recordId: string,
  ) {
    return this.service.migration(principalFrom(req), id(org), id(recordId));
  }

  @Post("responses/:id/migrate")
  @Header("Cache-Control", "no-store")
  migrate(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") recordId: string,
    @Body() body: unknown,
  ) {
    return this.service.migrate(
      principalFrom(req),
      id(org),
      id(recordId),
      parse(syntheticFormMigration, body),
    );
  }

  @Get("responses/:id/export")
  @Header("Cache-Control", "no-store")
  export(
    @Req() req: AuthenticatedRequest,
    @Param("org") org: string,
    @Param("id") recordId: string,
  ) {
    return this.service.export(principalFrom(req), id(org), id(recordId));
  }
}
