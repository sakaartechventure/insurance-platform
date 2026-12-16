import { z } from "zod";
import { formKey, formValues, groupValues } from "@insurance/contracts";

export const crmId = z.uuid().toLowerCase();
const revision = z.number().int().positive().max(2147483646);
export const crmKinds = z.enum(["customers", "enquiries", "leads"]);
export const crmList = z.strictObject({
  q: z.string().trim().max(100).default(""),
  selectable: z.literal("1").optional(),
  status: z.string().max(40).optional(),
  source: z
    .enum(["WEBSITE", "POSP", "EMPLOYEE", "REFERRAL", "OFFLINE"])
    .optional(),
  unit: crmId.optional(),
  owner: crmId.optional(),
  sort: z.enum(["recent", "oldest"]).default("recent"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
export const crmFormEdit = z.strictObject({
  values: formValues.default({}),
  clear: z.array(formKey).max(120).default([]),
  groups: groupValues.optional(),
});
const form = z.strictObject({ key: formKey, versionId: crmId });
const syntheticName = z
  .string()
  .trim()
  .regex(
    /^Synthetic [a-z0-9][a-z0-9 &.-]{0,88}$/i,
    "Begin sample names with Synthetic",
  );
const sample = z
  .string()
  .trim()
  .regex(
    /^SYNTHETIC-[0-9]{1,8}$/,
    "Use a synthetic token such as SYNTHETIC-101",
  );
const contact = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("EMAIL"),
    value: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^synthetic[+._-]?[0-9]{1,8}@example\.invalid$/),
  }),
  z.strictObject({
    kind: z.literal("PHONE"),
    value: z
      .string()
      .trim()
      .regex(/^\+?1[ .-]?202[ .-]?555[ .-]?01[0-9]{2}$/),
  }),
  z.strictObject({
    kind: z.literal("IDENTITY"),
    value: z.string().trim().toUpperCase().pipe(sample),
  }),
]);
const partyFields = {
  name: syntheticName,
  status: z.enum(["PROSPECT", "ACTIVE", "INACTIVE"]),
  contacts: z.array(contact).max(12).optional(),
  addresses: z.array(sample).max(8).optional(),
  responses: crmFormEdit.optional(),
};
export const crmCustomerStart = z.strictObject({
  ...partyFields,
  type: z.enum(["INDIVIDUAL", "CORPORATE"]),
  unitId: crmId.nullable(),
  form: form.optional(),
});
export const crmCustomerEdit = z.strictObject({ ...partyFields, revision });
const workFields = {
  customerId: crmId.nullable(),
  categoryId: crmId.nullable(),
  requirement: z
    .enum(["New cover", "Renewal enquiry", "Coverage review"])
    .nullable(),
  source: crmList.shape.source.unwrap(),
  channel: z.enum(["WEB", "PHONE", "IN_PERSON", "PARTNER", "REFERRAL"]),
  campaignRef: sample.nullable(),
  referralRef: sample.nullable(),
  priority: z.enum(["LOW", "NORMAL", "HIGH"]),
  state: z.enum(["DRAFT", "OPEN", "CLOSED"]),
  responses: crmFormEdit.optional(),
};
export const crmEnquiryStart = z.strictObject({
  ...workFields,
  unitId: crmId.nullable(),
  form: form.optional(),
});
export const crmEnquiryEdit = z.strictObject({
  ...workFields,
  customerId: workFields.customerId.optional(),
  revision,
  form: form.optional(),
});
const instant = z.iso.datetime().transform((value) => new Date(value));
const assignment = { unitId: crmId.nullable(), ownerId: crmId };
const reviewReason = z.enum([
  "SHARED_CONTACT",
  "SAME_IDENTITY",
  "VERIFIED_DISTINCT",
  "REVIEW_CORRECTION",
]);
export const crmBulk = z.strictObject({
  ...assignment,
  records: z
    .array(z.strictObject({ id: crmId, revision }))
    .min(1)
    .max(30),
});
const assignRecord = z.strictObject({
  action: z.literal("assign"),
  revision,
  ...assignment,
});
const reviewDuplicate = z.strictObject({
  action: z.literal("review-duplicate"),
  relatedPartyId: crmId,
  decision: z.enum(["LINKED", "DISTINCT"]),
  reason: reviewReason,
});
const correctDuplicate = z.strictObject({
  action: z.literal("correct-duplicate"),
  id: crmId,
  reason: reviewReason,
});
export const approvalCommand = z.discriminatedUnion("action", [
  assignRecord,
  reviewDuplicate,
  correctDuplicate,
]);
export const crmAction = z.discriminatedUnion("action", [
  assignRecord,
  z.strictObject({ action: z.literal("convert"), revision }),
  z.strictObject({
    action: z.literal("stage"),
    revision,
    stage: formKey,
    lostReason: formKey.optional(),
  }),
  z.strictObject({ action: z.literal("note"), content: sample }),
  z.strictObject({
    action: z.literal("contact-attempt"),
    result: z.enum(["REACHED", "NO_ANSWER", "CALLBACK_REQUESTED"]),
  }),
  z.strictObject({
    action: z.literal("task"),
    label: z.enum([
      "Review enquiry",
      "Review missing details",
      "Follow up",
      "Check customer preference",
    ]),
    dueAt: instant,
  }),
  z.strictObject({ action: z.literal("complete-task"), id: crmId }),
  z.strictObject({
    action: z.literal("relationship"),
    relatedPartyId: crmId,
    kind: z.enum(["HOUSEHOLD", "REPRESENTATIVE"]),
    granteeId: crmId.optional(),
    scope: z.literal("PROFILE_READ").optional(),
    validFrom: instant,
    validUntil: instant.optional(),
  }),
  z.strictObject({ action: z.literal("revoke-relationship"), id: crmId }),
  reviewDuplicate,
  correctDuplicate,
  z.strictObject({
    action: z.literal("verify-contact"),
    id: crmId,
    verified: z.boolean(),
    revision,
  }),
  z.strictObject({
    action: z.literal("consent"),
    decision: z.enum(["GRANTED", "WITHDRAWN"]),
    noticeVersionId: crmId.optional(),
  }),
]);
export type CrmList = z.infer<typeof crmList>;
export type CrmAction = z.infer<typeof crmAction>;
export type CrmFormEdit = z.infer<typeof crmFormEdit>;
export type CrmCustomerStart = z.infer<typeof crmCustomerStart>;
export type CrmCustomerEdit = z.infer<typeof crmCustomerEdit>;
export type CrmEnquiryStart = z.infer<typeof crmEnquiryStart>;
export type CrmEnquiryEdit = z.infer<typeof crmEnquiryEdit>;
export type CrmBulk = z.infer<typeof crmBulk>;
