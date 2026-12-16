import { z } from "zod";
import {
  approvalStates,
  exceptionStates,
  formKey,
  taskStates,
  workPriorities,
} from "@insurance/contracts";
import { approvalCommand, crmId } from "./crm";

const revision = z.number().int().min(1).max(2147483646);
const reason = z.string().trim().min(3).max(500);
const evidence = z
  .string()
  .trim()
  .regex(/^SYNTHETIC-[0-9]{1,8}$/)
  .optional();
const instant = z.iso.datetime().transform((value) => new Date(value));
const note = z.string().trim().min(1).max(500);
const target = z.strictObject({
  kind: z.enum(["customers", "enquiries", "leads"]),
  id: crmId,
});
export const approvalSubmission = z.strictObject({
  target,
  targetRevision: revision,
  command: approvalCommand,
  reason,
  evidence,
});
export const approvalUpdate = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["approve", "reject", "return", "cancel"]),
    revision,
    reason,
    evidence,
  }),
  z.strictObject({
    action: z.literal("resubmit"),
    revision,
    submission: approvalSubmission,
  }),
]);
const paging = {
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
};
export const approvalList = z.strictObject({
  ...paging,
  status: z.enum(approvalStates).optional(),
  mine: z.literal("1").optional(),
});
export const taskList = z.strictObject({
  ...paging,
  queue: formKey.optional(),
  category: formKey.optional(),
  unit: crmId.optional(),
  state: z.enum(taskStates).optional(),
  priority: z.enum(workPriorities).optional(),
  mine: z.literal("1").optional(),
  overdue: z.literal("1").optional(),
  sort: z.enum(["due", "recent", "priority"]).default("due"),
  target: crmId.optional(),
});
export const taskCreate = z.strictObject({
  target,
  queueKey: formKey,
  category: formKey,
  priority: z.enum(workPriorities),
  ownerId: crmId.nullable(),
  dueAt: instant,
  nextAction: note,
});
export const taskUpdate = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["claim", "release"]), revision }),
  z.strictObject({
    action: z.literal("reassign"),
    ownerId: crmId,
    reason,
    revision,
  }),
  z.strictObject({
    action: z.literal("transfer"),
    queueKey: formKey,
    ownerId: crmId.nullable(),
    reason,
    revision,
  }),
  z.strictObject({
    action: z.literal("state"),
    state: z.enum(taskStates).exclude(["PENDING"]),
    reason,
    revision,
  }),
  z.strictObject({ action: z.literal("note"), note, revision }),
  z.strictObject({
    action: z.literal("schedule"),
    dueAt: instant,
    nextAction: note,
    revision,
  }),
]);
export const taskBulk = z.strictObject({
  records: z
    .array(z.strictObject({ id: crmId, revision }))
    .min(1)
    .max(30),
  action: z.enum(["claim", "release", "complete", "cancel"]),
  reason,
});
export const exceptionList = z.strictObject({
  ...paging,
  state: z.enum(exceptionStates).optional(),
  queue: formKey.optional(),
});
export const exceptionCreate = z.strictObject({
  target,
  category: formKey,
  reason,
  classification: z.enum([
    "INTERNAL_TRANSIENT",
    "VALIDATION",
    "AMBIGUOUS_EXTERNAL",
  ]),
});
export const exceptionUpdate = z.strictObject({
  action: z.enum(["claim", "retry", "review", "resolve", "reopen"]),
  revision,
  reason,
  evidence,
});
export type ApprovalSubmission = z.infer<typeof approvalSubmission>;
export type ApprovalUpdate = z.infer<typeof approvalUpdate>;
export type ApprovalList = z.infer<typeof approvalList>;
export type TaskList = z.infer<typeof taskList>;
export type TaskCreate = z.infer<typeof taskCreate>;
export type TaskUpdate = z.infer<typeof taskUpdate>;
export type TaskBulk = z.infer<typeof taskBulk>;
export type ExceptionList = z.infer<typeof exceptionList>;
export type ExceptionCreate = z.infer<typeof exceptionCreate>;
export type ExceptionUpdate = z.infer<typeof exceptionUpdate>;
