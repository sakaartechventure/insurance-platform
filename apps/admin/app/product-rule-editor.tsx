"use client";

import { useState } from "react";
import {
  formKey,
  insurerChannels,
  mandatoryField,
  type DynamicForm,
  type FormValue,
  type MasterItem,
  type ProductRequirements,
} from "@insurance/contracts";
import { DynamicFormView } from "./dynamic-form-renderer";
import { FieldEditor, RuleEditor } from "./dynamic-form-editors";
import { newField } from "./dynamic-form-templates";

export type DocumentDirectory = { items: MasterItem[]; versionIds: string[] };
export const channelLabels = {
  b2c: "Direct",
  posp: "Partner",
  employeeAssisted: "Employee assisted",
};

export function ProductRuleEditor({
  rules,
  documents,
  platform,
  update,
}: {
  rules: ProductRequirements;
  documents?: DocumentDirectory;
  platform: boolean;
  update: (rules: ProductRequirements) => void;
}) {
  const [question, setQuestion] = useState("");
  const [document, setDocument] = useState("");
  const [answers, setAnswers] = useState<Record<string, FormValue>>({});
  const sources = rules.fields.filter(
    ({ retired, read, classification }) =>
      !retired && read === "standard" && classification !== "RESTRICTED",
  );
  const preview: DynamicForm = {
    key: "product_preview",
    label: "Product requirement preview",
    retired: false,
    steps: [
      {
        label: "Eligibility",
        groups: [{ label: "Product questions", fields: rules.questions }],
      },
    ],
  };
  return (
    <>
      <section
        className="panel stack"
        aria-label="Product question configuration"
      >
        <h2>Product questions</h2>
        <fieldset className="configuration-fieldset stack">
          <legend>Permitted channels</legend>
          <div className="actions">
            {insurerChannels.map((channel) => (
              <label className="configuration-checkbox" key={channel}>
                <input
                  type="checkbox"
                  checked={rules.channels.includes(channel)}
                  onChange={(event) =>
                    update({
                      ...rules,
                      channels: event.target.checked
                        ? [...rules.channels, channel]
                        : rules.channels.filter((value) => value !== channel),
                    })
                  }
                />
                {channelLabels[channel]}
              </label>
            ))}
          </div>
        </fieldset>
        {platform && (
          <label className="configuration-checkbox">
            <input
              type="checkbox"
              checked={rules.allowOrganizationExtensions}
              onChange={(event) =>
                update({
                  ...rules,
                  allowOrganizationExtensions: event.target.checked,
                })
              }
            />
            Permit organization extensions
          </label>
        )}
        {rules.questions.map((item) => {
          const questionField = rules.fields.find(
            ({ key }) => key === item.field,
          );
          if (!questionField) return null;
          const updatePlacement = (patch: Partial<typeof item>) =>
            update({
              ...rules,
              questions: rules.questions.map((entry) =>
                entry === item ? { ...item, ...patch } : entry,
              ),
            });
          return (
            <details
              key={item.field}
              open={rules.questions.length === 1 || undefined}
            >
              <summary>
                {questionField.label}
                {questionField.required ? " · Required" : ""}
              </summary>
              <div className="stack">
                <FieldEditor
                  field={questionField}
                  inUse
                  manageRetirement={false}
                  update={(field) =>
                    update({
                      ...rules,
                      fields: rules.fields.map((entry) =>
                        entry.key === field.key ? field : entry,
                      ),
                    })
                  }
                />
                <RuleEditor
                  label="Eligibility visibility"
                  rule={item.visibleWhen}
                  sources={sources.filter(({ key }) => key !== item.field)}
                  update={(visibleWhen) => updatePlacement({ visibleWhen })}
                />
                <RuleEditor
                  label="Conditional requiredness"
                  rule={item.requiredWhen}
                  sources={sources.filter(({ key }) => key !== item.field)}
                  update={(requiredWhen) => updatePlacement({ requiredWhen })}
                />
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      update({
                        ...rules,
                        questions: rules.questions.filter(
                          (entry) => entry !== item,
                        ),
                        fields: rules.fields.filter(
                          ({ key }) => key !== item.field,
                        ),
                      })
                    }
                  >
                    Remove {questionField.label}
                  </button>
                </div>
              </div>
            </details>
          );
        })}
        <div className="actions">
          <label>
            Question key
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="button"
            disabled={
              !formKey.safeParse(question).success ||
              question === mandatoryField.key ||
              rules.questions.length >= 25 ||
              rules.fields.some(({ key }) => key === question)
            }
            onClick={() => {
              update({
                ...rules,
                fields: [
                  ...rules.fields,
                  { ...newField(question, "New question"), type: "boolean" },
                ],
                questions: [...rules.questions, { field: question }],
              });
              setQuestion("");
            }}
          >
            Add product question
          </button>
        </div>
      </section>
      <section
        className="panel stack"
        aria-label="Document checklist configuration"
      >
        <h2>Document checklist</h2>
        <p className="help">
          Templates list the evidence required for qualifying synthetic answers.
          File intake uses Data protection.
        </p>
        <label>
          Published document directory version IDs
          <input
            value={rules.documentTypes?.join(",") ?? ""}
            onChange={(event) =>
              update({
                ...rules,
                documentTypes: event.target.value
                  ? event.target.value.split(",").map((id) => id.trim())
                  : undefined,
              })
            }
          />
        </label>
        {documents?.versionIds.length ? (
          <div className="actions">
            <button
              className="button"
              type="button"
              onClick={() =>
                update({ ...rules, documentTypes: documents.versionIds })
              }
            >
              Pin effective document types
            </button>
          </div>
        ) : null}
        {rules.documents.map((entry) => (
          <fieldset className="configuration-fieldset stack" key={entry.key}>
            <legend>{entry.key}</legend>
            <label>
              Document type ID
              <input
                list="governed-document-types"
                value={entry.typeId}
                onChange={(event) =>
                  update({
                    ...rules,
                    documents: rules.documents.map((item) =>
                      item === entry
                        ? { ...entry, typeId: event.target.value }
                        : item,
                    ),
                  })
                }
              />
            </label>
            <RuleEditor
              label="Require document when"
              rule={entry.when}
              sources={sources}
              update={(when) =>
                update({
                  ...rules,
                  documents: rules.documents.map((item) =>
                    item === entry ? { ...entry, when } : item,
                  ),
                })
              }
            />
            <div className="actions">
              <button
                className="button"
                type="button"
                onClick={() =>
                  update({
                    ...rules,
                    documents: rules.documents.filter((item) => item !== entry),
                  })
                }
              >
                Remove document {entry.key}
              </button>
            </div>
          </fieldset>
        ))}
        <datalist id="governed-document-types">
          {documents?.items.map(({ id, label }) => (
            <option value={id} key={id}>
              {label}
            </option>
          ))}
        </datalist>
        <div className="actions">
          <label>
            Checklist rule key
            <input
              value={document}
              onChange={(event) => setDocument(event.target.value)}
            />
          </label>
          <button
            className="button"
            type="button"
            disabled={
              !formKey.safeParse(document).success ||
              rules.documents.length >= 25 ||
              rules.documents.some(({ key }) => key === document)
            }
            onClick={() => {
              update({
                ...rules,
                documents: [...rules.documents, { key: document, typeId: "" }],
              });
              setDocument("");
            }}
          >
            Add document requirement
          </button>
        </div>
      </section>
      <DynamicFormView
        form={preview}
        fields={rules.fields}
        values={answers}
        writable={sources.map(({ key }) => key)}
        documents={rules.documents.map((item) => ({
          ...item,
          label:
            documents?.items.find(({ id }) => id === item.typeId)?.label ??
            (item.typeId || item.key),
        }))}
        change={(key, value) =>
          setAnswers((previous) => {
            const next = { ...previous };
            if (value === undefined) delete next[key];
            else next[key] = value;
            return next;
          })
        }
      />
    </>
  );
}
