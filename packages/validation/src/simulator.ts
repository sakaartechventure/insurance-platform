import { z } from "zod";
import { formKey, motorRegistrationPattern } from "@insurance/contracts";

const text = z.string().min(1).max(180);
const sourceId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const tier = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const line = z.enum(["motor", "health", "term"]);
const safeRecord = <T extends z.ZodType>(schema: T) =>
  z.record(formKey, schema);

export const simulatorManifest = z.object({
  dataVersion: text,
  pricingVersion: text,
  counts: z.record(z.string(), z.number().int().nonnegative()),
});
export const simulatorBundle = z.object({
  manifest: simulatorManifest,
  policy: z.object({
    version: text,
    capabilities: z.array(z.enum(["registration", "motor", "health"])),
    motor: z.object({
      products: safeRecord(sourceId),
      addOns: safeRecord(sourceId),
      deductibles: safeRecord(money),
      ncb: safeRecord(z.number().int().min(0).max(50)),
      legacyTiers: safeRecord(tier),
    }),
    health: z.object({
      products: safeRecord(sourceId),
      sums: safeRecord(money),
      legacyTiers: safeRecord(tier),
      priceAgeBands: z.array(z.tuple([z.number().int(), z.number().int()])),
    }),
  }),
  runtime: z.object({
    variants: z.array(
      z.object({
        id: sourceId,
        category: z.enum(["car", "bike"]),
        make: formKey,
        makeLabel: text,
        model: formKey,
        modelLabel: text,
        variant: formKey,
        variantLabel: text,
        fuel: formKey,
        fuelLabel: text,
        manufactureFrom: z.number().int(),
        manufactureTo: z.number().int(),
      }),
    ),
    rtos: z.array(
      z.object({
        code: text,
        key: formKey,
        label: text,
        place: formKey,
        placeLabel: text,
        tier,
      }),
    ),
    registrations: z.array(
      z.object({
        alias: z.string().regex(motorRegistrationPattern),
        registration: z.string().regex(/^[A-Z]{2}\d{1,2}[A-Z]{1,2}\d{4}$/),
        variant: sourceId,
        rto: text,
        year: z.number().int(),
      }),
    ),
    insurers: z.array(
      z.object({ id: sourceId, name: text, lines: z.array(line) }),
    ),
    products: z.array(
      z.object({
        code: sourceId,
        line,
        name: text,
        version: text,
        insurerIds: z.array(sourceId).max(8),
        covers: z.array(z.object({ code: sourceId, name: text })).optional(),
        benefits: z.array(z.object({ code: sourceId, name: text })).optional(),
        addOns: z
          .array(
            z.object({
              code: sourceId,
              name: text,
              eligibleVehicleAgeMaxYears: z.number().int().optional(),
            }),
          )
          .optional(),
        deductibles: z.array(money).optional(),
        ncbSlabs: z.array(money).optional(),
        sumInsuredSlabs: z.array(money).optional(),
        ageRange: z.tuple([z.number().int(), z.number().int()]).optional(),
        maxMembers: z.number().int().optional(),
        relationships: z.array(text).optional(),
      }),
    ),
    healthLocations: z.array(
      z.object({
        state: formKey,
        stateLabel: text,
        city: formKey,
        cityLabel: text,
        pin: formKey,
        pinLabel: text,
        tier,
      }),
    ),
  }),
});
export type SimulatorBundle = z.infer<typeof simulatorBundle>;

export const simulatorRcResponse = z.object({
  registrationNumber: text,
  source: z.literal("synthetic-rc-fixture"),
  simulated: z.literal(true),
  rc: z.object({
    isSynthetic: z.literal(true),
    variantId: sourceId,
    rtoCode: text,
    registrationDate: z.iso.date(),
  }),
  variant: z.object({ id: sourceId, priceIsSynthetic: z.literal(true) }),
});
export const simulatorHealthResponse = z.object({
  status: z.literal("ok"),
  mode: z.literal("SIMULATED"),
  dataVersion: text,
  pricingVersion: text,
});
const healthMember = z.object({ relationship: text, age: z.number().int() });
export const simulatorQuoteResponse = z.object({
  quoteId: sourceId,
  line: z.enum(["motor", "health"]),
  productCode: sourceId,
  productVersion: text,
  insurerId: sourceId,
  insurerName: text,
  expiresAt: z.iso.datetime(),
  status: z.literal("active"),
  termsFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  pricingVersion: text,
  simulated: z.literal(true),
  pricing: z.object({
    simulated: z.literal(true),
    line: z.enum(["motor", "health"]),
    pricingVersion: text,
    netPaise: money,
    gstPaise: money,
    totalPaise: money,
    minorUnit: z.literal(100),
    idv: money.optional(),
    pricingSnapshot: z.object({ sumInsured: money.optional() }),
    members: z.array(healthMember).optional(),
  }),
});
