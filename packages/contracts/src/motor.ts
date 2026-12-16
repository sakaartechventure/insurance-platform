import { z } from "zod";
import { formKey, motorRegistrationPattern } from "./dynamic-forms";
import { quotationConfiguration } from "./quotation";

export const motorCategory = z.enum(["car", "bike", "commercial"]);
export const motorEntry = z.enum(["registered", "new", "renewal", "manual"]);
export type MotorCategory = z.infer<typeof motorCategory>;
export type MotorEntry = z.infer<typeof motorEntry>;

export const motorFormKey = (category: MotorCategory) =>
  "guided_motor_" + category;
export function motorFormCategory(key: string) {
  return motorCategory.options.find(
    (category) => motorFormKey(category) === key,
  );
}

export type MotorVehicleLookupResult =
  | { state: "provider-unavailable" }
  | { state: "not-found" }
  | {
      state: "verified";
      vehicle: Omit<
        MotorQuotationRequest["vehicle"],
        "verification" | "registration"
      > & {
        registration: string;
      };
      evidenceReference: string;
    };

export interface MotorVehicleLookupProvider {
  lookup(input: {
    registration: string;
    authorizationReference: string;
    correlationId: string;
  }): Promise<MotorVehicleLookupResult>;
}

const year = z.number().int();
export const motorQuotationRequest = z
  .strictObject({
    version: z.literal(1),
    entry: motorEntry,
    vehicle: z.strictObject({
      category: motorCategory,
      registration: z.string().regex(motorRegistrationPattern).optional(),
      manufacturer: formKey,
      model: formKey,
      variant: formKey,
      fuel: formKey,
      manufactureYear: year,
      registrationYear: year.optional(),
      location: formKey,
      rto: formKey,
      verification: z.literal("customer-declared"),
    }),
    previousInsurance: z
      .discriminatedUnion("hasPolicy", [
        z.strictObject({
          hasPolicy: z.literal(false),
          verification: z.literal("customer-declared"),
        }),
        z.strictObject({
          hasPolicy: z.literal(true),
          coverage: formKey,
          insurer: formKey,
          expiry: z.iso.date(),
          breakIn: z.boolean(),
          claims: z.boolean(),
          ncb: formKey,
          verification: z.literal("customer-declared"),
        }),
      ])
      .optional(),
    ownershipTransfer: z.boolean().optional(),
    coverage: z.strictObject({
      type: z.enum(["comprehensive", "third_party", "own_damage"]),
      idv: formKey.optional(),
      addOns: z.array(formKey),
      deductible: formKey.optional(),
    }),
    configuration: quotationConfiguration,
  })
  .superRefine(
    (
      { entry, vehicle, previousInsurance, ownershipTransfer, coverage },
      context,
    ) => {
      const issue = (path: string[], message: string) =>
        context.addIssue({ code: "custom", path, message });
      if (
        (entry === "registered" || entry === "renewal") &&
        (!vehicle.registration || vehicle.registrationYear === undefined)
      )
        issue(
          ["vehicle"],
          "Registered journeys require a registration number and year.",
        );
      if (
        vehicle.registrationYear !== undefined &&
        vehicle.registrationYear < vehicle.manufactureYear
      )
        issue(
          ["vehicle", "registrationYear"],
          "Registration cannot precede manufacture.",
        );
      if (entry === "new") {
        if (vehicle.registration || vehicle.registrationYear !== undefined)
          issue(["vehicle"], "A new vehicle has no registration details yet.");
        if (previousInsurance || ownershipTransfer !== undefined)
          issue(
            ["previousInsurance"],
            "A new vehicle journey has no previous policy or ownership transfer.",
          );
      } else if (!previousInsurance || ownershipTransfer === undefined) {
        issue(
          ["previousInsurance"],
          "Declare previous insurance and ownership history.",
        );
      }
      if (coverage.type === "third_party") {
        if (coverage.idv || coverage.addOns.length || coverage.deductible)
          issue(
            ["coverage"],
            "Own-damage preferences require own-damage cover.",
          );
      } else if (!coverage.idv || !coverage.deductible) {
        issue(
          ["coverage"],
          "Choose an IDV and deductible preference for own-damage cover.",
        );
      }
    },
  );
export type MotorQuotationRequest = z.infer<typeof motorQuotationRequest>;
export type MotorReadiness =
  | { state: "incomplete" | "invalid" }
  | { state: "ready-for-quotation"; request: MotorQuotationRequest };
export type MotorStatus = {
  readiness: MotorReadiness;
  registrationLookup: {
    state: "provider-unavailable" | "simulator-configured";
  };
  quotationProvider: { state: "provider-unavailable" | "simulator-configured" };
};
