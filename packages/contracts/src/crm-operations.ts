import { z } from "zod";
import { formKey } from "./dynamic-forms";

export const crmOperationsFamily = "crm-operations";
export const crmOperationsSubject = "workspace";
export const approvalOperations = [
  "assign-lead",
  "review-duplicate",
  "correct-duplicate",
] as const;
export const workPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const taskStates = [
  "PENDING",
  "IN_PROGRESS",
  "BLOCKED",
  "COMPLETED",
  "CANCELLED",
] as const;
export const approvalStates = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CORRECTION_REQUIRED",
  "CANCELLED",
  "EXPIRED",
] as const;
export const exceptionStates = ["OPEN", "MANUAL_REVIEW", "RESOLVED"] as const;
const uuid = z.uuid().toLowerCase();
const title = z.string().trim().min(1).max(80);

export const crmOperations = z
  .strictObject({
    approvals: z
      .array(
        z.strictObject({
          operation: z.enum(approvalOperations),
          unitId: uuid.nullable(),
          condition: z.enum(["ALWAYS", "CROSS_UNIT", "HIGH_PRIORITY"]),
          expiresHours: z.number().int().min(1).max(720),
          evidenceRequired: z.boolean(),
          steps: z
            .array(z.strictObject({ label: title, roleId: uuid }))
            .min(1)
            .max(5),
        }),
      )
      .max(40),
    queues: z
      .array(
        z.strictObject({
          key: formKey,
          label: title,
          unitId: uuid.nullable(),
          categories: z.array(formKey).min(1).max(16),
        }),
      )
      .max(30),
    enquiryCorrection: z
      .strictObject({
        queueKey: formKey,
        category: formKey,
        priority: z.enum(workPriorities),
        dueHours: z.number().int().min(1).max(720),
      })
      .nullable(),
    exceptions: z
      .array(
        z.strictObject({
          key: formKey,
          label: title,
          queueKey: formKey,
          operation: z.enum(["ENQUIRY_CORRECTION", "MANUAL_ONLY"]),
          maxAttempts: z.number().int().min(0).max(3),
        }),
      )
      .max(20),
  })
  .superRefine(({ approvals, queues, enquiryCorrection, exceptions }, ctx) => {
    const unique = (values: string[]) => new Set(values).size === values.length;
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (
      !unique(
        approvals.map(({ operation, unitId }) => operation + ":" + unitId),
      )
    )
      fail("Use one approval definition per operation and scope");
    if (
      approvals.some(
        ({ operation, condition }) =>
          operation !== "assign-lead" && condition !== "ALWAYS",
      )
    )
      fail("Duplicate reviews support the always condition");
    if (
      !unique(queues.map(({ key }) => key)) ||
      queues.some(({ categories }) => !unique(categories))
    )
      fail("Queue keys and category keys within each queue must be unique");
    if (
      enquiryCorrection &&
      !queues.some(
        ({ key, unitId, categories }) =>
          key === enquiryCorrection.queueKey &&
          unitId === null &&
          categories.includes(enquiryCorrection.category),
      )
    )
      fail(
        "Enquiry correction needs an organization queue with its task category",
      );
    if (
      !unique(exceptions.map(({ key }) => key)) ||
      exceptions.some(
        ({ queueKey, operation, maxAttempts }) =>
          !queues.some(({ key }) => key === queueKey) ||
          (operation === "MANUAL_ONLY"
            ? maxAttempts !== 0
            : !enquiryCorrection || maxAttempts === 0),
      )
    )
      fail(
        "Exception categories need a configured queue and retry limits appropriate to the operation",
      );
  });

export type CrmOperations = z.infer<typeof crmOperations>;
export type ApprovalOperation = (typeof approvalOperations)[number];
export type ApprovalDefinition = CrmOperations["approvals"][number];
