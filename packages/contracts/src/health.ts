import { z } from "zod";
import { formKey } from "./dynamic-forms";
import { quotationConfiguration } from "./quotation";

export const healthFormKey = "guided_health";
export const healthMembers = "health_members";
export const healthEntry = z.enum([
  "individual",
  "family",
  "parents",
  "renewal",
  "portability",
  "top_up",
  "super_top_up",
]);
export type HealthEntry = z.infer<typeof healthEntry>;
export const healthRelationship = z.enum([
  "self",
  "spouse",
  "child",
  "parent",
  "other",
]);
export const healthMemberSections = {
  relationship: ["health_relationship"],
  information: ["health_age", "health_child_age"],
  medical: ["health_scenario", "health_condition", "health_smoking"],
};
export const healthCoverage = z.enum(["individual", "family"]);
export const healthPolicyIntent = z.enum([
  "renewal",
  "portability",
  "exploring",
]);
export const healthQuotationRequest = z
  .strictObject({
    version: z.literal(1),
    entry: healthEntry,
    members: z
      .array(
        z.strictObject({
          memberId: z.uuid(),
          relationship: healthRelationship,
          age: z.number().int().min(0).max(120),
          medical: z.strictObject({
            preExisting: z.boolean(),
            condition: formKey.optional(),
            smoker: z.boolean().optional(),
          }),
        }),
      )
      .min(1)
      .max(8),
    location: z.strictObject({ state: formKey, city: formKey, pin: formKey }),
    coverage: z.strictObject({
      type: healthCoverage,
      sumInsured: formKey,
      tenure: formKey,
      deductible: formKey.optional(),
      benefits: z.array(formKey),
    }),
    existingInsurance: z.discriminatedUnion("hasPolicy", [
      z.strictObject({ hasPolicy: z.literal(false) }),
      z.strictObject({
        hasPolicy: z.literal(true),
        insurer: formKey,
        coverage: formKey,
        intent: healthPolicyIntent,
        claims: z.boolean(),
      }),
    ]),
    configuration: quotationConfiguration,
  })
  .superRefine(({ members, entry, coverage, existingInsurance }, context) => {
    const issue = (path: string[], message: string) =>
      context.addIssue({ code: "custom", path, message });
    if (
      new Set(members.map(({ memberId }) => memberId)).size !== members.length
    )
      issue(["members"], "Member references must be unique.");
    if (
      ["self", "spouse"].some(
        (relationship) =>
          members.filter((member) => member.relationship === relationship)
            .length > 1,
      )
    )
      issue(["members"], "Include self and spouse at most once.");
    if (
      members.some(
        ({ medical }) => medical.preExisting !== Boolean(medical.condition),
      )
    )
      issue(["members"], "Complete the applicable medical declaration.");
    if (
      members.some(
        ({ relationship, medical }) =>
          (relationship === "child") !== (medical.smoker === undefined),
      )
    )
      issue(["members"], "Tobacco use applies to adult member declarations.");
    if (
      coverage.type === "individual" ? members.length !== 1 : members.length < 2
    )
      issue(
        ["members"],
        "Choose a member count that matches the coverage preference.",
      );
    if (
      (entry === "individual" || entry === "family") &&
      entry !== coverage.type
    )
      issue(
        ["coverage"],
        "The coverage preference must match the chosen journey.",
      );
    if (
      (entry === "top_up" || entry === "super_top_up") !==
      Boolean(coverage.deductible)
    )
      issue(
        ["coverage", "deductible"],
        "A deductible applies to top-up preferences.",
      );
    if (
      (entry === "renewal" || entry === "portability") &&
      (!existingInsurance.hasPolicy || existingInsurance.intent !== entry)
    )
      issue(
        ["existingInsurance"],
        "This preference requires an existing policy.",
      );
  });

export type HealthQuotationRequest = z.infer<typeof healthQuotationRequest>;
export type HealthStatus = {
  readiness:
    | { state: "incomplete" | "invalid" }
    | { state: "ready-for-quotation"; request: HealthQuotationRequest };
  quotationProvider: { state: "provider-unavailable" | "simulator-configured" };
};
