import { z } from "zod";
import { workPriorities } from "./crm-operations";
import { formKey } from "./dynamic-forms";

export const crmAutomationFamily = "crm-automation";
export const crmAutomationSubject = "workspace";
export const automationEvents = [
  "ENQUIRY_CREATED",
  "LEAD_CONVERTED",
  "LEAD_STAGE_CHANGED",
  "ASSIGNMENT_CHANGED",
  "TASK_CREATED",
  "TASK_OVERDUE",
  "APPROVAL_REQUESTED",
  "APPROVAL_COMPLETED",
  "CORRECTION_REQUIRED",
  "EXCEPTION_CREATED",
  "EXCEPTION_RESOLVED",
  "OWNER_UNAVAILABLE",
] as const;
export const slaKinds = [
  "FIRST_RESPONSE",
  "FOLLOW_UP",
  "TASK",
  "APPROVAL",
] as const;
const uuid = z.uuid().toLowerCase();
const label = z.string().trim().min(1).max(100);
const minutes = z.number().int().min(1).max(10080);
const timeZone = z
  .string()
  .max(80)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Use a supported time zone");
const predicate = z.strictObject({
  unitId: uuid.nullable().optional(),
  categoryId: uuid.optional(),
  productId: uuid.optional(),
  source: z
    .enum(["WEBSITE", "POSP", "EMPLOYEE", "REFERRAL", "OFFLINE"])
    .optional(),
  channel: z.string().max(32).optional(),
  priority: z.enum(workPriorities).optional(),
  stage: formKey.optional(),
});
const action = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ROUTE") }),
  z.strictObject({
    kind: z.literal("TASK"),
    queue: formKey,
    category: formKey,
    title: label,
    dueMinutes: minutes,
  }),
  z.strictObject({ kind: z.literal("NOTIFY"), template: formKey }),
  z.strictObject({
    kind: z.literal("ESCALATE"),
    template: formKey,
    roleId: uuid,
    task: z
      .strictObject({
        queue: formKey,
        category: formKey,
        title: label,
        dueMinutes: minutes,
      })
      .optional(),
  }),
  z.strictObject({
    kind: z.literal("REQUEST_LEAD_ASSIGNMENT"),
    employeeId: uuid,
  }),
  z.strictObject({
    kind: z.literal("ADVANCE_LEAD"),
    from: formKey,
    to: formKey,
  }),
]);

export const crmAutomation = z
  .strictObject({
    enabled: z.boolean(),
    failureQueue: formKey,
    routing: z
      .array(
        z.strictObject({
          key: formKey,
          order: z.number().int().min(1).max(10000),
          match: predicate,
          strategy: z.enum([
            "ROUND_ROBIN",
            "LEAST_WORKLOAD",
            "EXPLICIT",
            "CUSTOMER_OWNER",
            "QUEUE",
          ]),
          eligibility: z
            .array(
              z.strictObject({
                employeeId: uuid,
                skills: z.array(formKey).max(24),
                availableFrom: z.iso.datetime().optional(),
                availableUntil: z.iso.datetime().optional(),
              }),
            )
            .max(250),
          departmentId: uuid.optional(),
          roleId: uuid.optional(),
          skills: z.array(formKey).max(12),
          maxWorkload: z.number().int().min(1).max(1000).optional(),
          employeeId: uuid.optional(),
          fallbackQueue: formKey,
        }),
      )
      .max(40),
    calendars: z
      .array(
        z.strictObject({
          key: formKey,
          timeZone,
          days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
          startMinute: z.number().int().min(0).max(1439),
          endMinute: z.number().int().min(1).max(1440),
          holidays: z.array(z.iso.date()).max(400),
        }),
      )
      .max(20),
    policies: z
      .array(
        z.strictObject({
          kind: z.enum(slaKinds),
          priority: z.enum(workPriorities),
          calendar: formKey,
          targetMinutes: minutes,
          pauseReasons: z.array(formKey).max(12),
          reminders: z
            .array(
              z.strictObject({
                beforeMinutes: minutes,
                template: formKey,
              }),
            )
            .max(5),
          escalation: z
            .array(
              z.strictObject({
                afterMinutes: z.number().int().min(0).max(10080),
                roleId: uuid,
                template: formKey,
              }),
            )
            .max(5),
        }),
      )
      .max(16),
    rules: z
      .array(
        z.strictObject({
          key: formKey,
          event: z.enum(automationEvents),
          match: predicate,
          actions: z.array(action).min(1).max(4),
        }),
      )
      .max(40),
    templates: z
      .array(
        z.strictObject({
          key: formKey,
          title: label,
          message: z.string().trim().min(1).max(500),
        }),
      )
      .max(40),
  })
  .superRefine((value, ctx) => {
    const unique = (keys: (string | number)[]) =>
      new Set(keys).size === keys.length;
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const { routing, calendars, policies, rules, templates } = value;
    if (
      ![routing, calendars, rules, templates].every((items) =>
        unique(items.map(({ key }) => key)),
      ) ||
      !unique(routing.map(({ order }) => order)) ||
      !unique(policies.map(({ kind, priority }) => kind + ":" + priority))
    )
      fail(
        "Configuration keys, routing positions, and SLA kind and priority pairs must be unique",
      );
    if (
      routing.some(
        (rule) =>
          !unique(rule.eligibility.map(({ employeeId }) => employeeId)) ||
          (rule.strategy === "EXPLICIT") !== Boolean(rule.employeeId) ||
          rule.eligibility.some(
            ({ availableFrom, availableUntil }) =>
              availableFrom &&
              availableUntil &&
              availableFrom >= availableUntil,
          ),
      )
    )
      fail(
        "Check routing eligibility, explicit assignees and availability windows",
      );
    if (
      calendars.some(
        ({ startMinute, endMinute, days }) =>
          startMinute >= endMinute || !unique(days),
      )
    )
      fail(
        "Calendars require distinct working days and a nonempty daytime interval",
      );
    const hasTemplate = (key: string) =>
      templates.some((template) => template.key === key);
    if (
      policies.some(
        (policy) =>
          !calendars.some(({ key }) => key === policy.calendar) ||
          !unique(policy.reminders.map(({ beforeMinutes }) => beforeMinutes)) ||
          !unique(policy.escalation.map(({ afterMinutes }) => afterMinutes)) ||
          policy.reminders.some(
            ({ beforeMinutes }) => beforeMinutes >= policy.targetMinutes,
          ) ||
          [...policy.reminders, ...policy.escalation].some(
            ({ template }) => !hasTemplate(template),
          ),
      )
    )
      fail(
        "Check SLA calendars, reminder and escalation offsets, and templates",
      );
    if (
      rules.some(
        ({ event, actions }) =>
          actions.some(
            (item) =>
              ("template" in item && !hasTemplate(item.template)) ||
              ((item.kind === "ADVANCE_LEAD" ||
                item.kind === "REQUEST_LEAD_ASSIGNMENT") &&
                event !== "LEAD_CONVERTED" &&
                event !== "LEAD_STAGE_CHANGED") ||
              (item.kind === "ADVANCE_LEAD" && item.from === item.to) ||
              (item.kind === "ROUTE" &&
                event !== "ENQUIRY_CREATED" &&
                event !== "OWNER_UNAVAILABLE"),
          ) || !unique(actions.map((item) => JSON.stringify(item))),
      )
    )
      fail(
        "Check action templates, duplicate actions and allowed routing triggers",
      );
  });

export type CrmAutomation = z.infer<typeof crmAutomation>;
export type AutomationEventType = (typeof automationEvents)[number];
export type SlaKind = (typeof slaKinds)[number];
export const automationRecovery = z.strictObject({
  reason: z.string().trim().min(8).max(200),
});
export const slaCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("pause"), reason: formKey }),
  z.strictObject({ action: z.literal("resume") }),
  z.strictObject({ action: z.literal("responded") }),
]);

export type NotificationChannel = "IN_APP" | "EMAIL" | "SMS" | "WHATSAPP";
export interface ExternalNotificationProvider {
  deliver(request: {
    channel: Exclude<NotificationChannel, "IN_APP">;
    authorizationReference: string;
    idempotencyKey: string;
  }): Promise<{ reference: string }>;
}
