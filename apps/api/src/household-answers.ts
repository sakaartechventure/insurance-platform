import {
  clearInvalidSelections,
  evaluateGroup,
  fieldDecision,
  formFieldPolicy,
  valueError,
  type CustomField,
  type DynamicForm,
  type FormBundle,
  type FormValue,
  type GroupValues,
} from "@insurance/contracts";

type Values = Record<string, FormValue>;
export type AnswerIssue = { field: string; message: string };

export function canRead(field: CustomField, allowed: ReadonlySet<string>) {
  return fieldDecision(formFieldPolicy(field), "read", allowed) === "allow";
}

export function canWrite(field: CustomField, allowed: ReadonlySet<string>) {
  return (
    canRead(field, allowed) &&
    fieldDecision(formFieldPolicy(field), "write", allowed) === "allow"
  );
}

export function checkGroups(
  bundle: FormBundle,
  form: DynamicForm,
  top: Values,
  stored: GroupValues,
  input: GroupValues | undefined,
  submit: boolean,
  allowed: ReadonlySet<string>,
) {
  const groups: GroupValues = {};
  const issues: AnswerIssue[] = [];
  const byKey = new Map(bundle.fields.map((field) => [field.key, field]));
  const definitions = form.repeating ?? [];
  const seenRows = new Set<string>();
  for (const key of Object.keys(input ?? {})) {
    if (!definitions.some((group) => group.key === key))
      issues.push({ field: key, message: "Unknown repeating group" });
  }
  for (const group of definitions) {
    const previous = stored[group.key] ?? [];
    const requested =
      input && Object.hasOwn(input, group.key) ? input[group.key]! : undefined;
    const visible = evaluateGroup(bundle, form, group, top, {}) !== undefined;
    const rows = visible ? (requested ?? previous) : [];
    if (!visible && requested?.length)
      issues.push({ field: group.key, message: "Repeating group is hidden" });
    if (
      visible &&
      (rows.length > group.maxRows || (submit && rows.length < group.minRows))
    )
      issues.push({
        field: group.key,
        message: `Enter ${group.minRows} to ${group.maxRows} rows`,
      });
    const previousById = new Map(
      previous.map((row) => [row.rowId, row.values]),
    );
    if (
      previous.some(
        ({ rowId, values }) =>
          !rows.some((row) => row.rowId === rowId) &&
          Object.keys(values).some(
            (key) => !byKey.has(key) || !canWrite(byKey.get(key)!, allowed),
          ),
      )
    )
      issues.push({
        field: "",
        message: "A protected answer prevents removal of a row",
      });
    const childFields = group.fields.map(({ field }) => byKey.get(field)!);
    const children = new Set(childFields.map(({ key }) => key));
    groups[group.key] = rows.map((row) => {
      const path = group.key + "/" + row.rowId;
      if (seenRows.has(row.rowId))
        issues.push({ field: path, message: "Duplicate row ID" });
      seenRows.add(row.rowId);
      const old = previousById.get(row.rowId) ?? {};
      let values = { ...old };
      if (requested) {
        for (const [key, value] of Object.entries(row.values)) {
          if (!children.has(key) || !canWrite(byKey.get(key)!, allowed)) {
            issues.push({
              field: path,
              message: "Row contains an unknown or protected answer",
            });
            continue;
          }
          values[key] = value;
        }
        for (const field of childFields)
          if (canWrite(field, allowed) && !Object.hasOwn(row.values, field.key))
            delete values[field.key];
      }
      const cleared = clearInvalidSelections(childFields, values, top);
      for (const key of cleared.cleared) {
        if (requested && Object.hasOwn(row.values, key))
          issues.push({
            field: path + "/" + key,
            message: "Choose a compatible allowed option",
          });
        if (!canWrite(byKey.get(key)!, allowed))
          issues.push({
            field: "",
            message: "A protected answer prevents this dependency change",
          });
      }
      values = cleared.values;
      const fields = evaluateGroup(bundle, form, group, top, values) ?? [];
      const active = new Set(fields.map(({ field }) => field.key));
      for (const key of Object.keys(values)) {
        if (active.has(key)) continue;
        if (requested && Object.hasOwn(row.values, key))
          issues.push({ field: path, message: "Row contains a hidden answer" });
        if (Object.hasOwn(old, key) && !canWrite(byKey.get(key)!, allowed))
          issues.push({
            field: "",
            message: "A protected answer prevents this visibility change",
          });
        delete values[key];
      }
      for (const { field, required } of fields) {
        const answer = values[field.key];
        const error =
          answer === undefined
            ? submit && required
              ? "Required field is missing"
              : undefined
            : valueError(field, answer, { ...top, ...values });
        if (!error) continue;
        issues.push(
          canRead(field, allowed)
            ? { field: path + "/" + field.key, message: error }
            : {
                field: "",
                message: "A protected answer requires authorized completion",
              },
        );
      }
      return { rowId: row.rowId, values };
    });
  }
  return { groups, issues };
}
