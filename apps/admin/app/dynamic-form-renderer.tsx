"use client";

import { useEffect, useState } from "react";
import {
  evaluateForm,
  evaluateGroup,
  clearInvalidSelections,
  matchesFormCondition,
  selectionOptions,
  type CustomField,
  type DynamicForm,
  type FormValue,
  type GroupValues,
  type ResolvedDocument,
} from "@insurance/contracts";

export function FormValueControl({
  field,
  value,
  change,
  disabled,
  required,
  context,
}: {
  field: CustomField;
  value?: FormValue;
  change: (value: FormValue | undefined) => void;
  disabled?: boolean;
  required?: boolean;
  context?: Record<string, FormValue>;
}) {
  const label = field.label + (required ? " (required)" : "");
  if (field.type === "multiple")
    return (
      <fieldset className="stack configuration-fieldset" disabled={disabled}>
        <legend>{label}</legend>
        {field.options.map((option) => {
          const selected = Array.isArray(value) ? value : [];
          return (
            <label className="configuration-checkbox" key={option.key}>
              <input
                type="checkbox"
                checked={selected.includes(option.key)}
                onChange={(event) => {
                  const next = event.target.checked
                    ? [...selected, option.key]
                    : selected.filter((key) => key !== option.key);
                  change(next.length ? next : undefined);
                }}
              />{" "}
              {option.label}
            </label>
          );
        })}
      </fieldset>
    );
  if (field.type === "single" || field.type === "boolean")
    return (
      <label>
        {label}
        <select
          value={value === undefined ? "" : String(value)}
          disabled={disabled}
          onChange={(event) => {
            const raw = event.target.value;
            change(
              raw === ""
                ? undefined
                : field.type === "boolean"
                  ? raw === "true"
                  : raw,
            );
          }}
        >
          <option value="">Select an answer</option>
          {field.type === "boolean" ? (
            <>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </>
          ) : (
            selectionOptions(field, context)
              .map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))
              .concat(
                typeof value === "string" &&
                  !selectionOptions(field, context).some(
                    ({ key }) => key === value,
                  ) &&
                  field.options.some(({ key }) => key === value)
                  ? [
                      <option key={value} value={value} disabled>
                        {field.options.find(({ key }) => key === value)?.label}{" "}
                        (unavailable)
                      </option>,
                    ]
                  : [],
              )
          )}
        </select>
      </label>
    );
  if (field.type === "multiline")
    return (
      <label>
        {label}
        <textarea
          disabled={disabled}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => change(event.target.value || undefined)}
        />
      </label>
    );
  const numeric = ["integer", "decimal", "currency"].includes(field.type);
  return (
    <label>
      {label}
      <input
        disabled={disabled}
        type={numeric ? "number" : field.type === "date" ? "date" : "text"}
        step={field.type === "decimal" ? "any" : numeric ? 1 : undefined}
        value={
          typeof value === "number" || typeof value === "string" ? value : ""
        }
        min={field.type === "date" ? field.minDate : field.min}
        max={field.type === "date" ? field.maxDate : field.max}
        minLength={field.minLength}
        maxLength={field.maxLength}
        onChange={(event) =>
          change(
            event.target.value === ""
              ? undefined
              : numeric
                ? event.target.valueAsNumber
                : event.target.value,
          )
        }
      />
    </label>
  );
}

export function DynamicFormView({
  form,
  fields,
  values,
  writable,
  change,
  size,
  errors,
  groups = {},
  changeGroups,
  documents = [],
}: {
  form: DynamicForm;
  fields: CustomField[];
  values: Record<string, FormValue>;
  writable: string[];
  change: (key: string, value: FormValue | undefined) => void;
  size?: "desktop" | "mobile";
  errors?: Record<string, string>;
  groups?: GroupValues;
  changeGroups?: (groups: GroupValues) => void;
  documents?: ResolvedDocument[];
}) {
  const [index, setIndex] = useState(0);
  const activeIndex = Math.min(index, form.steps.length - 1);
  const step = form.steps[activeIndex];
  useEffect(() => setIndex(0), [form.key]);
  const bundle = { forms: [form], fields };
  const evaluated = new Map(
    evaluateForm(bundle, form, values).map((item) => [item.field.key, item]),
  );
  if (!step) return null;
  return (
    <section
      className={`panel stack dynamic-preview ${size === "mobile" ? "dynamic-preview-mobile" : ""}`}
      aria-label={form.label}
    >
      <h3>{form.label}</h3>
      <nav className="actions" aria-label="Form steps">
        {form.steps.map((item, index) => (
          <button
            key={index}
            type="button"
            className={`button ${activeIndex === index ? "primary" : ""}`}
            aria-current={activeIndex === index ? "step" : undefined}
            onClick={() => setIndex(index)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {step.groups.map((group, index) => {
        const visible = group.fields.flatMap((item) => {
          const result = evaluated.get(item.field);
          return result ? [result] : [];
        });
        return (
          visible.length > 0 && (
            <fieldset key={index} className="stack configuration-fieldset">
              <legend>{group.label}</legend>
              {visible.map(({ field, required }) => (
                <div className="stack" key={field.key}>
                  <FormValueControl
                    field={field}
                    context={values}
                    value={values[field.key]}
                    required={required}
                    disabled={!writable.includes(field.key)}
                    change={(value) => change(field.key, value)}
                  />
                  {(field.description || field.help) && (
                    <p className="help">
                      {[field.description, field.help]
                        .filter(Boolean)
                        .join(" ")}
                    </p>
                  )}
                  {errors?.[field.key] && (
                    <p className="error">{errors[field.key]}</p>
                  )}
                </div>
              ))}
            </fieldset>
          )
        );
      })}
      {activeIndex === form.steps.length - 1 &&
        (form.repeating ?? []).map((group) => {
          if (!evaluateGroup(bundle, form, group, values, {})) return null;
          const rows = groups[group.key] ?? [];
          function update(next: typeof rows) {
            changeGroups?.({ ...groups, [group.key]: next });
          }
          return (
            <fieldset key={group.key} className="stack configuration-fieldset">
              <legend>{group.label}</legend>
              <p className="help">
                {group.minRows} to {group.maxRows} members
              </p>
              {errors?.[group.key] && (
                <p className="error">{errors[group.key]}</p>
              )}
              {rows.map((row, index) => (
                <fieldset
                  className="stack configuration-fieldset"
                  key={row.rowId}
                >
                  <legend>Member {index + 1}</legend>
                  {(
                    evaluateGroup(bundle, form, group, values, row.values) ?? []
                  ).map(({ field, required }) => {
                    const error =
                      errors?.[group.key + "/" + row.rowId + "/" + field.key];
                    return (
                      <div key={field.key} className="stack">
                        <FormValueControl
                          field={field}
                          value={row.values[field.key]}
                          required={required}
                          context={{ ...values, ...row.values }}
                          disabled={!writable.includes(field.key)}
                          change={(value) => {
                            const next = { ...row.values };
                            if (value === undefined) delete next[field.key];
                            else next[field.key] = value;
                            update(
                              rows.map((item) =>
                                item.rowId === row.rowId
                                  ? {
                                      ...item,
                                      values: clearInvalidSelections(
                                        fields,
                                        next,
                                        values,
                                      ).values,
                                    }
                                  : item,
                              ),
                            );
                          }}
                        />
                        {error && <p className="error">{error}</p>}
                      </div>
                    );
                  })}
                  {changeGroups && (
                    <div className="actions">
                      <button
                        type="button"
                        className="button"
                        onClick={() =>
                          update(
                            rows.filter((item) => item.rowId !== row.rowId),
                          )
                        }
                      >
                        Remove member {index + 1}
                      </button>
                    </div>
                  )}
                </fieldset>
              ))}
              {changeGroups && (
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    disabled={rows.length >= group.maxRows}
                    onClick={() =>
                      update([
                        ...rows,
                        { rowId: crypto.randomUUID(), values: {} },
                      ])
                    }
                  >
                    Add member
                  </button>
                </div>
              )}
            </fieldset>
          );
        })}
      {documents.length > 0 && (
        <section className="stack" aria-label="Required documents">
          <h4>Required documents</h4>
          {documents.some(
            ({ when }) =>
              !when || matchesFormCondition(bundle, form, values, when),
          ) ? (
            <ul>
              {documents
                .filter(
                  ({ when }) =>
                    !when || matchesFormCondition(bundle, form, values, when),
                )
                .map(({ key, label }) => (
                  <li key={key}>{label}</li>
                ))}
            </ul>
          ) : (
            <p>No requirements match these answers.</p>
          )}
        </section>
      )}
    </section>
  );
}
