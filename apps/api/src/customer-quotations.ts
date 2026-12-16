import { createHash } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  formValues,
  motorFormCategory,
  quoteOutcomes,
  type CustomerQuoteResult,
  type CustomerRcResult,
  type QuoteOutcome,
  type simulatorConsent,
  type simulatorLookup,
} from "@insurance/contracts";
import { Prisma } from "@insurance/database";
import { CustomerJourneys, type CustomerContext } from "./customer-journeys";
import { requireRevision } from "./edit-revision";
import { ProviderRegistry } from "./providers";
import { SimulatorData, healthRating, motorRating } from "./simulator-data";
import { ProviderError, type SimulatorVersions } from "./simulator-provider";
import { parse } from "./validation";

type QuoteRow = Prisma.CustomerQuotationGetPayload<object>;
const owner = (context: CustomerContext, draftId: string) => ({
  organizationId: context.organizationId,
  customerId: context.customer.id,
  draftId,
});
const leaseMs = 20_000;

function view(row: QuoteRow, revision: number, now: Date): CustomerQuoteResult {
  const outcomes = row.outcomes ? quoteOutcomes.parse(row.outcomes) : [];
  const quotes = outcomes.filter((outcome) => outcome.status === "quoted");
  let status: CustomerQuoteResult["status"] = "pending";
  if (row.revision !== revision) status = "superseded";
  else if (!row.outcomes && row.leaseUntil <= now) status = "failed";
  else if (row.outcomes) {
    if (!quotes.length) status = "failed";
    else if (
      quotes.every(({ expiresAt }) => Date.parse(expiresAt) <= now.getTime())
    )
      status = "expired";
    else status = quotes.length === outcomes.length ? "quoted" : "partial";
  }
  return {
    id: row.id,
    revision: row.revision,
    line: row.line === "motor" ? "motor" : "health",
    status,
    outcomes,
  };
}

@Injectable()
export class CustomerQuotations {
  private readonly log = new Logger("CustomerQuotations");

  constructor(
    @Inject(CustomerJourneys) private readonly journeys: CustomerJourneys,
    @Inject(SimulatorData) private readonly data: SimulatorData,
    @Inject(ProviderRegistry) private readonly registry: ProviderRegistry,
  ) {}

  async providerHealth(versions: SimulatorVersions) {
    const provider = this.registry.insuranceRating();
    return {
      status:
        provider && (await provider.health(versions))
          ? "available"
          : "unavailable",
    };
  }

  async latest(context: CustomerContext, draftId: string, id?: string) {
    const draft = await this.journeys.owned(context, draftId);
    const row = await context.tx.customerQuotation.findFirst({
      where: { ...owner(context, draftId), ...(id && { id }) },
      orderBy: [{ revision: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    if (id && !row) throw new NotFoundException("Quotation request not found.");
    return row ? view(row, draft.revision, context.now) : null;
  }

  async reserve(
    context: CustomerContext,
    draftId: string,
    request: ReturnType<typeof simulatorConsent.parse>,
  ) {
    const { tx, now } = context;
    const draft = await this.journeys.owned(context, draftId);
    const scope = owner(context, draftId);
    const existing = await tx.customerQuotation.findFirst({
      where: { ...scope, id: request.requestId },
    });
    if (existing) {
      requireRevision(request.revision, existing.revision);
      if (
        existing.outcomes ||
        existing.leaseUntil > now ||
        draft.revision !== existing.revision
      )
        return { existing: view(existing, draft.revision, now) };
    }
    requireRevision(request.revision, draft.revision);
    const current = await this.latest(context, draftId);
    if (
      !existing &&
      current?.revision === draft.revision &&
      ["pending", "quoted", "partial"].includes(current.status)
    )
      return { existing: current };
    if (!draft.simulatorVersionId)
      throw new ConflictException(
        "Start a new simulator-enabled draft to request quotations.",
      );
    const data = await this.data.forOperation(context, {
      id: draft.simulatorVersionId,
      at: draft.pinnedAt,
    });
    const record = await this.journeys.draft(context, draftId);
    if (
      !record.simulator?.quotation ||
      record.readOnly ||
      record.step !== record.questionnaire.form.steps.length
    )
      throw new ConflictException(
        "Review a complete eligible draft before requesting quotations.",
      );
    const motor = record.motor?.readiness;
    const health = record.health?.readiness;
    const ready =
      motor?.state === "ready-for-quotation"
        ? motor
        : health?.state === "ready-for-quotation"
          ? health
          : undefined;
    if (!ready)
      throw new ConflictException(
        "Complete the details before requesting quotations.",
      );
    const rating =
      "vehicle" in ready.request
        ? motorRating(data, ready.request)
        : healthRating(data, ready.request);
    const { input, product } = rating;
    const offers = product.insurerIds.map((id) =>
      data.runtime.insurers.find((row) => row.id === id),
    );
    if (offers.length < 2 || offers.some((offer) => !offer))
      throw new ServiceUnavailableException(
        "No eligible simulator offers are configured.",
      );
    const configuration = {
      ...ready.request.configuration,
      mappingVersion: data.versionId,
      datasetDigest: data.digest,
      rulesVersion: data.policy.version,
      provider: "local-simulator",
      insurerProduct: product.code,
      insurerProductVersion: product.version,
      rateVersion: data.manifest.pricingVersion,
      inputDigest: createHash("sha256")
        .update(JSON.stringify(input))
        .digest("hex"),
    } satisfies Prisma.InputJsonValue;
    const leaseUntil = new Date(now.getTime() + leaseMs);
    if (existing) {
      if (
        JSON.stringify(
          (existing.configuration as Prisma.JsonObject).inputDigest,
        ) !== JSON.stringify(configuration.inputDigest)
      )
        throw new ConflictException(
          "The pricing inputs changed. Use a new request identifier.",
        );
      await tx.customerQuotation.update({
        where: { id: existing.id, ...scope },
        data: { leaseUntil },
      });
    } else {
      const created = await tx.customerQuotation.createMany({
        data: {
          ...scope,
          id: request.requestId,
          revision: request.revision,
          line: input.line,
          leaseUntil,
          configuration,
        },
        skipDuplicates: true,
      });
      if (!created.count)
        throw new ConflictException(
          "This quotation request identifier is unavailable.",
        );
      await this.journeys.simulatorConsent(
        context,
        draft,
        "synthetic-quotation",
      );
      await this.journeys.audit(
        context,
        "customer.quotation.requested",
        request.requestId,
      );
    }
    if (existing)
      await this.journeys.simulatorConsent(
        context,
        draft,
        "synthetic-quotation",
      );
    return {
      task: {
        id: request.requestId,
        leaseUntil,
        input,
        product,
        offers: offers.filter((offer) => offer !== undefined),
        versions: {
          dataVersion: data.manifest.dataVersion,
          pricingVersion: data.manifest.pricingVersion,
        },
      },
    };
  }

  async execute(
    task: NonNullable<
      Awaited<ReturnType<CustomerQuotations["reserve"]>>["task"]
    >,
  ) {
    const provider = this.registry.insuranceRating();
    const healthy = provider && (await provider.health(task.versions));
    return Promise.all(
      task.offers.map(async (insurer): Promise<QuoteOutcome> => {
        try {
          if (!provider || !healthy) throw new ProviderError("unavailable");
          const quote = await provider.quote(
            task.input,
            { productCode: task.product.code, insurerId: insurer.id },
            task.id,
            task.versions,
          );
          if (
            quote.productVersion !== task.product.version ||
            quote.insurer !== insurer.name
          )
            throw new ProviderError("invalid-response");
          const motorCoverage = [
            ...(task.product.covers ?? []).map(({ name }) => name),
            ...(task.product.addOns ?? [])
              .filter(
                ({ code }) =>
                  task.input.line === "motor" &&
                  task.input.body.addOns.includes(code),
              )
              .map(({ name }) => name),
          ];
          const insuredAmountMinor =
            task.input.line === "motor" &&
            !task.product.covers?.some(({ code }) => code === "OD")
              ? 0
              : quote.insuredAmountMinor;
          return {
            status: "quoted",
            id: quote.id,
            insurer: insurer.name,
            product: task.product.name,
            expiresAt: quote.expiresAt,
            ...quote.premium,
            insuredAmountMinor,
            coverage:
              task.input.line === "motor"
                ? motorCoverage
                : (task.product.benefits ?? []).map(({ name }) => name),
            productVersion: quote.productVersion,
            pricingVersion: quote.pricingVersion,
            termsFingerprint: quote.termsFingerprint,
          };
        } catch (error) {
          const category =
            error instanceof ProviderError
              ? error.classification
              : "invalid-response";
          this.log.warn({
            operation: task.input.line,
            outcome: category,
            mode: "MOCK",
          });
          return { status: "failed", insurer: insurer.name, error: category };
        }
      }),
    );
  }

  async finish(
    context: CustomerContext,
    draftId: string,
    id: string,
    leaseUntil: Date,
    outcomes: QuoteOutcome[],
  ) {
    await this.journeys.owned(context, draftId);
    const result = await context.tx.customerQuotation.updateMany({
      where: {
        ...owner(context, draftId),
        id,
        leaseUntil,
        outcomes: { equals: Prisma.DbNull },
      },
      data: { outcomes },
    });
    if (result.count)
      await this.journeys.audit(context, "customer.quotation.completed", id);
    return this.latest(context, draftId, id);
  }

  async lookupRequest(
    context: CustomerContext,
    draftId: string,
    input: ReturnType<typeof simulatorLookup.parse>,
  ) {
    const row = await this.journeys.owned(context, draftId);
    const category = motorFormCategory(row.formKey);
    if (
      !row.simulatorVersionId ||
      !category ||
      category === "commercial" ||
      parse(formValues, row.answers).motor_entry === "new"
    )
      throw new NotFoundException(
        "Synthetic registration lookup is unavailable for this draft.",
      );
    const data = await this.data.forOperation(context, {
      id: row.simulatorVersionId,
      at: row.pinnedAt,
    });
    if (!data.policy.capabilities.includes("registration"))
      throw new ServiceUnavailableException(
        "Synthetic registration lookup is unavailable.",
      );
    await this.journeys.simulatorConsent(
      context,
      row,
      "synthetic-registration",
    );
    await this.journeys.audit(
      context,
      "customer.registration.requested",
      draftId,
    );
    return {
      category,
      data,
      registration: data.runtime.registrations.find(
        ({ alias }) => alias === input.registration,
      ),
    };
  }

  async lookup(
    task: Awaited<ReturnType<CustomerQuotations["lookupRequest"]>>,
  ): Promise<CustomerRcResult> {
    const { data, registration } = task;
    if (!registration) return { status: "not-found" };
    const provider = this.registry.insuranceRating();
    if (
      !provider ||
      !(await provider.health({
        dataVersion: data.manifest.dataVersion,
        pricingVersion: data.manifest.pricingVersion,
      }))
    )
      return { status: "unavailable" };
    const variant = data.runtime.variants.find(
      ({ id }) => id === registration.variant,
    );
    const rto = data.runtime.rtos.find(({ code }) => code === registration.rto);
    if (!variant || !rto) return { status: "invalid-response" };
    try {
      const result = await provider.lookup(registration.registration);
      if (
        result.variantId !== variant.id ||
        result.jurisdictionCode !== rto.code ||
        result.registrationYear !== registration.year
      )
        return { status: "invalid-response" };
      if (variant.category !== task.category)
        return { status: "wrong-category" };
      return {
        status: "found",
        answers: {
          motor_registration: registration.alias,
          motor_make: variant.make,
          motor_model: variant.model,
          motor_variant: variant.variant,
          motor_fuel: variant.fuel,
          motor_location: rto.place,
          motor_rto: rto.key,
          motor_manufacture_year: Math.min(
            registration.year,
            variant.manufactureTo,
          ),
          motor_registration_year: registration.year,
        },
      };
    } catch (error) {
      return {
        status:
          error instanceof ProviderError
            ? error.classification
            : "invalid-response",
      };
    }
  }
}
