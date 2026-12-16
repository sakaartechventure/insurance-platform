import { z } from "zod";
import {
  formBundle,
  formsFamily,
  formsSubject,
  formKey,
  masterDirectory,
  masterFamily,
  productRequirements,
  productRulesFamily,
  presentationAccents,
  presentationFamily,
  presentationSubject,
  privacyFamily,
  privacySubject,
  crmOperations,
  crmOperationsFamily,
  crmOperationsSubject,
  crmAutomation,
  crmAutomationFamily,
  crmAutomationSubject,
  crmPipeline,
  crmPipelineFamily,
  crmPipelineSubject,
} from "@insurance/contracts";

const accent = z.enum(presentationAccents);
const displayLabel = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N}\p{M} .,&'’()–-]+$/u, "Use plain display text");

export const platformPresentation = z.strictObject({
  accent,
  showOrganizationCode: z.boolean(),
});
export const organizationPresentation = z.strictObject({
  accent: accent.optional(),
  displayLabel: displayLabel.optional(),
});
export const configurationFamilies = {
  [crmAutomationFamily]: { schemaVersion: 1, ORGANIZATION: crmAutomation },
  [crmOperationsFamily]: { schemaVersion: 1, ORGANIZATION: crmOperations },
  [crmPipelineFamily]: {
    schemaVersion: 1,
    ORGANIZATION: crmPipeline,
  },
  [masterFamily]: {
    schemaVersion: 1,
    PLATFORM: masterDirectory,
    ORGANIZATION: masterDirectory,
  },
  [productRulesFamily]: {
    schemaVersion: 1,
    PLATFORM: productRequirements,
    ORGANIZATION: productRequirements,
  },
  [formsFamily]: {
    schemaVersion: 1,
    subject: formsSubject,
    ORGANIZATION: formBundle,
  },
  [presentationFamily]: {
    schemaVersion: 1,
    subject: presentationSubject,
    PLATFORM: platformPresentation,
    ORGANIZATION: organizationPresentation,
  },
  [privacyFamily]: {
    schemaVersion: 1,
    subject: privacySubject,
    ORGANIZATION: z.strictObject({
      notice: z.string().trim().min(10).max(1000),
      retentionPolicy: z
        .string()
        .trim()
        .regex(/^[a-z0-9][a-z0-9-]{2,79}$/),
    }),
  },
} as const;
export const configurationKey = z.union([
  z.strictObject({
    scope: z.literal("ORGANIZATION"),
    family: z.literal(crmAutomationFamily),
    subject: z.literal(crmAutomationSubject),
  }),
  z.strictObject({
    scope: z.literal("ORGANIZATION"),
    family: z.literal(crmOperationsFamily),
    subject: z.literal(crmOperationsSubject),
  }),
  z.strictObject({
    scope: z.literal("ORGANIZATION"),
    family: z.literal(crmPipelineFamily),
    subject: z.literal(crmPipelineSubject),
  }),
  z.strictObject({
    scope: z.enum(["PLATFORM", "ORGANIZATION"]),
    family: z.literal(masterFamily),
    subject: formKey,
  }),
  z.strictObject({
    scope: z.enum(["PLATFORM", "ORGANIZATION"]),
    family: z.literal(productRulesFamily),
    subject: z.uuid().toLowerCase(),
  }),
  z.strictObject({
    scope: z.literal("ORGANIZATION"),
    family: z.literal(formsFamily),
    subject: z.literal(formsSubject),
  }),
  z.strictObject({
    scope: z.enum(["PLATFORM", "ORGANIZATION"]),
    family: z.literal(presentationFamily),
    subject: z.literal(presentationSubject),
  }),
  z.strictObject({
    scope: z.literal("ORGANIZATION"),
    family: z.literal(privacyFamily),
    subject: z.literal(privacySubject),
  }),
]);
export const configurationInstant = z.iso
  .datetime({
    offset: true,
    precision: 3,
  })
  .transform((value) => new Date(value));
const reason = z.string().trim().min(3).max(500);
const revision = z.number().int().positive().max(2_147_483_647);
const digest = z.string().regex(/^[a-f0-9]{64}$/);

const window = {
  effectiveFrom: configurationInstant.nullable(),
  expiresAt: configurationInstant.nullable(),
  replacesVersionId: z
    .uuid()
    .transform((id) => id.toLowerCase())
    .nullable(),
};
function ordered(input: {
  effectiveFrom: Date | null;
  expiresAt: Date | null;
}) {
  return (
    !input.effectiveFrom ||
    !input.expiresAt ||
    input.effectiveFrom < input.expiresAt
  );
}

export const configurationDraft = z
  .strictObject({
    ...window,
    payload: z.unknown(),
    reason,
  })
  .refine(ordered, {
    path: ["expiresAt"],
    message: "Expiry must follow the effective time",
  });
export const configurationEdit = z
  .strictObject({ ...configurationDraft.shape, expectedRevision: revision })
  .refine(ordered, {
    path: ["expiresAt"],
    message: "Expiry must follow the effective time",
  });
export const configurationRollback = z
  .strictObject({ ...window, expectedRevision: revision, reason })
  .refine(ordered, {
    path: ["expiresAt"],
    message: "Expiry must follow the effective time",
  });
export const configurationDecision = z.strictObject({
  expectedRevision: revision,
  digest,
  reason,
});
export const configurationAction = z.enum([
  "submit",
  "approve",
  "reject",
  "publish",
  "retire",
  "disable",
]);
