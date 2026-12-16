import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import {
  healthFormKey,
  motorFormCategory,
  simulatorDatasetSubject,
  type CustomerJourney,
  type FormBundle,
  type HealthQuotationRequest,
  type MotorQuotationRequest,
  type RuntimeField,
} from "@insurance/contracts";
import { simulatorBundle, type SimulatorBundle } from "@insurance/validation";
import { ConfigurationService } from "./configuration-service";
import type { CustomerContext } from "./customer-journeys";
import { ENVIRONMENT } from "./infrastructure";
import { ProviderRegistry } from "./providers";
import type { RatingInput } from "./simulator-provider";

export type PublishedSimulatorData = SimulatorBundle & {
  versionId: string;
  digest: string;
};
type Product = SimulatorBundle["runtime"]["products"][number];
type Option = RuntimeField["options"][number];

@Injectable()
export class SimulatorData {
  private readonly log = new Logger("SimulatorData");
  private cached?: { digest: string; bundle: SimulatorBundle };

  constructor(
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(ConfigurationService) private readonly config: ConfigurationService,
    @Inject(ProviderRegistry) private readonly registry: ProviderRegistry,
  ) {}

  async load(
    context: CustomerContext,
    pin?: { id: string; at: Date },
  ): Promise<PublishedSimulatorData | null> {
    const directory = this.env.INSURANCE_SIMULATOR_DATA;
    if (!directory || !this.registry.insuranceRating()) return null;
    const publication = await this.config.simulatorDatasetPublication(
      context.tx,
      context.organizationId,
      simulatorDatasetSubject,
      pin?.at ?? context.now,
      pin?.id,
    );
    if (!publication) return null;
    const { id: versionId, digest } = publication;
    try {
      if (this.cached?.digest !== digest) {
        if (!isAbsolute(directory)) throw new Error("Relative dataset path");
        const bytes = await readFile(resolve(directory, digest + ".json"));
        if (createHash("sha256").update(bytes).digest("hex") !== digest)
          throw new Error("Dataset checksum mismatch");
        this.cached = {
          digest,
          bundle: simulatorBundle.parse(JSON.parse(bytes.toString("utf8"))),
        };
      }
      return { ...this.cached.bundle, versionId, digest };
    } catch {
      this.log.warn("Approved simulator dataset could not be loaded");
      return null;
    }
  }

  async forOperation(context: CustomerContext, pin: { id: string; at: Date }) {
    const published = await this.config.simulatorDatasetPublication(
      context.tx,
      context.organizationId,
      simulatorDatasetSubject,
      context.now,
    );
    const data = await this.load(context, pin);
    if (!data || published?.id !== data.versionId)
      throw new ServiceUnavailableException(
        "The draft's simulator dataset is unavailable for new requests. Start a new draft when a dataset is published.",
      );
    return data;
  }
}

export function simulatorQuestionnaire(
  question: CustomerJourney["questionnaire"],
  data: PublishedSimulatorData,
): CustomerJourney["questionnaire"] {
  const category = motorFormCategory(question.form.key);
  const options = new Map<string, Map<string, Option>>();
  function add(
    field: string,
    key: string,
    label: string,
    parentId: string | null = null,
  ) {
    const list = options.get(field) ?? new Map<string, Option>();
    list.set(JSON.stringify([parentId, key]), {
      key,
      label,
      parentId,
      available: true,
    });
    options.set(field, list);
  }
  if (category === "car" || category === "bike") {
    for (const row of data.runtime.variants.filter(
      (variant) => variant.category === category,
    )) {
      add("motor_make", row.make, row.makeLabel, category);
      add("motor_model", row.model, row.modelLabel, row.make);
      add("motor_variant", row.variant, row.variantLabel, row.model);
      add("motor_fuel", row.fuel, row.fuelLabel, row.variant);
    }
    for (const row of data.runtime.rtos) {
      add("motor_location", row.place, row.placeLabel);
      add("motor_rto", row.key, row.label, row.place);
    }
  } else if (question.form.key === healthFormKey) {
    for (const row of data.runtime.healthLocations) {
      add("health_state", row.state, row.stateLabel);
      add("health_city", row.city, row.cityLabel, row.state);
      add("health_pin", row.pin, row.pinLabel, row.city);
    }
  }
  if (category || question.form.key === healthFormKey) {
    const line = category ? "motor" : "health";
    for (const insurer of data.runtime.insurers.filter(({ lines }) =>
      lines.includes(line),
    )) {
      const key =
        "sim_insurer_" +
        createHash("sha256").update(insurer.id).digest("hex").slice(0, 16);
      add(
        category ? "motor_previous_insurer" : "health_prior_insurer",
        key,
        insurer.name,
      );
    }
  }
  const importedVehicle = new Set([
    "motor_make",
    "motor_model",
    "motor_variant",
    "motor_fuel",
  ]);
  const bundle: FormBundle = {
    ...question.bundle,
    fields: question.bundle.fields.map((field) => {
      const list = options.get(field.key);
      if (!list || !field.master) return field;
      return {
        ...field,
        options: [
          ...(importedVehicle.has(field.key) ? [] : field.options),
          ...[...list.values()].sort((a, b) => a.label.localeCompare(b.label)),
        ],
      };
    }),
  };
  return { ...question, bundle };
}

function productFor(
  data: PublishedSimulatorData,
  line: RatingInput["line"],
  code: string | undefined,
): Product {
  const product = data.runtime.products.find(
    (row) => row.code === code && row.line === line,
  );
  if (!data.policy.capabilities.includes(line) || !product)
    throw new ConflictException(
      "This cover has no published simulator product mapping.",
    );
  return product;
}

export function motorRating(
  data: PublishedSimulatorData,
  request: MotorQuotationRequest,
) {
  const { vehicle, coverage, previousInsurance, ownershipTransfer } = request;
  const variant = data.runtime.variants.find(
    (row) =>
      row.variant === vehicle.variant &&
      row.make === vehicle.manufacturer &&
      row.model === vehicle.model &&
      row.fuel === vehicle.fuel &&
      row.category === vehicle.category,
  );
  if (!variant)
    throw new ConflictException(
      "Choose an imported car or bike variant for simulator quotations.",
    );
  const zoneTier =
    data.runtime.rtos.find(
      ({ key, place }) => key === vehicle.rto && place === vehicle.location,
    )?.tier ?? data.policy.motor.legacyTiers[vehicle.rto];
  if (!zoneTier)
    throw new ConflictException(
      "No simulator rating tier is published for this RTO.",
    );
  const product = productFor(
    data,
    "motor",
    data.policy.motor.products[coverage.type],
  );
  const addOns = coverage.addOns
    .map((key) => {
      const option = product.addOns?.find(
        ({ code }) => code === data.policy.motor.addOns[key],
      );
      if (!option)
        throw new ConflictException(
          "One of the chosen add-ons is unavailable for this cover.",
        );
      return option.code;
    })
    .sort();
  const deductible = coverage.deductible
    ? data.policy.motor.deductibles[coverage.deductible]
    : 0;
  if (deductible === undefined || !product.deductibles?.includes(deductible))
    throw new ConflictException(
      "Choose an available deductible for this cover.",
    );
  const declared =
    previousInsurance?.hasPolicy &&
    !previousInsurance.breakIn &&
    !previousInsurance.claims &&
    !ownershipTransfer
      ? (data.policy.motor.ncb[previousInsurance.ncb] ?? 0)
      : 0;
  const ncbPercent = product.ncbSlabs?.includes(declared) ? declared : 0;
  const input: RatingInput = {
    line: "motor",
    body: {
      variantId: variant.id,
      manufacturingYear: vehicle.manufactureYear,
      zoneTier,
      addOns,
      deductible,
      ncbPercent,
    },
  };
  return { input, product };
}

export function healthRating(
  data: PublishedSimulatorData,
  request: HealthQuotationRequest,
) {
  const product = productFor(
    data,
    "health",
    data.policy.health.products[request.entry],
  );
  const { state, city, pin } = request.location;
  const zoneTier =
    data.runtime.healthLocations.find(
      (row) => row.state === state && row.city === city && row.pin === pin,
    )?.tier ?? data.policy.health.legacyTiers[pin];
  const sumInsured = data.policy.health.sums[request.coverage.sumInsured];
  if (
    !zoneTier ||
    !sumInsured ||
    !product.sumInsuredSlabs?.includes(sumInsured)
  )
    throw new ConflictException(
      "Choose a mapped location and an available sum insured for this cover.",
    );
  if (request.members.length > (product.maxMembers ?? 1))
    throw new ConflictException(
      "This simulator product supports fewer members.",
    );
  if (!product.ageRange)
    throw new ConflictException(
      "This simulator product has no approved member range.",
    );
  const [min, max] = product.ageRange;
  const members = request.members.map(({ relationship, age, medical }) => {
    const band = data.policy.health.priceAgeBands
      .filter(([start]) => age >= start)
      .at(-1);
    if (
      age < min ||
      age > max ||
      !band ||
      band[1] < min ||
      band[1] > max ||
      relationship === "other" ||
      (product.relationships && !product.relationships.includes(relationship))
    )
      throw new ConflictException(
        "One of the member ages or relationships is outside this simulator product's eligibility.",
      );
    return {
      relationship,
      age: band[1],
      preExisting: medical.preExisting,
      ...(relationship !== "child" && { smoker: medical.smoker === true }),
    };
  });
  const input: RatingInput = {
    line: "health",
    body: { sumInsured, zoneTier, members },
  };
  return { input, product };
}
