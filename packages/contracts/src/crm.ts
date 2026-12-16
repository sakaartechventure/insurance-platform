import { z } from "zod";
import { formKey } from "./dynamic-forms";
import type { FieldRule } from "./privacy";

export const crmPermissions = {
  records: "crm.records",
  assigned: "crm.assigned",
  representative: "crm.representative",
  write: "crm.write",
  assign: "crm.assign",
  review: "crm.duplicates.review",
  contactRead: "crm.contact.read",
  contactWrite: "crm.contact.write",
  consent: "crm.consent",
} as const;

export const crmContactPolicy: FieldRule = {
  classification: "RESTRICTED",
  sensitivity: "SENSITIVE",
  purpose: "SERVICE_ADMINISTRATION",
  read: crmPermissions.contactRead,
  write: crmPermissions.contactWrite,
  mask: "visible-record",
};

export const crmPipelineFamily = "crm-pipeline";
export const crmPipelineSubject = "employee-sales";

export const crmPipeline = z
  .strictObject({
    initial: formKey,
    stages: z
      .array(
        z.strictObject({
          key: formKey,
          label: z.string().trim().min(1).max(70),
          next: z.array(formKey).max(20),
          lost: z.boolean(),
        }),
      )
      .min(2)
      .max(20),
    lostReasons: z
      .array(
        z.strictObject({
          key: formKey,
          label: z.string().trim().min(1).max(70),
        }),
      )
      .min(1)
      .max(20),
  })
  .superRefine(({ initial, stages, lostReasons }, ctx) => {
    const keys = new Set(stages.map(({ key }) => key));
    if (
      keys.size !== stages.length ||
      !stages.some((s) => s.key === initial && !s.lost) ||
      new Set(lostReasons.map(({ key }) => key)).size !== lostReasons.length ||
      stages.some(
        (s) =>
          s.next.some((key) => key === s.key || !keys.has(key)) ||
          new Set(s.next).size !== s.next.length,
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Pipeline contains invalid stage or reason references",
      });
  });
