import { z } from "zod";
import {
  compatibleRule,
  conditionSchema,
  fieldSchema,
  formBundle,
  formKey,
  mandatoryField,
  masterVersionIds,
  placementSchema,
} from "./dynamic-forms";

const channels = ["b2c", "posp", "employeeAssisted"] as const;
const documentRule = z.strictObject({
  key: formKey,
  typeId: formKey,
  when: conditionSchema.optional(),
});
export const productRequirements = z
  .strictObject({
    productId: z.uuid().toLowerCase(),
    planId: z.uuid().toLowerCase().nullable(),
    channels: z.array(z.enum(channels)).min(1).max(3),
    allowOrganizationExtensions: z.boolean(),
    fields: z.array(fieldSchema).max(25),
    questions: z.array(placementSchema).max(25),
    documentTypes: masterVersionIds.optional(),
    documents: z.array(documentRule).max(25),
  })
  .superRefine((rules, context) => {
    const issue = (message: string, path: string[] = []) =>
      context.addIssue({ code: "custom", path, message });
    if (new Set(rules.channels).size !== rules.channels.length)
      issue("Duplicate channel", ["channels"]);
    const byKey = new Map(rules.fields.map((field) => [field.key, field]));
    if (
      rules.fields.length !== rules.questions.length ||
      rules.questions.some(
        ({ field }) => !byKey.has(field) || field === mandatoryField.key,
      ) ||
      rules.fields.some(
        (field) => field.retired || field.key === mandatoryField.key,
      )
    )
      issue("Every product field must have one enabled question placement", [
        "questions",
      ]);
    const schema = formBundle.safeParse({
      fields: [mandatoryField, ...rules.fields],
      forms: [
        {
          key: "requirements",
          label: "Product requirements",
          retired: false,
          steps: [
            {
              label: "Questions",
              groups: [
                {
                  label: "Questions",
                  fields: [{ field: mandatoryField.key }, ...rules.questions],
                },
              ],
            },
          ],
        },
      ],
    });
    if (!schema.success)
      for (const error of schema.error.issues)
        issue(error.message, ["questions"]);
    if (rules.documents.length && !rules.documentTypes)
      issue("Pin an approved document type directory", ["documentTypes"]);
    if (
      new Set(rules.documents.map(({ key }) => key)).size !==
      rules.documents.length
    )
      issue("Duplicate document key", ["documents"]);
    for (const { when } of rules.documents) {
      if (!when) continue;
      const field = byKey.get(when.source);
      if (!field || !compatibleRule(field, when))
        issue(
          "Document condition must use a compatible question from this version",
          ["documents"],
        );
    }
  });

export type ProductRequirements = z.infer<typeof productRequirements>;
export type ResolvedDocument = z.infer<typeof documentRule> & { label: string };
export const productRequirementsSubject = (
  productId: string,
  planId: string | null,
) => planId ?? productId;
