import {
  motorFormCategory,
  motorQuotationRequest,
  type CustomerJourney,
  type FormValue,
  type MotorStatus,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";

type Answers = Record<string, FormValue>;
const unavailable = { state: "provider-unavailable" } as const;

export function motorAnswerIssues(answers: Answers, at: Date) {
  const issues: { field: string; message: string }[] = [];
  const manufacture = answers.motor_manufacture_year;
  const registered = answers.motor_registration_year;
  const year = at.getUTCFullYear();
  if (typeof manufacture === "number" && manufacture > year)
    issues.push({
      field: "motor_manufacture_year",
      message: "Enter this year or an earlier year.",
    });
  if (typeof registered === "number") {
    if (registered > year)
      issues.push({
        field: "motor_registration_year",
        message: "Enter this year or an earlier year.",
      });
    else if (typeof manufacture === "number" && registered < manufacture)
      issues.push({
        field: "motor_registration_year",
        message: "Use the manufacturing year or a later year.",
      });
  }
  return issues;
}

export function motorStatus(
  row: Prisma.CustomerDraftGetPayload<object>,
  question: CustomerJourney["questionnaire"],
  requirements: string[],
  answers: Answers,
  hasMissing: boolean,
  invalid: boolean,
  now: Date,
): MotorStatus | undefined {
  const category = motorFormCategory(row.formKey);
  if (!category) return undefined;
  const status = {
    registrationLookup: unavailable,
    quotationProvider: unavailable,
  };
  if (invalid || answers.motor_category !== category)
    return { ...status, readiness: { state: "invalid" } };
  if (hasMissing) return { ...status, readiness: { state: "incomplete" } };
  const verification = "customer-declared";
  const expiry = answers.motor_policy_expiry;
  const request = motorQuotationRequest.safeParse({
    version: 1,
    entry: answers.motor_entry,
    vehicle: {
      category,
      registration: answers.motor_registration,
      manufacturer: answers.motor_make,
      model: answers.motor_model,
      variant: answers.motor_variant,
      fuel: answers.motor_fuel,
      manufactureYear: answers.motor_manufacture_year,
      registrationYear: answers.motor_registration_year,
      location: answers.motor_location,
      rto: answers.motor_rto,
      verification,
    },
    previousInsurance:
      answers.motor_entry === "new"
        ? undefined
        : answers.motor_has_policy === false
          ? { hasPolicy: false, verification }
          : {
              hasPolicy: answers.motor_has_policy,
              coverage: answers.motor_previous_cover,
              insurer: answers.motor_previous_insurer,
              expiry,
              breakIn:
                typeof expiry === "string" &&
                expiry < now.toISOString().slice(0, 10),
              claims: answers.motor_claims,
              ncb: answers.motor_ncb,
              verification,
            },
    ownershipTransfer: answers.motor_transfer,
    coverage: {
      type: answers.motor_cover,
      idv: answers.motor_idv,
      addOns: answers.motor_addons ?? [],
      deductible: answers.motor_deductible,
    },
    configuration: {
      categoryId: row.categoryId,
      productId: row.productId,
      productVersion: row.productVersion,
      planId: row.planId,
      formKey: row.formKey,
      formVersion: row.formVersionId,
      requirements,
      masterVersions: [
        ...new Set(
          question.bundle.fields.flatMap(
            ({ master }) => master?.versionIds ?? [],
          ),
        ),
      ].sort(),
      noticeVersion: row.noticeVersionId,
      pinnedAt: row.pinnedAt.toISOString(),
    },
  });
  return request.success
    ? {
        ...status,
        readiness: { state: "ready-for-quotation", request: request.data },
      }
    : { ...status, readiness: { state: "invalid" } };
}
