import { z } from "zod";
import { formKey, formValues, groupValues } from "@insurance/contracts";

export const syntheticFormStart = z.strictObject({
  versionId: z.uuid(),
  formKey,
});
export const syntheticFormEdit = z.strictObject({
  versionId: z.uuid(),
  expectedRevision: z.number().int().positive().max(2_147_483_646),
  values: formValues,
  clear: z.array(formKey).max(80),
  submit: z.boolean(),
  groups: groupValues.optional(),
});
export type SyntheticFormEdit = z.infer<typeof syntheticFormEdit>;
export const syntheticFormMigration = z.strictObject({
  expectedRevision: z.number().int().positive().max(2_147_483_646),
  targetVersionId: z.uuid().toLowerCase(),
});
