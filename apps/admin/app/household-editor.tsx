"use client";

import { useState } from "react";
import {
  formKey,
  mandatoryField,
  placements,
  type DynamicForm,
  type FormBundle,
} from "@insurance/contracts";
import { RuleEditor } from "./dynamic-form-editors";

export function HouseholdEditor({
  form,
  bundle,
  update,
}: {
  form: DynamicForm;
  bundle: FormBundle;
  update: (form: DynamicForm) => void;
}) {
  const [key, setKey] = useState("");
  const definitions = form.repeating ?? [];
  const top = new Set(placements(form).map(({ field }) => field));
  const used = new Set([
    ...top,
    ...definitions.flatMap(({ fields }) => fields.map(({ field }) => field)),
  ]);
  const available = bundle.fields.filter(
    (field) => !field.retired && !used.has(field.key),
  );
  const sources = bundle.fields.filter(
    (field) =>
      field.key !== mandatoryField.key &&
      field.read === "standard" &&
      field.classification !== "RESTRICTED",
  );
  return (
    <section className="panel stack" aria-label="Repeating group editor">
      <h3>Repeating groups</h3>
      {definitions.map((group) => {
        const edit = (patch: Partial<typeof group>) =>
          update({
            ...form,
            repeating: definitions.map((item) =>
              item.key === group.key ? { ...group, ...patch } : item,
            ),
          });
        const children = new Set(group.fields.map(({ field }) => field));
        return (
          <fieldset className="configuration-fieldset stack" key={group.key}>
            <legend>{group.key}</legend>
            <label>
              Group label
              <input
                value={group.label}
                onChange={(event) => edit({ label: event.target.value })}
              />
            </label>
            <div className="configuration-compare">
              <label>
                Minimum members
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={group.minRows}
                  onChange={(event) =>
                    edit({ minRows: Number(event.target.value) })
                  }
                />
              </label>
              <label>
                Maximum members
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={group.maxRows}
                  onChange={(event) =>
                    edit({ maxRows: Number(event.target.value) })
                  }
                />
              </label>
            </div>
            <RuleEditor
              label="Group visibility"
              rule={group.visibleWhen}
              sources={sources.filter(({ key }) => top.has(key))}
              update={(visibleWhen) => edit({ visibleWhen })}
            />
            {group.fields.map((item) => {
              const field = bundle.fields.find(({ key }) => key === item.field);
              const candidates = sources.filter(
                ({ key }) =>
                  key !== item.field && (top.has(key) || children.has(key)),
              );
              return (
                <details key={item.field}>
                  <summary>{field?.label ?? item.field}</summary>
                  <div className="stack">
                    <RuleEditor
                      label="Member field visibility"
                      rule={item.visibleWhen}
                      sources={candidates}
                      update={(visibleWhen) =>
                        edit({
                          fields: group.fields.map((field) =>
                            field === item ? { ...field, visibleWhen } : field,
                          ),
                        })
                      }
                    />
                    <RuleEditor
                      label="Member field requiredness"
                      rule={item.requiredWhen}
                      sources={candidates}
                      update={(requiredWhen) =>
                        edit({
                          fields: group.fields.map((field) =>
                            field === item ? { ...field, requiredWhen } : field,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="button"
                      onClick={() =>
                        edit({
                          fields: group.fields.filter(
                            (field) => field !== item,
                          ),
                        })
                      }
                    >
                      Remove {field?.label ?? item.field} from group
                    </button>
                  </div>
                </details>
              );
            })}
            <label>
              Add member field
              <select
                value=""
                disabled={!available.length || group.fields.length >= 12}
                onChange={(event) =>
                  edit({
                    fields: [...group.fields, { field: event.target.value }],
                  })
                }
              >
                <option value="">Choose a field</option>
                {available.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="actions">
              <button
                className="button"
                type="button"
                onClick={() =>
                  update({
                    ...form,
                    repeating: definitions.filter((item) => item !== group),
                  })
                }
              >
                Remove group {group.label}
              </button>
            </div>
          </fieldset>
        );
      })}
      <div className="actions">
        <label>
          New group key
          <input value={key} onChange={(event) => setKey(event.target.value)} />
        </label>
        <button
          type="button"
          className="button"
          disabled={
            !formKey.safeParse(key).success ||
            definitions.length >= 4 ||
            definitions.some((group) => group.key === key)
          }
          onClick={() => {
            update({
              ...form,
              repeating: [
                ...definitions,
                { key, label: "New group", minRows: 0, maxRows: 4, fields: [] },
              ],
            });
            setKey("");
          }}
        >
          Add repeating group
        </button>
      </div>
    </section>
  );
}
