import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  evaluateForm,
  formValues,
  groupValues,
  healthFormKey,
  healthMembers,
  healthMemberSections,
  type HealthEntry,
  mandatoryField,
  motorFormCategory,
  type MotorCategory,
  type FormValue,
  type CustomerJourney,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type {
  customerDraftStart,
  customerDraftEdit,
  customerMotorStart,
  customerHealthStart,
  customerPreference,
} from "@insurance/validation";
import { ConfigurationService } from "./configuration-service";
import {
  customerFieldAccess,
  customerQuestionnaire,
} from "./customer-questionnaire";
import { requireRevision } from "./edit-revision";
import { healthAnswerIssues, healthStatus } from "./health-readiness";
import { checkGroups } from "./household-answers";
import { MarketplaceService } from "./marketplace";
import { motorAnswerIssues, motorStatus } from "./motor-readiness";
import { checkAnswers } from "./synthetic-forms";
import { parse } from "./validation";
import { SimulatorData, simulatorQuestionnaire } from "./simulator-data";

type Row = Prisma.CustomerDraftGetPayload<object>;
export type CustomerContext = {
  tx: Prisma.TransactionClient;
  now: Date;
  organizationId: string;
  correlationId: string;
  customer: Prisma.CustomerAccountGetPayload<object>;
  session: {
    id: string;
    userId: string;
    createdAt: Date;
    expiresAt: Date;
    user: { email: string };
  };
};
type Preferences = ReturnType<typeof customerPreference.parse>;
type Start = ReturnType<typeof customerDraftStart.parse>;
type Edit = ReturnType<typeof customerDraftEdit.parse>;
type MotorStart = ReturnType<typeof customerMotorStart.parse>;
type HealthStart = ReturnType<typeof customerHealthStart.parse>;
const summarySelect = {
  id: true,
  productLabel: true,
  planLabel: true,
  updatedAt: true,
  revision: true,
} as const;
const summary = ({
  id,
  productLabel,
  planLabel,
  updatedAt,
  revision,
}: Pick<Row, keyof typeof summarySelect>) => ({
  id,
  product: productLabel,
  plan: planLabel,
  updatedAt,
  revision,
});
const scope = ({ organizationId, customer }: CustomerContext) => ({
  organizationId,
  customerId: customer.id,
});

@Injectable()
export class CustomerJourneys {
  constructor(
    @Inject(ConfigurationService) private readonly config: ConfigurationService,
    @Inject(MarketplaceService)
    private readonly marketplace: MarketplaceService,
    @Inject(SimulatorData) private readonly simulator: SimulatorData,
  ) {}

  audit(context: CustomerContext, action: string, targetId: string) {
    return context.tx.auditEvent.create({
      data: {
        organizationId: context.organizationId,
        actorId: context.session.userId,
        action,
        targetId,
        correlationId: context.correlationId,
      },
    });
  }

  private async notice({ tx, organizationId, now }: CustomerContext) {
    const policy = await this.config.resolvePrivacy(tx, organizationId, now);
    return policy ? { text: policy.notice, version: policy.id } : null;
  }

  async account(context: CustomerContext) {
    const { customer, session, tx } = context;
    const where = { ...scope(context), cancelledAt: null };
    const [journeys, journeyCount, notice, history, latestPreference] =
      await Promise.all([
        tx.customerDraft.findMany({
          where,
          select: summarySelect,
          take: 50,
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        }),
        tx.customerDraft.count({ where }),
        this.notice(context),
        tx.customerConsent.findMany({
          where: scope(context),
          take: 50,
          orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
          select: {
            id: true,
            purpose: true,
            decision: true,
            recordedAt: true,
            noticeVersionId: true,
          },
        }),
        tx.customerConsent.findFirst({
          where: { ...scope(context), purpose: "optional-updates" },
          orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
          select: { noticeVersionId: true, decision: true },
        }),
      ]);
    return {
      displayName: customer.displayName,
      email: session.user.email,
      emailVerified: Boolean(customer.emailVerifiedAt),
      mobileVerified: Boolean(customer.mobileVerifiedAt),
      optionalUpdates: Boolean(
        customer.optionalUpdates &&
        notice &&
        latestPreference?.noticeVersionId === notice.version &&
        latestPreference.decision === "GRANTED",
      ),
      notice,
      history: history.map(({ noticeVersionId, ...row }) => ({
        ...row,
        noticeVersion: noticeVersionId,
      })),
      security: { signedInAt: session.createdAt, expiresAt: session.expiresAt },
      journeys: journeys.map(summary),
      journeyCount,
    };
  }

  private consent(
    context: CustomerContext,
    version: string,
    purpose: string,
    granted: boolean,
  ) {
    return context.tx.customerConsent.create({
      data: {
        ...scope(context),
        noticeVersionId: version,
        purpose,
        decision: granted ? "GRANTED" : "WITHDRAWN",
      },
    });
  }

  async simulatorConsent(context: CustomerContext, row: Row, purpose: string) {
    if ((await this.notice(context))?.version !== row.noticeVersionId)
      throw new ConflictException(
        "Review the current privacy notice in a new draft before sharing synthetic inputs.",
      );
    await this.consent(context, row.noticeVersionId, purpose, true);
  }

  async preference(context: CustomerContext, input: Preferences) {
    const { customer, tx } = context;
    const notice = await this.notice(context);
    const previous = await tx.customerConsent.findFirst({
      where: { ...scope(context), purpose: "optional-updates" },
      orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
    });
    const version =
      notice?.version ??
      (!input.enabled ? previous?.noticeVersionId : undefined);
    if (!version || input.noticeVersion !== version)
      throw new ConflictException(
        "Reload the current privacy notice before saving.",
      );
    if (
      customer.optionalUpdates !== input.enabled ||
      (input.enabled && previous?.noticeVersionId !== version)
    ) {
      await tx.customerAccount.update({
        where: { id: customer.id },
        data: { optionalUpdates: input.enabled },
      });
      await this.consent(context, version, "optional-updates", input.enabled);
      await this.audit(context, "customer.preference.updated", customer.id);
    }
    return { optionalUpdates: input.enabled };
  }

  async selection(
    context: CustomerContext,
    { productId, planId }: Pick<Start, "productId" | "planId">,
  ) {
    const { tx, organizationId, now } = context;
    const [product] = await this.marketplace.products(
      tx,
      organizationId,
      now,
      productId,
    );
    const plan = product?.plans.find(({ id }) => id === planId);
    if (!product || !plan)
      throw new NotFoundException("This plan is unavailable.");
    const [form, notice, catalog] = await Promise.all([
      this.marketplace.customerForm(tx, organizationId, now, productId, planId),
      this.notice(context),
      tx.productVersion.findUnique({
        where: { productId_version: { productId, version: product.version } },
        select: { product: { select: { categoryId: true } } },
      }),
    ]);
    if (!form || !notice || !catalog || form.form.key === healthFormKey)
      throw new NotFoundException("This plan has no published private draft.");
    return {
      product,
      plan,
      form,
      notice,
      categoryId: catalog.product.categoryId,
    };
  }

  async start(context: CustomerContext, input: Start) {
    const existing = await context.tx.customerDraft.findFirst({
      where: { ...scope(context), id: input.draftId },
    });
    if (existing) {
      if (
        existing.cancelledAt ||
        motorFormCategory(existing.formKey) ||
        existing.formKey === healthFormKey ||
        existing.productId !== input.productId ||
        existing.planId !== input.planId
      )
        throw new ConflictException(
          "This draft request has already been used.",
        );
      return summary(existing);
    }
    return this.createDraft(
      context,
      input,
      await this.selection(context, input),
    );
  }

  async motorSelection(context: CustomerContext, category: MotorCategory) {
    const { tx, organizationId, now } = context;
    const [choices, notice] = await Promise.all([
      this.marketplace.motorSelections(tx, organizationId, now, category),
      this.notice(context),
    ]);
    const selection = choices.find((choice) => choice.category === category);
    if (!selection || !notice)
      throw new NotFoundException(
        "This vehicle journey is currently unavailable.",
      );
    return { ...selection, notice };
  }

  async startMotor(context: CustomerContext, input: MotorStart) {
    const existing = await context.tx.customerDraft.findFirst({
      where: { ...scope(context), id: input.draftId },
    });
    if (existing) {
      const answers = parse(formValues, existing.answers);
      if (
        existing.cancelledAt ||
        motorFormCategory(existing.formKey) !== input.category ||
        answers.motor_entry !== input.entry
      )
        throw new ConflictException(
          "This draft request has already been used.",
        );
      return summary(existing);
    }
    const selection = await this.motorSelection(context, input.category);
    const questionnaire = customerQuestionnaire(
      selection.form.bundle,
      selection.form.form,
    )!;
    const answers = {
      motor_category: input.category,
      motor_entry: input.entry,
      [mandatoryField.key]: true,
      ...(input.registration && { motor_registration: input.registration }),
    };
    const { values, issues } = checkAnswers(
      questionnaire.bundle,
      questionnaire.form,
      {},
      { values: answers, clear: [], submit: false },
      customerFieldAccess(questionnaire.form.key),
    );
    if (issues.length)
      throw new BadRequestException({
        message: "Check the vehicle details.",
        issues,
      });
    return this.createDraft(context, input, selection, values);
  }

  async healthSelection(context: CustomerContext, entry: HealthEntry) {
    const { tx, organizationId, now } = context;
    const [selection, notice] = await Promise.all([
      this.marketplace.healthSelection(tx, organizationId, now, entry),
      this.notice(context),
    ]);
    if (!selection || !notice)
      throw new NotFoundException(
        "This health journey is currently unavailable.",
      );
    return { ...selection, notice };
  }

  async startHealth(context: CustomerContext, input: HealthStart) {
    const existing = await context.tx.customerDraft.findFirst({
      where: { ...scope(context), id: input.draftId },
    });
    if (existing) {
      if (
        existing.cancelledAt ||
        existing.formKey !== healthFormKey ||
        parse(formValues, existing.answers).health_entry !== input.entry
      )
        throw new ConflictException(
          "This draft request has already been used.",
        );
      return summary(existing);
    }
    const selection = await this.healthSelection(context, input.entry);
    const questionnaire = customerQuestionnaire(
      selection.form.bundle,
      selection.form.form,
    )!;
    const entry = input.entry;
    const answers = {
      health_entry: entry,
      health_layered: entry === "top_up" || entry === "super_top_up",
      ...(entry === "individual" || entry === "family"
        ? { health_coverage: entry }
        : {}),
      ...(entry === "renewal" || entry === "portability"
        ? { health_history: true, health_prior_intent: entry }
        : {}),
      [mandatoryField.key]: true,
    };
    const { values, issues } = checkAnswers(
      questionnaire.bundle,
      questionnaire.form,
      {},
      { values: answers, clear: [], submit: false },
      customerFieldAccess(healthFormKey),
    );
    if (issues.length)
      throw new NotFoundException(
        "This health journey is currently unavailable.",
      );
    return this.createDraft(context, input, selection, values);
  }

  private async createDraft(
    context: CustomerContext,
    input: Pick<Start, "draftId" | "noticeVersion">,
    {
      product,
      plan,
      form,
      notice,
      categoryId,
    }: Awaited<ReturnType<CustomerJourneys["selection"]>>,
    answers: Record<string, FormValue> = {},
  ) {
    if (input.noticeVersion !== notice.version)
      throw new ConflictException(
        "The privacy notice changed. Review it before creating a draft.",
      );
    const simulator =
      motorFormCategory(form.form.key) || form.form.key === healthFormKey
        ? await this.simulator.load(context)
        : null;
    // A collision with any other owner reveals no draft details.
    const result = await context.tx.customerDraft.createMany({
      data: {
        id: input.draftId,
        ...scope(context),
        categoryId,
        productId: product.id,
        planId: plan.id,
        productVersion: product.version,
        productLabel: motorFormCategory(form.form.key)
          ? "Motor insurance"
          : form.form.key === healthFormKey
            ? "Health insurance"
            : product.name,
        planLabel: motorFormCategory(form.form.key)
          ? form.form.label
          : form.form.key === healthFormKey
            ? (form.bundle.fields
                .find(({ key }) => key === "health_entry")
                ?.options.find(({ key }) => key === answers.health_entry)
                ?.label ?? form.form.label)
            : plan.name,
        formKey: form.form.key,
        formVersionId: form.version,
        noticeVersionId: notice.version,
        simulatorVersionId: simulator?.versionId,
        pinnedAt: context.now,
        answers,
      },
      skipDuplicates: true,
    });
    if (!result.count)
      throw new ConflictException("This draft request has already been used.");
    await this.consent(context, notice.version, "private-draft", true);
    await this.audit(context, "customer.draft.created", input.draftId);
    return summary(await this.owned(context, input.draftId));
  }

  async owned(context: CustomerContext, id: string) {
    const row = await context.tx.customerDraft.findFirst({
      where: { ...scope(context), id, cancelledAt: null },
    });
    if (!row) throw new NotFoundException("Draft not found.");
    return row;
  }

  private async historical(context: CustomerContext, row: Row) {
    const { tx, organizationId } = context;
    const snapshot = await this.config.formSnapshot(
      tx,
      organizationId,
      row.formVersionId,
      row.pinnedAt,
    );
    const form = snapshot?.bundle.forms.find(
      ({ key, retired }) => key === row.formKey && !retired,
    );
    if (!snapshot || !form)
      throw new ConflictException("The pinned questions are unavailable.");
    const materialized = await this.config.materializeForm(
      tx,
      organizationId,
      snapshot.bundle,
      form,
      row.pinnedAt,
      "historical",
    );
    const questionnaire = customerQuestionnaire(
      materialized.bundle,
      materialized.form,
    );
    if (!questionnaire)
      throw new ConflictException("The pinned questions are unavailable.");
    const data = row.simulatorVersionId
      ? await this.simulator.load(context, {
          id: row.simulatorVersionId,
          at: row.pinnedAt,
        })
      : null;
    return {
      snapshot,
      form,
      data,
      questionnaire: data
        ? simulatorQuestionnaire(questionnaire, data)
        : questionnaire,
    };
  }

  private async editable(
    context: CustomerContext,
    row: Row,
    historical: Awaited<ReturnType<CustomerJourneys["historical"]>>,
  ) {
    const { tx, organizationId, now } = context;
    if (row.simulatorVersionId && !historical.data) return null;
    if (
      row.formKey === healthFormKey &&
      (await this.notice(context))?.version !== row.noticeVersionId
    )
      return null;
    const [product] = await this.marketplace.products(
      tx,
      organizationId,
      now,
      row.productId,
    );
    if (
      product?.version !== row.productVersion ||
      !product.plans.some(({ id }) => id === row.planId)
    )
      return null;
    const approved = await this.config.formSnapshot(
      tx,
      organizationId,
      undefined,
      now,
    );
    if (!approved) return null;
    if (approved.version.id !== row.formVersionId) {
      const currentForm = approved.bundle.forms.find(
        ({ key }) => key === row.formKey,
      );
      const keys = new Set(
        [
          ...historical.form.steps.flatMap(({ groups }) =>
            groups.flatMap(({ fields }) => fields),
          ),
          ...(historical.form.repeating ?? []).flatMap(({ fields }) => fields),
        ].map(({ field }) => field),
      );
      const definitions = (snapshot: typeof approved) =>
        snapshot.bundle.fields
          .filter(({ key }) => keys.has(key))
          .sort((a, b) => a.key.localeCompare(b.key));
      if (
        JSON.stringify(currentForm) !== JSON.stringify(historical.form) ||
        JSON.stringify(definitions(approved)) !==
          JSON.stringify(definitions(historical.snapshot))
      )
        return null;
    }
    try {
      const current = await this.config.materializeForm(
        tx,
        organizationId,
        historical.snapshot.bundle,
        historical.form,
        now,
        "edit",
      );
      const questionnaire = customerQuestionnaire(current.bundle, current.form);
      return questionnaire && historical.data
        ? simulatorQuestionnaire(questionnaire, historical.data)
        : questionnaire;
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException
      )
        return null;
      throw error;
    }
  }

  private project(
    row: Row,
    questionnaire: CustomerJourney["questionnaire"],
    readOnly: boolean,
    requirements: string[],
    now: Date,
    data: Awaited<ReturnType<SimulatorData["load"]>>,
  ) {
    const allowed = customerFieldAccess(row.formKey);
    const stored = parse(formValues, row.answers);
    const keys = new Set(questionnaire.bundle.fields.map(({ key }) => key));
    const answers = Object.fromEntries(
      Object.entries(stored).filter(([key]) => keys.has(key)),
    );
    const { issues, values } = checkAnswers(
      questionnaire.bundle,
      questionnaire.form,
      answers,
      { values: {}, clear: [], submit: true },
      allowed,
    );
    const motor = motorStatus(
      row,
      questionnaire,
      requirements,
      values,
      issues.some(({ field }) => values[field] === undefined),
      readOnly ||
        issues.some(({ field }) => values[field] !== undefined) ||
        Object.keys(answers).some((key) => values[key] === undefined) ||
        motorAnswerIssues(values, now).length > 0 ||
        values[mandatoryField.key] === false,
      now,
    );
    const isHealth = row.formKey === healthFormKey;
    const storedGroups = isHealth ? parse(groupValues, row.groupAnswers) : {};
    const checked = checkGroups(
      questionnaire.bundle,
      questionnaire.form,
      values,
      storedGroups,
      storedGroups,
      true,
      allowed,
    );
    const health = healthStatus(
      row,
      questionnaire,
      requirements,
      values,
      checked.groups,
      issues.some(({ field }) => values[field] === undefined) ||
        checked.issues.some(
          ({ message }) =>
            message === "Required field is missing" ||
            message.startsWith("Enter "),
        ),
      readOnly ||
        issues.some(({ field }) => values[field] !== undefined) ||
        checked.issues.some(
          ({ message }) =>
            message !== "Required field is missing" &&
            !message.startsWith("Enter "),
        ) ||
        Object.keys(answers).some((key) => values[key] === undefined) ||
        values[mandatoryField.key] === false,
    );
    const simulator = data
      ? {
          quotation:
            (Boolean(health) &&
              ["individual", "family"].includes(String(values.health_entry)) &&
              data.policy.capabilities.includes("health")) ||
            (Boolean(motor) &&
              values.motor_category !== "commercial" &&
              data.policy.capabilities.includes("motor")),
          registration:
            Boolean(motor) &&
            values.motor_category !== "commercial" &&
            values.motor_entry !== "new" &&
            data.policy.capabilities.includes("registration"),
        }
      : undefined;
    if (simulator?.quotation) {
      if (health) health.quotationProvider.state = "simulator-configured";
      if (motor) motor.quotationProvider.state = "simulator-configured";
    }
    if (motor && simulator?.registration)
      motor.registrationLookup.state = "simulator-configured";
    return {
      ...summary(row),
      questionnaire,
      answers,
      step: row.step,
      readOnly,
      complete: health
        ? health.readiness.state === "ready-for-quotation"
        : motor
          ? motor.readiness.state === "ready-for-quotation"
          : !issues.length,
      ...(motor && { motor }),
      ...(health && { health, groupAnswers: checked.groups }),
      ...(simulator && { simulator }),
    };
  }

  async draft(context: CustomerContext, id: string) {
    const row = await this.owned(context, id);
    const historical = await this.historical(context, row);
    const editable = await this.editable(context, row, historical);
    return this.project(
      row,
      editable ?? historical.questionnaire,
      !editable,
      historical.form.product?.versionIds ?? [],
      context.now,
      historical.data,
    );
  }

  async edit(context: CustomerContext, id: string, input: Edit) {
    const row = await this.owned(context, id);
    requireRevision(input.revision, row.revision);
    const historical = await this.historical(context, row);
    const questionnaire = await this.editable(context, row, historical);
    if (!questionnaire)
      throw new ConflictException(
        "This plan or its requirements changed. Your pinned draft is read-only.",
      );
    const { bundle, form } = questionnaire;
    const allowed = customerFieldAccess(row.formKey);
    const isHealth = row.formKey === healthFormKey;
    if (input.step > form.steps.length)
      throw new BadRequestException("Invalid journey step.");
    const stored = parse(formValues, row.answers);
    const { values, issues } = checkAnswers(
      bundle,
      form,
      stored,
      { ...input, submit: false },
      allowed,
    );
    if (motorFormCategory(row.formKey)) {
      for (const field of ["motor_category", "motor_entry"]) {
        if (values[field] !== stored[field])
          issues.push({
            field,
            message: "Start a new draft to change this selection.",
          });
      }
      issues.push(...motorAnswerIssues(values, context.now));
    }
    const storedGroups = isHealth ? parse(groupValues, row.groupAnswers) : {};
    const checked = checkGroups(
      bundle,
      form,
      values,
      storedGroups,
      input.groups,
      false,
      allowed,
    );
    issues.push(...checked.issues);
    const advancing = input.step > row.step || input.step === form.steps.length;
    if (isHealth) {
      for (const [field, locked] of [
        ["health_entry", true],
        ["health_layered", true],
        [
          "health_coverage",
          stored.health_entry === "individual" ||
            stored.health_entry === "family",
        ],
        [
          "health_history",
          stored.health_entry === "renewal" ||
            stored.health_entry === "portability",
        ],
        [
          "health_prior_intent",
          stored.health_entry === "renewal" ||
            stored.health_entry === "portability",
        ],
      ] as const) {
        if (locked && values[field] !== stored[field])
          issues.push({
            field,
            message: "Start a new draft to change this selection.",
          });
      }
      issues.push(
        ...healthAnswerIssues(
          values,
          checked.groups,
          advancing ? input.step : 0,
        ),
      );
      if (advancing) {
        const required = checkGroups(
          bundle,
          form,
          values,
          checked.groups,
          undefined,
          true,
          allowed,
        );
        issues.push(
          ...required.issues.filter(({ field }) => {
            const key = field.split("/").at(-1);
            return (
              field === healthMembers ||
              healthMemberSections.relationship.includes(key ?? "") ||
              (input.step > 1 &&
                healthMemberSections.information.includes(key ?? "")) ||
              input.step === form.steps.length
            );
          }),
        );
      }
    }
    const previousFields = new Set(
      form.steps
        .slice(0, input.step)
        .flatMap(({ groups }) =>
          groups.flatMap(({ fields }) => fields.map(({ field }) => field)),
        ),
    );
    if (advancing) {
      for (const { field, required } of evaluateForm(bundle, form, values)) {
        if (
          required &&
          previousFields.has(field.key) &&
          values[field.key] === undefined
        )
          issues.push({
            field: field.key,
            message: "This question is required.",
          });
      }
    }
    if (values[mandatoryField.key] === false)
      issues.push({
        field: mandatoryField.key,
        message: "Confirm that you are using synthetic data.",
      });
    if (issues.length)
      throw new BadRequestException({
        message: "Check the highlighted questions.",
        issues,
      });
    const updated = await context.tx.customerDraft.updateMany({
      where: {
        ...scope(context),
        id,
        revision: input.revision,
        cancelledAt: null,
      },
      data: {
        answers: values satisfies Record<string, FormValue>,
        ...(isHealth && { groupAnswers: checked.groups }),
        step: input.step,
        revision: { increment: 1 },
      },
    });
    if (!updated.count)
      throw new ConflictException(
        "This draft changed. Reload it before saving.",
      );
    await this.audit(context, "customer.draft.saved", id);
    return this.project(
      await this.owned(context, id),
      questionnaire,
      false,
      historical.form.product?.versionIds ?? [],
      context.now,
      historical.data,
    );
  }

  async cancel(context: CustomerContext, id: string, revision: number) {
    requireRevision(revision, (await this.owned(context, id)).revision);
    const result = await context.tx.customerDraft.updateMany({
      where: { ...scope(context), id, revision, cancelledAt: null },
      data: { cancelledAt: context.now, revision: { increment: 1 } },
    });
    if (!result.count)
      throw new ConflictException(
        "This draft changed. Reload it before cancelling.",
      );
    await this.audit(context, "customer.draft.cancelled", id);
    return { cancelled: true };
  }
}
