import {
  healthFormKey,
  healthMembers,
  healthQuotationRequest,
  type CustomerJourney,
  type FormValue,
  type GroupValues,
  type HealthStatus,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type { AnswerIssue } from "./household-answers";

type Answers = Record<string, FormValue>;

export function healthAnswerIssues(
  answers: Answers,
  groups: GroupValues,
  advancingTo: number,
) {
  const issues: AnswerIssue[] = [];
  const members = groups[healthMembers] ?? [];
  for (const relationship of ["self", "spouse"]) {
    const matching = members.filter(
      ({ values }) => values.health_relationship === relationship,
    );
    if (matching.length > 1)
      issues.push({
        field: healthMembers,
        message: "You can add self and spouse once each.",
      });
  }
  if (
    advancingTo > 0 &&
    ((answers.health_coverage === "individual" && members.length > 1) ||
      (answers.health_coverage === "family" && members.length < 2))
  )
    issues.push({
      field: healthMembers,
      message:
        "Individual cover needs one member. Family cover needs at least two. Adjust the members or coverage preference.",
    });
  if (
    advancingTo > 3 &&
    (answers.health_entry === "renewal" ||
      answers.health_entry === "portability") &&
    (!answers.health_history ||
      answers.health_prior_intent !== answers.health_entry)
  )
    issues.push({
      field: "health_prior_intent",
      message:
        "Use an existing policy with the selected renewal or portability preference.",
    });
  return issues;
}

export function healthStatus(
  row: Prisma.CustomerDraftGetPayload<object>,
  question: CustomerJourney["questionnaire"],
  requirements: string[],
  answers: Answers,
  groups: GroupValues,
  incomplete: boolean,
  invalid: boolean,
): HealthStatus | undefined {
  if (row.formKey !== healthFormKey) return undefined;
  const status = {
    quotationProvider: { state: "provider-unavailable" } as const,
  };
  if (invalid) return { ...status, readiness: { state: "invalid" } };
  if (incomplete) return { ...status, readiness: { state: "incomplete" } };
  const members = (groups[healthMembers] ?? []).map(({ rowId, values }) => ({
    memberId: rowId,
    relationship: values.health_relationship,
    age: values.health_age ?? values.health_child_age,
    medical: {
      preExisting: values.health_scenario === "with_details",
      condition: values.health_condition,
      smoker:
        values.health_relationship === "child"
          ? undefined
          : values.health_smoking,
    },
  }));
  const request = healthQuotationRequest.safeParse({
    version: 1,
    entry: answers.health_entry,
    members,
    location: {
      state: answers.health_state,
      city: answers.health_city,
      pin: answers.health_pin,
    },
    coverage: {
      type: answers.health_coverage,
      sumInsured: answers.health_sum,
      tenure: answers.health_tenure,
      deductible: answers.health_deductible,
      benefits: answers.health_benefits ?? [],
    },
    existingInsurance:
      answers.health_history === false
        ? { hasPolicy: false }
        : {
            hasPolicy: answers.health_history,
            insurer: answers.health_prior_insurer,
            coverage: answers.health_prior_cover,
            intent: answers.health_prior_intent,
            claims: answers.health_claims,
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
