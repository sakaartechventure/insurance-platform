import {
  healthFormKey,
  healthMembers,
  mandatoryField,
  motorFormCategory,
  placements,
  type DynamicForm,
  type FormBundle,
} from "@insurance/contracts";

const protectedHealthFields = new Set([
  "health_age",
  "health_child_age",
  "health_condition",
  "health_smoking",
  "health_prior_insurer",
  "health_prior_cover",
  "health_prior_intent",
  "health_claims",
]);
const healthOwner = new Set([
  "read.standard",
  "write.standard",
  "read.protected",
  "write.protected",
]);
const standard = new Set(["read.standard", "write.standard"]);

export const customerFieldAccess = (key: string) =>
  key === healthFormKey ? healthOwner : standard;

export function customerQuestionnaire(bundle: FormBundle, form: DynamicForm) {
  const health = form.key === healthFormKey;
  const groups = form.repeating ?? [];
  if (
    health
      ? groups.length !== 1 || groups[0]?.key !== healthMembers
      : groups.length
  )
    return null;
  const items = [
    ...placements(form),
    ...groups.flatMap(({ fields }) => fields),
  ];
  const motor = motorFormCategory(form.key);
  const placed = new Set(items.map(({ field }) => field));
  const fields = bundle.fields.filter((field) => {
    if (!placed.has(field.key) || field.retired || field.mask) return false;
    if (health && protectedHealthFields.has(field.key))
      return (
        field.classification === "RESTRICTED" &&
        field.read === "protected" &&
        field.write === "protected" &&
        field.export === "deny" &&
        ["boolean", "single", "integer"].includes(field.type)
      );
    return (
      field.read === "standard" &&
      field.write === "standard" &&
      (field.key === mandatoryField.key ||
        (field.classification === "PUBLIC" &&
          (["boolean", "single", "multiple"].includes(field.type) ||
            (motor &&
              ((field.key === "motor_registration" && field.type === "text") ||
                (["motor_manufacture_year", "motor_registration_year"].includes(
                  field.key,
                ) &&
                  field.type === "integer") ||
                (field.key === "motor_policy_expiry" &&
                  field.type === "date"))))))
    );
  });
  const visible = new Set(fields.map(({ key }) => key));
  const unsafe = items.some((item) => {
    const field = bundle.fields.find(({ key }) => key === item.field);
    if (!visible.has(item.field))
      return health || field?.required || Boolean(item.requiredWhen);
    return [
      item.visibleWhen?.source,
      item.requiredWhen?.source,
      field?.master?.parentField,
    ].some((key) => key && !visible.has(key));
  });
  if (unsafe || !visible.has(mandatoryField.key)) return null;
  if (
    health &&
    (![...protectedHealthFields].every((key) => visible.has(key)) ||
      !visible.has("health_entry"))
  )
    return null;
  const customerForm = {
    ...form,
    product: undefined,
    steps: health
      ? form.steps
      : form.steps
          .map((step) => ({
            ...step,
            groups: step.groups
              .map((group) => ({
                ...group,
                fields: group.fields.filter(({ field }) => visible.has(field)),
              }))
              .filter((group) => group.fields.length),
          }))
          .filter((step) => step.groups.length),
  };
  return { bundle: { fields, forms: [customerForm] }, form: customerForm };
}
