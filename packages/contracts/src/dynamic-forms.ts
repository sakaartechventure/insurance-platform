import { z } from "zod";
import type { FieldRule } from "./privacy";

export const formsFamily = "dynamic-forms";
export const formsSubject = "workspace";
export const formKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/)
  .refine((key) => !Object.hasOwn(Object.prototype, key), "Reserved key");
export const fieldTypes = [
  "text",
  "multiline",
  "integer",
  "decimal",
  "currency",
  "date",
  "boolean",
  "single",
  "multiple",
] as const;
export const ruleOperators = [
  "equals",
  "differs",
  "contains",
  "greater",
  "less",
] as const;
const label = z.string().trim().min(1).max(100);
const value = z.union([
  z.string().max(1000),
  z.number().finite(),
  z.boolean(),
  z.array(formKey).max(30),
]);
export type FormValue = z.infer<typeof value>;
export const formValues = z
  .record(formKey, value)
  .refine((values) => Object.keys(values).length <= 80, "Too many answers");
export const groupValues = z
  .record(
    formKey,
    z
      .array(
        z.strictObject({
          rowId: z.uuid().toLowerCase(),
          values: formValues,
        }),
      )
      .max(8),
  )
  .refine((groups) => Object.keys(groups).length <= 4);
export type GroupValues = z.infer<typeof groupValues>;
export const masterVersionIds = z.array(z.uuid().toLowerCase()).min(1).max(2);
const access = z.enum(["standard", "protected", "deny"]);
export const fieldSchema = z.strictObject({
  key: formKey,
  label,
  description: z.string().trim().max(300),
  help: z.string().trim().max(300),
  type: z.enum(fieldTypes),
  required: z.boolean(),
  retired: z.boolean(),
  defaultValue: value.optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  minDate: z.iso.date().optional(),
  maxDate: z.iso.date().optional(),
  minLength: z.number().int().min(1).max(1000).optional(),
  maxLength: z.number().int().min(1).max(1000).optional(),
  options: z.array(z.strictObject({ key: formKey, label })).max(30),
  master: z
    .strictObject({
      namespace: formKey,
      versionIds: masterVersionIds,
      parentField: formKey.optional(),
    })
    .optional(),
  classification: z.enum(["PUBLIC", "INTERNAL", "RESTRICTED"]),
  purpose: z.literal("SERVICE_ADMINISTRATION"),
  read: access,
  write: access,
  mask: z.boolean(),
  export: z.enum(["standard", "deny"]),
});
export const conditionSchema = z.strictObject({
  source: formKey,
  operator: z.enum(ruleOperators),
  value,
});
export const placementSchema = z.strictObject({
  field: formKey,
  visibleWhen: conditionSchema.optional(),
  requiredWhen: conditionSchema.optional(),
});
const placement = placementSchema;
export const repeatingGroup = z.strictObject({
  key: formKey,
  label,
  minRows: z.number().int().min(0).max(8),
  maxRows: z.number().int().min(1).max(8),
  fields: z.array(placement).min(1).max(12),
  visibleWhen: conditionSchema.optional(),
});
export const formSchema = z.strictObject({
  key: formKey,
  label,
  retired: z.boolean(),
  repeating: z.array(repeatingGroup).max(4).optional(),
  product: z
    .strictObject({
      versionIds: z.array(z.uuid().toLowerCase()).min(1).max(4),
      channel: z.enum(["b2c", "posp", "employeeAssisted"]),
    })
    .optional(),
  steps: z
    .array(
      z.strictObject({
        label,
        groups: z
          .array(z.strictObject({ label, fields: z.array(placement).max(80) }))
          .min(1)
          .max(8),
      }),
    )
    .min(1)
    .max(8),
});
export type CustomField = z.infer<typeof fieldSchema>;
export type DynamicForm = z.infer<typeof formSchema>;
export type Placement = z.infer<typeof placement>;
export type Condition = z.infer<typeof conditionSchema>;
export type RepeatingGroup = z.infer<typeof repeatingGroup>;
export type RuntimeField = Omit<CustomField, "options"> & {
  options: (CustomField["options"][number] & {
    parentId?: string | null;
    available?: boolean;
  })[];
};

export const mandatoryField: CustomField = {
  key: "synthetic_confirmation",
  label: "Synthetic data only",
  description: "Confirms these answers are for synthetic testing.",
  help: "Select Yes to complete the simulation.",
  type: "boolean",
  required: true,
  retired: false,
  options: [],
  classification: "INTERNAL",
  purpose: "SERVICE_ADMINISTRATION",
  read: "standard",
  write: "standard",
  mask: false,
  export: "deny",
};

const currencyMax = 999_999_999_999;
export const motorRegistrationPattern = /^ZZ[0-9]{2}[A-Z]{1,2}[0-9]{4}$/;
export const normalizeMotorRegistration = (input: string) =>
  input.trim().toUpperCase().replace(/[ -]/g, "");

export function valueError(
  field: CustomField,
  input: FormValue,
  values?: Record<string, FormValue>,
): string | undefined {
  const { type, min, max, minLength, maxLength } = field;
  const option = (key: unknown) =>
    selectionOptions(field, values).some((candidate) => candidate.key === key);
  switch (type) {
    case "text":
    case "multiline":
      if (field.key === "motor_registration" && type === "text")
        return typeof input === "string" && motorRegistrationPattern.test(input)
          ? undefined
          : "Use a fictional registration such as ZZ01AB1234.";
      if (
        typeof input !== "string" ||
        !(
          type === "multiline"
            ? /^SYNTHETIC-[0-9]{1,8}(?:\r?\nSYNTHETIC-[0-9]{1,8})*$/
            : /^SYNTHETIC-[0-9]{1,8}$/
        ).test(input)
      )
        return type === "multiline"
          ? "Use one synthetic token per line, such as SYNTHETIC-101"
          : "Use a synthetic token such as SYNTHETIC-101";
      if (input.length < (minLength ?? 0) || input.length > (maxLength ?? 1000))
        return "Text length is outside the allowed range";
      break;
    case "integer":
    case "decimal":
    case "currency":
      if (
        typeof input !== "number" ||
        !Number.isFinite(input) ||
        (type !== "decimal" && !Number.isSafeInteger(input)) ||
        (type === "currency" && (input < 0 || input > currencyMax))
      )
        return type === "currency"
          ? "Enter non-negative INR minor units"
          : "Enter a valid number";
      if (input < (min ?? -Infinity) || input > (max ?? Infinity))
        return "Number is outside the allowed range";
      break;
    case "date": {
      const date =
        typeof input === "string" ? z.iso.date().safeParse(input) : undefined;
      if (!date?.success) return "Enter a valid calendar date";
      if (
        (field.minDate && date.data < field.minDate) ||
        (field.maxDate && date.data > field.maxDate)
      )
        return "Date is outside the allowed range";
      break;
    }
    case "boolean":
      if (typeof input !== "boolean") return "Choose Yes or No";
      if (field.key === mandatoryField.key && !input)
        return "Confirm synthetic use";
      break;
    case "single":
      if (!option(input)) return "Choose an allowed option";
      break;
    case "multiple":
      if (
        !Array.isArray(input) ||
        !input.length ||
        new Set(input).size !== input.length ||
        !input.every(option)
      )
        return "Choose distinct allowed options";
      break;
  }
}

export function selectionOptions(
  field: RuntimeField,
  values?: Record<string, FormValue>,
) {
  return field.options.filter(
    (option) =>
      !field.master ||
      values === undefined ||
      (option.available !== false &&
        (field.master.parentField
          ? !!values[field.master.parentField] &&
            option.parentId === values[field.master.parentField]
          : option.parentId === null)),
  );
}

export function placements(form: DynamicForm) {
  return form.steps.flatMap((step) =>
    step.groups.flatMap((group) => group.fields),
  );
}

export function compatibleRule(field: CustomField, rule: Condition) {
  if (
    field.key === mandatoryField.key ||
    field.read !== "standard" ||
    field.classification === "RESTRICTED"
  )
    return false;
  if (rule.operator === "contains")
    return (
      field.type === "multiple" &&
      field.options.some(({ key }) => key === rule.value)
    );
  if (field.master)
    return (
      ["equals", "differs"].includes(rule.operator) &&
      formKey.safeParse(rule.value).success
    );
  if (rule.operator === "greater" || rule.operator === "less")
    return (
      ["integer", "decimal", "currency"].includes(field.type) &&
      !valueError(field, rule.value)
    );
  return field.type !== "multiple" && !valueError(field, rule.value);
}

const bundleShape = z.strictObject({
  fields: z.array(fieldSchema).max(100),
  forms: z.array(formSchema).max(20),
});
export type FormBundle = z.infer<typeof bundleShape>;
export const formBundle = bundleShape.superRefine((bundle, context) => {
  const issue = (path: (string | number)[], message: string) =>
    context.addIssue({ code: "custom", path, message });
  const fields = new Map(bundle.fields.map((field) => [field.key, field]));
  const mandatory = fieldSchema.parse(mandatoryField);
  if (JSON.stringify(fields.get(mandatory.key)) !== JSON.stringify(mandatory))
    issue(
      ["fields"],
      "The platform-owned confirmation cannot be replaced, retired or weakened",
    );
  bundle.fields.forEach((field, index) => {
    const path = ["fields", index];
    if (bundle.fields.findIndex(({ key }) => key === field.key) !== index)
      issue(path, "Duplicate field key");
    const numeric = ["integer", "decimal", "currency"].includes(field.type);
    const text = ["text", "multiline"].includes(field.type);
    const select = ["single", "multiple"].includes(field.type);
    if (
      ((field.minDate || field.maxDate) && field.type !== "date") ||
      (field.minDate && field.maxDate && field.minDate > field.maxDate)
    )
      issue(
        path,
        "Date bounds require the date field type and must be ordered",
      );
    if (
      ((field.min !== undefined || field.max !== undefined) && !numeric) ||
      (field.min ?? -Infinity) > (field.max ?? Infinity) ||
      ((field.minLength !== undefined || field.maxLength !== undefined) &&
        !text) ||
      (field.minLength ?? 0) > (field.maxLength ?? Infinity)
    )
      issue(path, "Bounds must match the field type and be ordered");
    if (
      numeric &&
      [field.min, field.max].some(
        (bound) =>
          bound !== undefined &&
          valueError({ ...field, min: undefined, max: undefined }, bound),
      )
    )
      issue(path, "Invalid numeric bounds");
    if (
      field.master &&
      (field.type !== "single" ||
        field.options.length ||
        field.defaultValue !== undefined ||
        new Set(field.master.versionIds).size !==
          field.master.versionIds.length)
    )
      issue(
        path,
        "A master field must be a single selection with unique version pins and no inline options or default",
      );
    if (
      (!field.master && select !== !!field.options.length) ||
      new Set(field.options.map(({ key }) => key)).size !== field.options.length
    )
      issue(path, "Selection fields require unique options");
    if (
      field.classification === "RESTRICTED" &&
      (field.read === "standard" ||
        field.write === "standard" ||
        field.export !== "deny" ||
        field.defaultValue !== undefined)
    )
      issue(
        path,
        "Restricted fields require protected access and forbid exports and defaults",
      );
    if (field.export !== "deny" && field.read !== "standard")
      issue(path, "Export requires standard read access");
    if (
      field.write !== "deny" &&
      field.read !== "standard" &&
      field.write !== field.read
    )
      issue(path, "Write access must include read access");
    if (field.defaultValue !== undefined) {
      const error = valueError(field, field.defaultValue);
      if (error) issue([...path, "defaultValue"], error);
    }
  });
  bundle.forms.forEach((form, index) => {
    const path = ["forms", index];
    if (bundle.forms.findIndex(({ key }) => key === form.key) !== index)
      issue(path, "Duplicate form key");
    const top = placements(form);
    const items = [
      ...top,
      ...(form.repeating ?? []).flatMap((group) => group.fields),
    ];
    const byKey = new Map(items.map((item) => [item.field, item]));
    const fieldCount =
      top.length +
      (form.repeating ?? []).reduce(
        (count, group) => count + group.maxRows * group.fields.length,
        0,
      );
    if (fieldCount > 80 || items.length !== byKey.size)
      issue(path, "A form may contain up to 80 distinct field placements");
    const confirmation = byKey.get(mandatory.key);
    if (
      !top.includes(confirmation!) ||
      confirmation?.visibleWhen ||
      confirmation?.requiredWhen
    )
      issue(path, "The platform-owned confirmation must be unconditional");
    const groups = form.repeating ?? [];
    if (
      new Set(groups.map(({ key }) => key)).size !== groups.length ||
      groups.some((group) => group.minRows > group.maxRows)
    )
      issue(
        path,
        "Repeating group keys must be unique and row bounds must be ordered",
      );
    for (const group of groups) {
      const rule = group.visibleWhen;
      if (
        rule &&
        (!top.some(({ field }) => field === rule.source) ||
          !fields.has(rule.source) ||
          !compatibleRule(fields.get(rule.source)!, rule))
      )
        issue(
          path,
          "A repeating group may depend only on a standard-readable top-level field",
        );
    }
    for (const item of items) {
      const field = fields.get(item.field);
      const group = groups.find(({ fields }) => fields.includes(item));
      const inScope = (key: string) =>
        top.some((item) => item.field === key) ||
        group?.fields.some((item) => item.field === key);
      if (!field || (!form.retired && field.retired))
        issue(path, "Unknown or retired field " + item.field);
      const dependency = field?.master?.parentField;
      if (dependency) {
        const parent = fields.get(dependency);
        if (
          !parent?.master ||
          !inScope(dependency) ||
          parent.master.namespace !== field.master?.namespace ||
          JSON.stringify([...parent.master.versionIds].sort()) !==
            JSON.stringify([...field.master.versionIds].sort()) ||
          !compatibleMasterSource(parent)
        )
          issue(
            path,
            "Master parent must be a readable field in the same hierarchy using the same versions",
          );
      }
      for (const rule of [item.visibleWhen, item.requiredWhen]) {
        if (!rule) continue;
        const source = fields.get(rule.source);
        if (!source || !inScope(rule.source) || !compatibleRule(source, rule))
          issue(
            path,
            "Invalid condition on " + item.field + " using " + rule.source,
          );
      }
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    function cycle(key: string): boolean {
      if (visiting.has(key)) return true;
      if (visited.has(key)) return false;
      visiting.add(key);
      const item = byKey.get(key);
      const parent = fields.get(key)?.master?.parentField;
      if (parent && cycle(parent)) return true;
      for (const rule of [item?.visibleWhen, item?.requiredWhen])
        if (rule && cycle(rule.source)) return true;
      visiting.delete(key);
      visited.add(key);
      return false;
    }
    if (items.some(({ field }) => cycle(field)))
      issue(path, "Cyclic field dependency");
  });
});

function compatibleMasterSource(field: CustomField) {
  return field.read === "standard" && field.classification !== "RESTRICTED";
}

const standard = "standard";
export function formFieldPolicy(field: CustomField): FieldRule {
  return {
    classification: field.classification,
    sensitivity:
      field.classification === "RESTRICTED" ? "SENSITIVE" : "STANDARD",
    purpose: field.purpose,
    read: field.read === "deny" ? undefined : "read." + field.read,
    write: field.write === "deny" ? undefined : "write." + field.write,
    mask: field.mask ? "read." + standard : undefined,
    export: field.export === "deny" ? undefined : "export." + standard,
  };
}

function evaluate(
  bundle: FormBundle,
  form: DynamicForm,
  values: Record<string, FormValue>,
  group?: RepeatingGroup,
) {
  const fields = new Map(bundle.fields.map((field) => [field.key, field]));
  const items = new Map(
    [...placements(form), ...(group?.fields ?? [])].map((item) => [
      item.field,
      item,
    ]),
  );
  const visible = new Map<string, boolean>();
  const checking = new Set<string>();
  function matches(rule: Condition): boolean {
    if (!isVisible(rule.source)) return false;
    const input = Object.hasOwn(values, rule.source)
      ? values[rule.source]
      : undefined;
    const source = fields.get(rule.source);
    if (!source || input === undefined || valueError(source, input, values))
      return false;
    switch (rule.operator) {
      case "equals":
        return input === rule.value;
      case "differs":
        return input !== rule.value;
      case "contains":
        return (
          Array.isArray(input) &&
          typeof rule.value === "string" &&
          input.includes(rule.value)
        );
      case "greater":
        return (
          typeof input === "number" &&
          typeof rule.value === "number" &&
          input > rule.value
        );
      case "less":
        return (
          typeof input === "number" &&
          typeof rule.value === "number" &&
          input < rule.value
        );
    }
  }
  function isVisible(key: string): boolean {
    const cached = visible.get(key);
    if (cached !== undefined) return cached;
    const item = items.get(key);
    if (!item || checking.has(key) || fields.get(key)?.retired !== false)
      return false;
    checking.add(key);
    const parent = fields.get(key)?.master?.parentField;
    const result =
      (!parent || isVisible(parent)) &&
      (!item.visibleWhen || matches(item.visibleWhen));
    checking.delete(key);
    visible.set(key, result);
    return result;
  }
  return {
    matches,
    fields: (group?.fields ?? [...items.values()]).flatMap((item) => {
      const field = fields.get(item.field);
      return field && isVisible(field.key)
        ? [
            {
              field,
              required:
                field.required ||
                (!!item.requiredWhen && matches(item.requiredWhen)),
            },
          ]
        : [];
    }),
  };
}

export function evaluateForm(
  bundle: FormBundle,
  form: DynamicForm,
  values: Record<string, FormValue>,
) {
  return evaluate(bundle, form, values).fields;
}

export function evaluateGroup(
  bundle: FormBundle,
  form: DynamicForm,
  group: RepeatingGroup,
  values: Record<string, FormValue>,
  row: Record<string, FormValue>,
) {
  if (
    group.visibleWhen &&
    !evaluate(bundle, form, values).matches(group.visibleWhen)
  )
    return undefined;
  return evaluate(bundle, form, { ...values, ...row }, group).fields;
}

export function matchesFormCondition(
  bundle: FormBundle,
  form: DynamicForm,
  values: Record<string, FormValue>,
  condition: Condition,
) {
  return evaluate(bundle, form, values).matches(condition);
}

export function clearInvalidSelections(
  fields: CustomField[],
  values: Record<string, FormValue>,
  parentValues: Record<string, FormValue> = {},
) {
  const cleared: string[] = [];
  const next = { ...values };
  let changed: boolean;
  do {
    changed = false;
    for (const field of fields) {
      const value = next[field.key];
      if (
        field.master &&
        value !== undefined &&
        valueError(field, value, { ...parentValues, ...next })
      ) {
        delete next[field.key];
        cleared.push(field.key);
        changed = true;
      }
    }
  } while (changed);
  return { values: next, cleared };
}
