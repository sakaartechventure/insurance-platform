import { z } from "zod";
import { formValues, motorRegistrationPattern } from "./dynamic-forms";

export const simulatorDatasetSubject = "simulator_003_e";
export const simulatorConsent = z.strictObject({
  synthetic: z.literal(true),
  revision: z.number().int().min(1),
  requestId: z.uuid().toLowerCase(),
});
export const simulatorLookup = z.strictObject({
  synthetic: z.literal(true),
  registration: z.string().regex(motorRegistrationPattern),
});

const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const providerFailure = z.enum([
  "timeout",
  "rate-limited",
  "unavailable",
  "rejected",
  "invalid-response",
  "not-found",
]);
export const quoteOutcome = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("quoted"),
    insurer: z.string(),
    product: z.string(),
    id: z.string(),
    expiresAt: z.iso.datetime(),
    currency: z.literal("INR"),
    netMinor: money,
    taxMinor: money,
    totalMinor: money,
    insuredAmountMinor: money,
    coverage: z.array(z.string()),
    productVersion: z.string(),
    pricingVersion: z.string(),
    termsFingerprint: z.string(),
  }),
  z.strictObject({
    status: z.literal("failed"),
    insurer: z.string(),
    error: providerFailure,
  }),
]);
export type QuoteOutcome = z.infer<typeof quoteOutcome>;
export type ProviderFailure = z.infer<typeof providerFailure>;
export const quoteOutcomes = z.array(quoteOutcome).max(8);
export type CustomerQuoteResult = {
  id: string;
  revision: number;
  line: "motor" | "health";
  status:
    "pending" | "quoted" | "partial" | "failed" | "expired" | "superseded";
  outcomes: QuoteOutcome[];
};
export type CustomerRcResult =
  | { status: "found"; answers: z.infer<typeof formValues> }
  | { status: "wrong-category" | ProviderFailure };
