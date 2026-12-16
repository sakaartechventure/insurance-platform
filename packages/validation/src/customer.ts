import { z } from "zod";
import {
  formKey,
  formValues,
  groupValues,
  healthEntry,
  motorCategory,
  motorEntry,
  motorRegistrationPattern,
  normalizeMotorRegistration,
} from "@insurance/contracts";
const resourceId = z.uuid().toLowerCase();

export const customerSelection = z.strictObject({
  productId: resourceId,
  planId: resourceId,
});
export const customerDraftStart = customerSelection.extend({
  draftId: resourceId,
  noticeVersion: resourceId,
  synthetic: z.literal(true),
});
export const customerMotorSelection = z.strictObject({
  category: motorCategory,
});
export const customerMotorStart = customerMotorSelection
  .extend({
    entry: motorEntry,
    registration: z
      .string()
      .max(20)
      .transform(normalizeMotorRegistration)
      .pipe(
        z
          .string()
          .regex(
            motorRegistrationPattern,
            "Use a fictional registration such as ZZ01AB1234.",
          ),
      )
      .optional(),
    draftId: resourceId,
    noticeVersion: resourceId,
    synthetic: z.literal(true),
  })
  .refine(({ entry, registration }) => entry !== "new" || !registration, {
    path: ["registration"],
    message: "New vehicle journeys start without a registration.",
  });
export const customerHealthSelection = z.strictObject({ entry: healthEntry });
export const customerHealthStart = customerHealthSelection.extend({
  draftId: resourceId,
  noticeVersion: resourceId,
  synthetic: z.literal(true),
});
const revision = z.number().int().positive().max(2147483646);
export const customerDraftEdit = z.strictObject({
  revision,
  values: formValues,
  groups: groupValues.optional(),
  clear: z.array(formKey).max(100),
  step: z.number().int().min(0).max(20),
});
export const customerDraftCancel = z.strictObject({ revision });
export const customerPreference = z.strictObject({
  enabled: z.boolean(),
  noticeVersion: resourceId,
});
