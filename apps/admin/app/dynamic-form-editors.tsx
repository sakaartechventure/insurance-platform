"use client";

import { useState } from "react";
import {
  compatibleRule,
  fieldTypes,
  mandatoryField,
  placements,
  ruleOperators,
  type Condition,
  type CustomField,
  type DynamicForm,
  type FormBundle,
  type Placement,
} from "@insurance/contracts";
import { FormValueControl } from "./dynamic-form-renderer";
import { newField } from "./dynamic-form-templates";

export function Reorder({
  label,
  index,
  length,
  move,
}: {
  label: string;
  index: number;
  length: number;
  move: (to: number) => void;
}) {
  return (
    <>
      <button
        type="button"
        className="button"
        disabled={index === 0}
        onClick={() => move(index - 1)}
        aria-label={"Move " + label + " up"}
      >
        Up
      </button>
      <button
        type="button"
        className="button"
        disabled={index + 1 >= length}
        onClick={() => move(index + 1)}
        aria-label={"Move " + label + " down"}
      >
        Down
      </button>
    </>
  );
}

export function moveItem<T>(items: T[], from: number, to: number) {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function changeAt<T>(items: T[], index: number, item: T) {
  return items.map((entry, position) => (position === index ? item : entry));
}

export function FieldEditor({
  field,
  update,
  inUse,
  manageRetirement = true,
}: {
  field: CustomField;
  update: (field: CustomField) => void;
  inUse: boolean;
  manageRetirement?: boolean;
}) {
  const [optionKey, setOptionKey] = useState("");
  const updateField = (patch: Partial<CustomField>) =>
    update({ ...field, ...patch });
  const text = ["text", "multiline"].includes(field.type);
  const numeric = ["integer", "decimal", "currency"].includes(field.type);
  const select = ["single", "multiple"].includes(field.type);
  return (
    <section className="panel stack" aria-label="Field configuration">
      <h3>Field configuration</h3>
      <p className="help">Stable key {field.key}</p>
      {field.key === mandatoryField.key ? (
        <p>Platform-owned mandatory field. Its settings are fixed.</p>
      ) : (
        <>
          <div className="configuration-compare">
            <label>
              Field label
              <input
                maxLength={100}
                value={field.label}
                onChange={(event) => updateField({ label: event.target.value })}
              />
            </label>
            <label>
              Field type
              <select
                value={field.type}
                onChange={(event) =>
                  updateField({
                    type: event.target.value as CustomField["type"],
                    master: undefined,
                    options: [],
                    defaultValue: undefined,
                    min: undefined,
                    max: undefined,
                    minDate: undefined,
                    maxDate: undefined,
                    minLength: undefined,
                    maxLength: undefined,
                  })
                }
              >
                {fieldTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {field.type === "single" && (
            <fieldset className="configuration-fieldset stack">
              <legend>Master directory binding</legend>
              <label className="configuration-checkbox">
                <input
                  type="checkbox"
                  checked={!!field.master}
                  onChange={(event) =>
                    updateField({
                      master: event.target.checked
                        ? { namespace: "", versionIds: [] }
                        : undefined,
                      options: [],
                      defaultValue: undefined,
                    })
                  }
                />
                Use governed master values
              </label>
              {field.master && (
                <>
                  <label>
                    Master namespace
                    <input
                      value={field.master.namespace}
                      onChange={(event) =>
                        updateField({
                          master: {
                            ...field.master!,
                            namespace: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    Published master version IDs
                    <input
                      placeholder="Separate IDs with commas"
                      value={field.master.versionIds.join(",")}
                      onChange={(event) =>
                        updateField({
                          master: {
                            ...field.master!,
                            versionIds: event.target.value
                              .split(",")
                              .map((id) => id.trim()),
                          },
                        })
                      }
                    />
                  </label>
                  <label>
                    Parent field key
                    <input
                      value={field.master.parentField ?? ""}
                      onChange={(event) =>
                        updateField({
                          master: {
                            ...field.master!,
                            parentField: event.target.value || undefined,
                          },
                        })
                      }
                    />
                  </label>
                </>
              )}
            </fieldset>
          )}
          <label>
            Description
            <textarea
              maxLength={300}
              value={field.description}
              onChange={(event) =>
                updateField({ description: event.target.value })
              }
            />
          </label>
          <label>
            Help text
            <textarea
              maxLength={300}
              value={field.help}
              onChange={(event) => updateField({ help: event.target.value })}
            />
          </label>
          <div className="actions">
            <label className="configuration-checkbox">
              <input
                type="checkbox"
                checked={field.required}
                onChange={(event) =>
                  updateField({ required: event.target.checked })
                }
              />{" "}
              Always required
            </label>
            {manageRetirement && (
              <label className="configuration-checkbox">
                <input
                  type="checkbox"
                  checked={field.retired}
                  disabled={inUse}
                  onChange={(event) =>
                    updateField({ retired: event.target.checked })
                  }
                />{" "}
                Retired
              </label>
            )}
          </div>
          {manageRetirement && inUse && (
            <p className="help">
              Remove this field from active forms before retiring it.
            </p>
          )}
          {(text || numeric) && (
            <div className="configuration-compare">
              {(text
                ? (["minLength", "maxLength"] as const)
                : (["min", "max"] as const)
              ).map((key, index) => (
                <label key={key}>
                  {index === 0 ? "Minimum" : "Maximum"}
                  {text ? " length" : " value"}
                  <input
                    type="number"
                    step={field.type === "decimal" ? "any" : 1}
                    value={field[key] ?? ""}
                    onChange={(event) =>
                      updateField({
                        [key]: event.target.value
                          ? event.target.valueAsNumber
                          : undefined,
                      })
                    }
                  />
                </label>
              ))}
            </div>
          )}
          {field.type === "date" && (
            <div className="configuration-compare">
              <label>
                Earliest date
                <input
                  type="date"
                  value={field.minDate ?? ""}
                  onChange={(event) =>
                    updateField({ minDate: event.target.value || undefined })
                  }
                />
              </label>
              <label>
                Latest date
                <input
                  type="date"
                  value={field.maxDate ?? ""}
                  onChange={(event) =>
                    updateField({ maxDate: event.target.value || undefined })
                  }
                />
              </label>
            </div>
          )}
          {select && !field.master && (
            <fieldset className="stack configuration-fieldset">
              <legend>Dropdown options</legend>
              {field.options.map((option, index) => (
                <div className="stack" key={option.key}>
                  <label>
                    {option.key} label
                    <input
                      value={option.label}
                      onChange={(event) =>
                        updateField({
                          options: changeAt(field.options, index, {
                            ...option,
                            label: event.target.value,
                          }),
                        })
                      }
                    />
                  </label>
                  <div className="actions">
                    <Reorder
                      index={index}
                      label={option.key}
                      length={field.options.length}
                      move={(to) =>
                        updateField({
                          options: moveItem(field.options, index, to),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="button"
                      onClick={() =>
                        updateField({
                          options: field.options.filter(
                            (entry) => entry.key !== option.key,
                          ),
                        })
                      }
                    >
                      Remove {option.key}
                    </button>
                  </div>
                </div>
              ))}
              <label>
                New option key
                <input
                  value={optionKey}
                  onChange={(event) => setOptionKey(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="button"
                disabled={
                  !/^[a-z][a-z0-9_]{0,39}$/.test(optionKey) ||
                  field.options.some((option) => option.key === optionKey)
                }
                onClick={() => {
                  updateField({
                    options: [
                      ...field.options,
                      { key: optionKey, label: optionKey },
                    ],
                  });
                  setOptionKey("");
                }}
              >
                Add option
              </button>
            </fieldset>
          )}
          {field.classification !== "RESTRICTED" && !field.master && (
            <FormValueControl
              field={{ ...field, label: "Default value" }}
              value={field.defaultValue}
              change={(defaultValue) => updateField({ defaultValue })}
            />
          )}
          <fieldset className="stack configuration-fieldset">
            <legend>Data policy</legend>
            <label>
              Classification
              <select
                value={field.classification}
                onChange={(event) => {
                  const classification = event.target
                    .value as CustomField["classification"];
                  updateField(
                    classification === "RESTRICTED"
                      ? {
                          classification,
                          read: "protected",
                          write: "protected",
                          export: "deny",
                          mask: true,
                          defaultValue: undefined,
                        }
                      : { classification },
                  );
                }}
              >
                <option>PUBLIC</option>
                <option>INTERNAL</option>
                <option>RESTRICTED</option>
              </select>
            </label>
            <p className="help">
              Collection purpose is synthetic service administration.
            </p>
            {(["read", "write", "export"] as const).map((mode) => (
              <label key={mode}>
                {mode === "read"
                  ? "Read access"
                  : mode === "write"
                    ? "Write access"
                    : "Export access"}
                <select
                  value={field[mode]}
                  onChange={(event) =>
                    updateField({ [mode]: event.target.value })
                  }
                >
                  {field.classification !== "RESTRICTED" && (
                    <option value="standard">Standard</option>
                  )}
                  {mode !== "export" && (
                    <option value="protected">Protected</option>
                  )}
                  <option value="deny">Denied</option>
                </select>
              </label>
            ))}
            <label className="configuration-checkbox">
              <input
                type="checkbox"
                checked={field.mask}
                onChange={(event) =>
                  updateField({ mask: event.target.checked })
                }
              />{" "}
              Show masked placeholder when read access is denied
            </label>
          </fieldset>
        </>
      )}
    </section>
  );
}

export function FieldDirectory({
  bundle,
  update,
}: {
  bundle: FormBundle;
  update: (bundle: FormBundle) => void;
}) {
  const [search, setSearch] = useState("");
  const [key, setKey] = useState("");
  const [selected, setSelected] = useState(mandatoryField.key);
  const field = bundle.fields.find((entry) => entry.key === selected);
  return (
    <div className="configuration-compare">
      <section className="panel stack">
        <h3>Field registry</h3>
        <label>
          Search fields
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            type="search"
          />
        </label>
        <ul className="dynamic-list">
          {bundle.fields
            .filter((entry) =>
              (entry.key + " " + entry.label)
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
            .map((entry) => (
              <li key={entry.key}>
                <button
                  className="button"
                  type="button"
                  aria-pressed={selected === entry.key}
                  onClick={() => setSelected(entry.key)}
                >
                  {entry.label} {entry.retired ? "· Retired" : ""}
                </button>
              </li>
            ))}
        </ul>
        <label>
          New field key
          <input value={key} onChange={(event) => setKey(event.target.value)} />
        </label>
        <button
          className="button"
          type="button"
          disabled={
            !/^[a-z][a-z0-9_]{0,39}$/.test(key) ||
            bundle.fields.some((entry) => entry.key === key)
          }
          onClick={() => {
            update({
              ...bundle,
              fields: [...bundle.fields, newField(key, key)],
            });
            setSelected(key);
            setKey("");
          }}
        >
          Add custom field
        </button>
      </section>
      {field && (
        <FieldEditor
          key={field.key}
          field={field}
          inUse={bundle.forms.some(
            (form) =>
              !form.retired &&
              placements(form).some((item) => item.field === field.key),
          )}
          update={(changed) =>
            update({
              ...bundle,
              fields: bundle.fields.map((entry) =>
                entry.key === field.key ? changed : entry,
              ),
            })
          }
        />
      )}
    </div>
  );
}

export function RuleEditor({
  label,
  rule,
  sources,
  update,
}: {
  label: string;
  rule?: Condition;
  sources: CustomField[];
  update: (rule?: Condition) => void;
}) {
  const source = sources.find((field) => field.key === rule?.source);
  return (
    <fieldset className="configuration-fieldset stack">
      <legend>{label}</legend>
      <label>
        Condition source
        <select
          value={rule?.source ?? ""}
          onChange={(event) => {
            const key = event.target.value;
            update(
              key
                ? {
                    source: key,
                    operator:
                      sources.find((field) => field.key === key)?.type ===
                      "multiple"
                        ? "contains"
                        : "equals",
                    value: "",
                  }
                : undefined,
            );
          }}
        >
          <option value="">No condition</option>
          {sources.map((field) => (
            <option key={field.key} value={field.key}>
              {field.label}
            </option>
          ))}
        </select>
      </label>
      {source && rule && (
        <>
          <label>
            Operator
            <select
              value={rule.operator}
              onChange={(event) =>
                update({
                  ...rule,
                  operator: event.target.value as Condition["operator"],
                  value: "",
                })
              }
            >
              {ruleOperators
                .filter((operator) =>
                  source.type === "multiple"
                    ? operator === "contains"
                    : operator !== "contains" &&
                      (!["greater", "less"].includes(operator) ||
                        ["integer", "decimal", "currency"].includes(
                          source.type,
                        )),
                )
                .map((operator) => (
                  <option key={operator} value={operator}>
                    {operator}
                  </option>
                ))}
            </select>
          </label>
          {source.master ? (
            <label>
              Comparison item ID
              <input
                value={String(rule.value)}
                onChange={(event) =>
                  update({ ...rule, value: event.target.value })
                }
              />
            </label>
          ) : (
            <FormValueControl
              field={{
                ...source,
                type: source.type === "multiple" ? "single" : source.type,
                label: "Comparison value",
              }}
              value={rule.value}
              change={(value) => update({ ...rule, value: value ?? "" })}
            />
          )}
          {!compatibleRule(source, rule) && (
            <p className="help">
              Choose a comparison value that matches the source field.
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

export function StructureEditor({
  form,
  bundle,
  update,
}: {
  form: DynamicForm;
  bundle: FormBundle;
  update: (form: DynamicForm) => void;
}) {
  const [ruleField, setRuleField] = useState("");
  const placed = placements(form);
  const available = bundle.fields.filter(
    (field) =>
      !field.retired && !placed.some((item) => item.field === field.key),
  );
  return (
    <section className="panel stack" aria-label="Form structure editor">
      <h3>Form structure editor</h3>
      <label>
        Form title
        <input
          value={form.label}
          onChange={(event) => update({ ...form, label: event.target.value })}
        />
      </label>
      <label className="configuration-checkbox">
        <input
          type="checkbox"
          checked={form.retired}
          onChange={(event) =>
            update({ ...form, retired: event.target.checked })
          }
        />{" "}
        Retire form
      </label>
      {form.steps.map((step, stepIndex) => {
        const updateStep = (changed: typeof step) =>
          update({ ...form, steps: changeAt(form.steps, stepIndex, changed) });
        return (
          <fieldset className="stack configuration-fieldset" key={stepIndex}>
            <legend>{step.label}</legend>
            <label>
              Step title
              <input
                value={step.label}
                onChange={(event) =>
                  updateStep({ ...step, label: event.target.value })
                }
              />
            </label>
            <div className="actions">
              <Reorder
                label={step.label}
                index={stepIndex}
                length={form.steps.length}
                move={(to) =>
                  update({
                    ...form,
                    steps: moveItem(form.steps, stepIndex, to),
                  })
                }
              />
              <button
                className="button"
                type="button"
                disabled={
                  form.steps.length === 1 ||
                  step.groups.some((group) => group.fields.length)
                }
                onClick={() =>
                  update({
                    ...form,
                    steps: form.steps.filter((_, index) => index !== stepIndex),
                  })
                }
              >
                Remove empty step
              </button>
            </div>
            {step.groups.map((group, groupIndex) => {
              const updateGroup = (changed: typeof group) =>
                updateStep({
                  ...step,
                  groups: changeAt(step.groups, groupIndex, changed),
                });
              return (
                <fieldset
                  className="stack configuration-fieldset"
                  key={groupIndex}
                >
                  <legend>{group.label}</legend>
                  <label>
                    Group title
                    <input
                      value={group.label}
                      onChange={(event) =>
                        updateGroup({ ...group, label: event.target.value })
                      }
                    />
                  </label>
                  <div className="actions">
                    <Reorder
                      label={group.label}
                      index={groupIndex}
                      length={step.groups.length}
                      move={(to) =>
                        updateStep({
                          ...step,
                          groups: moveItem(step.groups, groupIndex, to),
                        })
                      }
                    />
                    <button
                      className="button"
                      type="button"
                      disabled={
                        step.groups.length === 1 || group.fields.length > 0
                      }
                      onClick={() =>
                        updateStep({
                          ...step,
                          groups: step.groups.filter(
                            (_, index) => index !== groupIndex,
                          ),
                        })
                      }
                    >
                      Remove empty group
                    </button>
                  </div>
                  <ul className="dynamic-list">
                    {group.fields.map((item, index) => {
                      const field = bundle.fields.find(
                        ({ key }) => key === item.field,
                      );
                      const label = field?.label ?? item.field;
                      const locked = item.field === mandatoryField.key;
                      const sources = placed.flatMap((candidate) => {
                        const source = bundle.fields.find(
                          ({ key }) => key === candidate.field,
                        );
                        return source &&
                          source.key !== item.field &&
                          source.key !== mandatoryField.key &&
                          source.read === "standard" &&
                          source.classification !== "RESTRICTED"
                          ? [source]
                          : [];
                      });
                      const setPlacement = (changed: Placement) =>
                        updateGroup({
                          ...group,
                          fields: changeAt(group.fields, index, changed),
                        });
                      return (
                        <li key={item.field} className="stack">
                          <strong>{label}</strong>
                          <div className="actions">
                            <Reorder
                              label={label}
                              index={index}
                              length={group.fields.length}
                              move={(to) =>
                                updateGroup({
                                  ...group,
                                  fields: moveItem(group.fields, index, to),
                                })
                              }
                            />
                            {!locked && (
                              <>
                                <button
                                  className="button"
                                  type="button"
                                  aria-expanded={ruleField === item.field}
                                  onClick={() =>
                                    setRuleField(
                                      ruleField === item.field
                                        ? ""
                                        : item.field,
                                    )
                                  }
                                >
                                  Rules for {label}
                                </button>
                                <button
                                  className="button"
                                  type="button"
                                  onClick={() =>
                                    updateGroup({
                                      ...group,
                                      fields: group.fields.filter(
                                        (_, position) => position !== index,
                                      ),
                                    })
                                  }
                                >
                                  Remove {label}
                                </button>
                              </>
                            )}
                          </div>
                          {!locked && ruleField === item.field && (
                            <section
                              className="stack"
                              aria-label="Conditional rule editor"
                            >
                              <h4>Conditional rules for {label}</h4>
                              <RuleEditor
                                label="Visibility rule"
                                sources={sources}
                                rule={item.visibleWhen}
                                update={(visibleWhen) =>
                                  setPlacement({ ...item, visibleWhen })
                                }
                              />
                              <RuleEditor
                                label="Requiredness rule"
                                sources={sources}
                                rule={item.requiredWhen}
                                update={(requiredWhen) =>
                                  setPlacement({ ...item, requiredWhen })
                                }
                              />
                            </section>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <label>
                    Add field to {group.label}
                    <select
                      value=""
                      onChange={(event) => {
                        if (event.target.value)
                          updateGroup({
                            ...group,
                            fields: [
                              ...group.fields,
                              { field: event.target.value },
                            ],
                          });
                      }}
                    >
                      <option value="">Choose a field</option>
                      {available.map((field) => (
                        <option key={field.key} value={field.key}>
                          {field.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </fieldset>
              );
            })}
            <button
              className="button"
              type="button"
              disabled={step.groups.length >= 8}
              onClick={() =>
                updateStep({
                  ...step,
                  groups: [...step.groups, { label: "New group", fields: [] }],
                })
              }
            >
              Add field group
            </button>
          </fieldset>
        );
      })}
      <button
        className="button"
        type="button"
        disabled={form.steps.length >= 8}
        onClick={() =>
          update({
            ...form,
            steps: [
              ...form.steps,
              {
                label: "New step",
                groups: [{ label: "New group", fields: [] }],
              },
            ],
          })
        }
      >
        Add step
      </button>
    </section>
  );
}
