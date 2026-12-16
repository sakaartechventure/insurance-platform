"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  configurationDecisionReasons,
  configurationPermissions,
  evaluateForm,
  evaluateGroup,
  clearInvalidSelections,
  formBundle,
  formKey,
  formsFamily,
  formsSubject,
  mandatoryField,
  type CustomField,
  type DynamicForm,
  type FormBundle,
  type FormValue,
  type GroupValues,
  type ResolvedDocument,
} from "@insurance/contracts";
import type { Api, Capability } from "./workspace-api";
import { FieldDirectory, StructureEditor } from "./dynamic-form-editors";
import { DynamicFormView } from "./dynamic-form-renderer";
import { familySample, sampleForms } from "./dynamic-form-templates";
import { HouseholdEditor } from "./household-editor";

type Directory = {
  versionId: string | null;
  canStart: boolean;
  forms: { key: string; label: string }[];
  responses: {
    id: string;
    formKey: string;
    submittedAt: string | null;
    createdAt: string;
  }[];
};
type Version = {
  id: string;
  number: number;
  revision: number;
  digest: string;
  payload: FormBundle;
  state: string;
  makerId: string;
  reviewerId: string | null;
  stopAction: string | null;
  activatedFrom: string | null;
  stoppedAt: string | null;
  expiresAt: string | null;
  effectiveFrom: string | null;
  replacesVersionId: string | null;
  reason: string;
};
type Answer = {
  id: string;
  versionId: string;
  revision: number;
  submittedAt: string | null;
  form: DynamicForm;
  fields: CustomField[];
  writable: string[];
  masked: { key: string; label: string }[];
  values: Record<string, FormValue>;
  groups: GroupValues;
  documents: ResolvedDocument[];
  editable: boolean;
  canExport: boolean;
};
type Issue = { field: string; message: string };
type Comparison = { before: FormBundle | null; after: FormBundle };
type Section = "fields" | "forms" | "history" | "runtime";
const tabs: [Section, string][] = [
  ["fields", "Custom fields"],
  ["forms", "Form builder"],
  ["history", "Versions and approval"],
  ["runtime", "Published forms"],
];
const emptyBundle: FormBundle = { fields: [mandatoryField], forms: [] };
const versionStatus = (version: Version, active?: string | null) =>
  version.id === active
    ? "Effective"
    : version.state === "PUBLISHED" &&
        !version.stoppedAt &&
        Date.parse(version.activatedFrom ?? "") > Date.now()
      ? "Scheduled"
      : (version.stopAction ?? version.state.toLowerCase());
const actionLabels = {
  submit: "Submit for review",
  approve: "Approve version",
  reject: "Reject version",
  publish: "Publish version",
  retire: "Retire version",
  disable: "Emergency disable",
};
type Action = keyof typeof actionLabels;
const send = (body: unknown, method = "POST") => ({
  method,
  body: JSON.stringify(body),
});
function localInstant(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
}
const replaceAnswer = (
  values: Record<string, FormValue>,
  key: string,
  value: FormValue | undefined,
) => {
  const next = { ...values };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
};
function ConfigComparison({ value }: { value: Comparison }) {
  return (
    <section className="stack" aria-label="Version comparison">
      <h3>Version comparison</h3>
      {(["fields", "forms"] as const).map((group) => {
        const before = new Map(
          value.before?.[group].map((entry) => [entry.key, entry]),
        );
        const after = new Map(
          value.after[group].map((entry) => [entry.key, entry]),
        );
        const keys = new Set([...before.keys(), ...after.keys()]);
        return (
          <div key={group} className="stack">
            <h4>{group === "fields" ? "Fields" : "Forms"}</h4>
            {[...keys]
              .filter(
                (key) =>
                  JSON.stringify(before.get(key)) !==
                  JSON.stringify(after.get(key)),
              )
              .map((key) => (
                <details key={key}>
                  <summary>
                    {after.get(key)?.label ?? before.get(key)?.label} ·{" "}
                    {before.has(key)
                      ? after.has(key)
                        ? "Changed"
                        : "Removed"
                      : "Added"}
                  </summary>
                  <div className="configuration-compare dynamic-comparison">
                    <div>
                      <strong>Before</strong>
                      <pre>
                        {JSON.stringify(before.get(key), null, 2) ?? "Absent"}
                      </pre>
                    </div>
                    <div>
                      <strong>After</strong>
                      <pre>
                        {JSON.stringify(after.get(key), null, 2) ?? "Absent"}
                      </pre>
                    </div>
                  </div>
                </details>
              ))}
          </div>
        );
      })}
    </section>
  );
}

export function DynamicFormsWorkspace({
  api,
  company,
  capabilities,
  userId,
  onDirty,
}: {
  api: Api;
  company: string;
  capabilities: Capability[];
  userId: string;
  onDirty: (dirty: boolean) => void;
}) {
  const runtime = `/v1/organizations/${company}/synthetic-forms`;
  const root = `/v1/organizations/${company}/business-configuration/ORGANIZATION/${formsFamily}/${formsSubject}`;
  const has = (code: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === code,
    );
  const maker = has(configurationPermissions.draft);
  const governor = has(configurationPermissions.govern);
  const [section, setSection] = useState<Section>("forms");
  const [directory, setDirectory] = useState<Directory>();
  const [versions, setVersions] = useState<Version[]>([]);
  const [older, setOlder] = useState(true);
  const [selected, setSelected] = useState<Version>();
  const [editor, setEditor] = useState<{
    bundle: FormBundle;
    original?: Version;
    rollback?: Version;
  }>();
  const [selectedForm, setSelectedForm] = useState("");
  const [formSearch, setFormSearch] = useState("");
  const [newKey, setNewKey] = useState("");
  const [reason, setReason] = useState("");
  const [selection, setSelection] = useState<Action>();
  const [replacement, setReplacement] = useState("");
  const [start, setStart] = useState("");
  const [expiry, setExpiry] = useState("");
  const [comparison, setComparison] = useState<Comparison>();
  const [previewAnswers, setPreviewAnswers] = useState<
    Record<string, FormValue>
  >({});
  const [size, setSize] = useState<"desktop" | "mobile">("desktop");
  const [answer, setAnswer] = useState<Answer>();
  const [answers, setAnswers] = useState<Record<string, FormValue>>({});
  const [rows, setRows] = useState<GroupValues>({});
  const [previewRows, setPreviewRows] = useState<GroupValues>({});
  const [resolvedPreview, setResolvedPreview] = useState<{
    bundle: FormBundle;
    form: DynamicForm;
    documents: ResolvedDocument[];
  }>();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [migration, setMigration] = useState<{
    targetVersionId: string | null;
    issues: Issue[];
  }>();
  const [exported, setExported] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function changed(value: boolean) {
    setDirty(value);
    onDirty(value);
  }
  const discard = () =>
    !dirty || window.confirm("Discard unsaved form changes?");
  function clearFeedback() {
    setMessage("");
    setError("");
    setIssues([]);
  }
  async function run(task: () => Promise<void>) {
    clearFeedback();
    setBusy(true);
    try {
      await task();
    } catch (failure) {
      const error = failure as Error & { issues?: Issue[] };
      setError(
        error.issues?.length ? "Review the validation summary." : error.message,
      );
      if (error.issues?.length) setIssues(error.issues);
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const [directory, versions] = await Promise.all([
      api<Directory>(runtime),
      api<Version[]>(root + "/versions"),
    ]);
    setDirectory(directory);
    setVersions(versions);
    setOlder(versions.length === 25);
  }
  useEffect(() => {
    let mounted = true;
    Promise.all([api<Directory>(runtime), api<Version[]>(root + "/versions")])
      .then(([directory, versions]) => {
        if (mounted) {
          setDirectory(directory);
          setVersions(versions);
          setOlder(versions.length === 25);
        }
      })
      .catch((failure: Error) => {
        if (mounted) setError(failure.message);
      });
    return () => {
      mounted = false;
      onDirty(false);
    };
  }, [api, runtime, root, onDirty]);

  function edit(version?: Version, rollback = false) {
    if (!discard()) return;
    const effective = versions.find(({ id }) => id === directory?.versionId);
    const bundle = structuredClone(
      version?.payload ??
        effective?.payload ??
        versions.find((item) => item.state === "PUBLISHED")?.payload ??
        emptyBundle,
    );
    setEditor({
      bundle,
      ...(rollback
        ? { rollback: version }
        : version
          ? { original: version }
          : {}),
    });
    setSelectedForm(bundle.forms[0]?.key ?? "");
    setReplacement(
      rollback || !version
        ? (directory?.versionId ?? "")
        : (version.replacesVersionId ?? ""),
    );
    setStart(localInstant(rollback ? null : version?.effectiveFrom));
    setExpiry(localInstant(rollback ? null : version?.expiresAt));
    setReason(rollback ? "" : (version?.reason ?? ""));
    setComparison(undefined);
    setSelection(undefined);
    setSection(rollback ? "history" : "forms");
    setAnswer(undefined);
    setPreviewAnswers({});
    setPreviewRows({});
    setResolvedPreview(undefined);
    changed(false);
  }
  function update(bundle: FormBundle) {
    setEditor((editor) => editor && { ...editor, bundle });
    setComparison(undefined);
    setIssues([]);
    setResolvedPreview(undefined);
    changed(true);
  }
  function formValues() {
    if (!editor) throw new Error("Open a draft first");
    const parsed = formBundle.safeParse(editor.bundle);
    if (!parsed.success) {
      setIssues(
        parsed.error.issues.map((issue) => ({
          field: issue.path.map(String).join(" / "),
          message: issue.message,
        })),
      );
      throw new Error("Correct the listed configuration errors.");
    }
    const toInstant = (value: string) =>
      value ? new Date(value).toISOString() : null;
    return {
      payload: parsed.data,
      reason,
      effectiveFrom: toInstant(start),
      expiresAt: toInstant(expiry),
      replacesVersionId: replacement || null,
    };
  }
  async function save() {
    if (!editor) return;
    const previous = editor.original ?? editor.rollback;
    const request = formValues();
    const path = root + "/versions";
    const { payload, ...window } = request;
    const result = editor.rollback
      ? await api<Version>(
          path + "/" + editor.rollback.id + "/rollback",
          send({ ...window, expectedRevision: editor.rollback.revision }),
        )
      : previous
        ? await api<Version>(
            path + "/" + previous.id,
            send({ ...request, expectedRevision: previous.revision }, "PATCH"),
          )
        : await api<Version>(path, send({ ...window, payload }));
    setEditor(undefined);
    setSelected(result);
    setSection("history");
    setReason("");
    changed(false);
    setMessage("Draft version saved.");
    await refresh();
  }
  async function action() {
    if (!selected || !selection) return;
    const updated = await api<Version>(
      root + "/versions/" + selected.id + "/" + selection,
      send({
        expectedRevision: selected.revision,
        digest: selected.digest,
        reason,
      }),
    );
    setSelected(updated);
    setSelection(undefined);
    setReason("");
    setComparison(undefined);
    changed(false);
    setMessage("Version history updated.");
    await refresh();
  }
  function openAnswer(record: Answer) {
    setAnswer(record);
    setAnswers(record.values);
    setRows(record.groups);
    setMigration(undefined);
    setExported(undefined);
    changed(false);
  }
  async function saveAnswer(submit: boolean) {
    if (!answer) return;
    const active = new Set(
      evaluateForm(
        { forms: [answer.form], fields: answer.fields },
        answer.form,
        answers,
      ).map(({ field }) => field.key),
    );
    const values = Object.fromEntries(
      Object.entries(answers).filter(
        ([key, value]) =>
          active.has(key) &&
          answer.writable.includes(key) &&
          JSON.stringify(answer.values[key]) !== JSON.stringify(value),
      ),
    );
    const clear = Object.keys(answer.values).filter(
      (key) =>
        active.has(key) &&
        answer.writable.includes(key) &&
        !Object.hasOwn(answers, key),
    );
    const groups =
      JSON.stringify(rows) === JSON.stringify(answer.groups)
        ? undefined
        : Object.fromEntries(
            (answer.form.repeating ?? []).flatMap((group) => {
              const bundle = { fields: answer.fields, forms: [answer.form] };
              if (!evaluateGroup(bundle, answer.form, group, answers, {}))
                return [];
              return [
                [
                  group.key,
                  (rows[group.key] ?? []).map((row) => {
                    const active = new Set(
                      evaluateGroup(
                        bundle,
                        answer.form,
                        group,
                        answers,
                        row.values,
                      )?.map(({ field }) => field.key),
                    );
                    return {
                      ...row,
                      values: Object.fromEntries(
                        Object.entries(row.values).filter(
                          ([key]) =>
                            active.has(key) && answer.writable.includes(key),
                        ),
                      ),
                    };
                  }),
                ],
              ];
            }),
          );
    openAnswer(
      await api<Answer>(
        runtime + "/responses/" + answer.id,
        send(
          {
            expectedRevision: answer.revision,
            versionId: answer.versionId,
            values,
            clear,
            submit,
            groups,
          },
          "PATCH",
        ),
      ),
    );
    setMessage(
      submit ? "Synthetic response submitted." : "Synthetic draft saved.",
    );
    await refresh();
  }
  const visibleBundle =
    editor?.bundle ??
    (selected ?? versions.find(({ id }) => id === directory?.versionId))
      ?.payload;
  const form = visibleBundle?.forms.find(({ key }) => key === selectedForm);
  function updateForm(changed: DynamicForm) {
    if (!editor) return;
    update({
      ...editor.bundle,
      forms: editor.bundle.forms.map((entry) =>
        entry.key === changed.key ? changed : entry,
      ),
    });
  }
  const actions: Action[] = [];
  if (selected && !editor) {
    if (maker && selected.makerId === userId && selected.state === "DRAFT")
      actions.push("submit");
    if (
      governor &&
      selected.makerId !== userId &&
      selected.state === "SUBMITTED"
    )
      actions.push("approve", "reject");
    if (
      governor &&
      selected.reviewerId === userId &&
      selected.state === "APPROVED"
    )
      actions.push("publish");
    if (governor && selected.id === directory?.versionId)
      actions.push("retire", "disable");
    else if (governor && versionStatus(selected) === "Scheduled")
      actions.push("disable");
  }

  return (
    <div className="configuration-workspace dynamic-forms-workspace stack">
      <header className="stack">
        <Link href="/business-configuration">Business Configuration</Link>
        <h1>Forms and Custom Fields</h1>
        <p className="subtitle">
          Local synthetic testing only. Use invented answers and sample
          references.
        </p>
      </header>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {issues.length > 0 && (
        <section className="notice stack" aria-label="Validation summary">
          <h2>Validation summary</h2>
          <ul>
            {issues.map(({ field, message }, index) => (
              <li key={index}>
                {field && <strong>{field} </strong>}
                {message}
              </li>
            ))}
          </ul>
        </section>
      )}
      {directory && (
        <>
          <nav className="actions" aria-label="Forms workspace">
            {tabs.map(([key, label]) => (
              <button
                type="button"
                className={`button ${section === key ? "primary" : ""}`}
                key={key}
                aria-pressed={section === key}
                disabled={busy}
                onClick={() => {
                  if (key === section) return;
                  if (
                    (key === "runtime" && editor) ||
                    (section === "runtime" && answer) ||
                    selection
                  ) {
                    if (!discard()) return;
                    setAnswer(undefined);
                    setEditor(undefined);
                    setSelection(undefined);
                    changed(false);
                  }
                  clearFeedback();
                  setSection(key);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          {maker && section !== "runtime" && !editor && (
            <div className="actions">
              <button
                className="button primary"
                type="button"
                onClick={() => edit()}
              >
                New form bundle draft
              </button>
            </div>
          )}
          {editor && (
            <section className="panel stack" aria-label="Draft controls">
              <h2>
                {editor.rollback
                  ? "Forward rollback draft"
                  : "Edit form bundle"}
              </h2>
              <p className="help">
                Fields, dropdown options and form structures publish together as
                one version.
              </p>
              <label>
                Change reason
                <input
                  maxLength={500}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    changed(true);
                  }}
                />
              </label>
              <div className="configuration-compare">
                <label>
                  Effective from
                  <input
                    type="datetime-local"
                    step="1"
                    value={start}
                    onChange={(event) => {
                      setStart(event.target.value);
                      changed(true);
                    }}
                  />
                </label>
                <label>
                  Expires at
                  <input
                    type="datetime-local"
                    step="1"
                    value={expiry}
                    onChange={(event) => {
                      setExpiry(event.target.value);
                      changed(true);
                    }}
                  />
                </label>
              </div>
              <label>
                Replace publication
                <select
                  value={replacement}
                  onChange={(event) => {
                    setReplacement(event.target.value);
                    changed(true);
                  }}
                >
                  <option value="">None</option>
                  {versions
                    .filter((version) => version.state === "PUBLISHED")
                    .map((version) => (
                      <option key={version.id} value={version.id}>
                        Version {version.number}
                      </option>
                    ))}
                </select>
              </label>
              <div className="actions">
                {!editor.rollback && (
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const result = await api<Comparison>(
                          root + "/preview",
                          send(formValues()),
                        );
                        setComparison(result);
                        setMessage("Configuration validation passed.");
                      })
                    }
                  >
                    Validate and compare
                  </button>
                )}
                <button
                  className="button primary"
                  type="button"
                  disabled={busy}
                  onClick={() => void run(save)}
                >
                  Save form bundle draft
                </button>
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (!discard()) return;
                    setEditor(undefined);
                    setComparison(undefined);
                    changed(false);
                  }}
                >
                  Cancel editing
                </button>
              </div>
              {comparison && <ConfigComparison value={comparison} />}
            </section>
          )}
          {section === "fields" &&
            (editor && !editor.rollback ? (
              <FieldDirectory bundle={editor.bundle} update={update} />
            ) : (
              <section className="panel stack">
                <h2>Field registry</h2>
                <label>
                  Search fields
                  <input
                    type="search"
                    value={formSearch}
                    onChange={(event) => setFormSearch(event.target.value)}
                  />
                </label>
                <ul>
                  {(
                    selected ??
                    versions.find(({ id }) => id === directory.versionId)
                  )?.payload.fields
                    .filter((field) =>
                      (field.label + field.key)
                        .toLowerCase()
                        .includes(formSearch.toLowerCase()),
                    )
                    .map((field) => (
                      <li key={field.key}>
                        {field.label} · {field.type} ·{" "}
                        {field.retired ? "Retired" : "Active"}
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          {section === "forms" && (
            <section className="panel stack">
              <h2>Form directory</h2>
              <label>
                Search forms
                <input
                  type="search"
                  value={formSearch}
                  onChange={(event) => setFormSearch(event.target.value)}
                />
              </label>
              <div className="actions">
                {(
                  editor?.bundle.forms ??
                  (
                    selected ??
                    versions.find(({ id }) => id === directory.versionId)
                  )?.payload.forms ??
                  []
                )
                  .filter((entry) =>
                    (entry.label + entry.key)
                      .toLowerCase()
                      .includes(formSearch.toLowerCase()),
                  )
                  .map((entry) => (
                    <button
                      className="button"
                      type="button"
                      key={entry.key}
                      aria-pressed={selectedForm === entry.key}
                      onClick={() => {
                        setSelectedForm(entry.key);
                        setPreviewAnswers({});
                        setPreviewRows({});
                        setResolvedPreview(undefined);
                      }}
                    >
                      {entry.label}
                      {entry.retired ? " · Retired" : ""}
                    </button>
                  ))}
              </div>
              {editor && !editor.rollback && (
                <>
                  {!editor.bundle.forms.some(
                    ({ key }) => key === "health_family",
                  ) &&
                    !familySample.fields
                      .slice(1)
                      .some(({ key }) =>
                        editor.bundle.fields.some((field) => field.key === key),
                      ) && (
                      <button
                        className="button"
                        type="button"
                        onClick={() => {
                          update({
                            fields: [
                              ...editor.bundle.fields,
                              ...familySample.fields.slice(1),
                            ],
                            forms: [
                              ...editor.bundle.forms,
                              ...familySample.forms,
                            ],
                          });
                          setSelectedForm("health_family");
                          setPreviewAnswers({});
                          setPreviewRows({});
                        }}
                      >
                        Load synthetic family form
                      </button>
                    )}
                  <button
                    className="button"
                    type="button"
                    disabled={
                      editor.bundle.forms.some(({ key }) =>
                        sampleForms.forms.some((entry) => entry.key === key),
                      ) ||
                      editor.bundle.fields.some(
                        ({ key }) =>
                          key !== mandatoryField.key &&
                          sampleForms.fields.some((entry) => entry.key === key),
                      )
                    }
                    onClick={() => {
                      update({
                        fields: [
                          ...editor.bundle.fields,
                          ...sampleForms.fields.filter(
                            ({ key }) => key !== mandatoryField.key,
                          ),
                        ],
                        forms: [...editor.bundle.forms, ...sampleForms.forms],
                      });
                      setSelectedForm(sampleForms.forms[0]?.key ?? "");
                    }}
                  >
                    Add motor and health templates
                  </button>
                  <label>
                    New form key
                    <input
                      value={newKey}
                      onChange={(event) => setNewKey(event.target.value)}
                    />
                  </label>
                  <div className="actions">
                    <button
                      className="button"
                      type="button"
                      disabled={
                        !formKey.safeParse(newKey).success ||
                        editor.bundle.forms.some(({ key }) => key === newKey)
                      }
                      onClick={() => {
                        update({
                          ...editor.bundle,
                          forms: [
                            ...editor.bundle.forms,
                            {
                              key: newKey,
                              label: newKey,
                              retired: false,
                              steps: [
                                {
                                  label: "Details",
                                  groups: [
                                    {
                                      label: "Confirmation",
                                      fields: [{ field: mandatoryField.key }],
                                    },
                                  ],
                                },
                              ],
                            },
                          ],
                        });
                        setSelectedForm(newKey);
                        setNewKey("");
                        setPreviewAnswers({});
                      }}
                    >
                      Create form
                    </button>
                    <button
                      className="button"
                      type="button"
                      disabled={
                        !form ||
                        !formKey.safeParse(newKey).success ||
                        editor.bundle.forms.some(({ key }) => key === newKey)
                      }
                      onClick={() => {
                        if (!form) return;
                        update({
                          ...editor.bundle,
                          forms: [
                            ...editor.bundle.forms,
                            {
                              ...structuredClone(form),
                              key: newKey,
                              label: form.label + " copy",
                            },
                          ],
                        });
                        setSelectedForm(newKey);
                        setNewKey("");
                        setPreviewAnswers({});
                      }}
                    >
                      Duplicate selected form
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
          {section === "forms" &&
            !editor?.rollback &&
            form &&
            visibleBundle && (
              <>
                <section className="stack" aria-label="Live preview">
                  <h2>Live preview</h2>
                  <div className="actions">
                    <button
                      className="button"
                      type="button"
                      aria-pressed={size === "desktop"}
                      onClick={() => setSize("desktop")}
                    >
                      Desktop preview
                    </button>
                    <button
                      className="button"
                      type="button"
                      aria-pressed={size === "mobile"}
                      onClick={() => setSize("mobile")}
                    >
                      Mobile preview
                    </button>
                  </div>
                  {(form.product ||
                    visibleBundle.fields.some((field) => !!field.master)) && (
                    <div className="actions">
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            setResolvedPreview(
                              await api(
                                runtime + "/preview",
                                send({ bundle: visibleBundle, key: form.key }),
                              ),
                            );
                            setPreviewAnswers({});
                            setPreviewRows({});
                          })
                        }
                      >
                        Resolve governed preview
                      </button>
                    </div>
                  )}
                  <DynamicFormView
                    form={
                      resolvedPreview?.form.key === form.key
                        ? resolvedPreview.form
                        : form
                    }
                    fields={
                      resolvedPreview?.form.key === form.key
                        ? resolvedPreview.bundle.fields
                        : visibleBundle.fields
                    }
                    size={size}
                    values={previewAnswers}
                    groups={previewRows}
                    changeGroups={setPreviewRows}
                    documents={
                      resolvedPreview?.form.key === form.key
                        ? resolvedPreview.documents
                        : []
                    }
                    writable={(resolvedPreview?.form.key === form.key
                      ? resolvedPreview.bundle.fields
                      : visibleBundle.fields
                    ).map(({ key }) => key)}
                    change={(key, value) =>
                      setPreviewAnswers(
                        (previous) =>
                          clearInvalidSelections(
                            resolvedPreview?.form.key === form.key
                              ? resolvedPreview.bundle.fields
                              : [],
                            replaceAnswer(previous, key, value),
                          ).values,
                      )
                    }
                  />
                </section>
                {editor && (
                  <section
                    className="panel stack"
                    aria-label="Product form binding"
                  >
                    <h3>Product requirements</h3>
                    <label className="configuration-checkbox">
                      <input
                        type="checkbox"
                        checked={!!form.product}
                        onChange={(event) =>
                          updateForm({
                            ...form,
                            product: event.target.checked
                              ? { versionIds: [], channel: "employeeAssisted" }
                              : undefined,
                          })
                        }
                      />
                      Apply published product and plan requirements
                    </label>
                    {form.product && (
                      <>
                        <label>
                          Published product and plan version IDs
                          <input
                            value={form.product.versionIds.join(",")}
                            onChange={(event) =>
                              updateForm({
                                ...form,
                                product: {
                                  ...form.product!,
                                  versionIds: event.target.value
                                    .split(",")
                                    .map((value) => value.trim()),
                                },
                              })
                            }
                          />
                        </label>
                        <label>
                          Form channel
                          <select
                            value={form.product.channel}
                            onChange={(event) =>
                              updateForm({
                                ...form,
                                product: {
                                  ...form.product!,
                                  channel: event.target.value as NonNullable<
                                    DynamicForm["product"]
                                  >["channel"],
                                },
                              })
                            }
                          >
                            <option value="employeeAssisted">
                              Employee assisted
                            </option>
                            <option value="b2c">Direct</option>
                            <option value="posp">Partner</option>
                          </select>
                        </label>
                      </>
                    )}
                  </section>
                )}
                {editor && (
                  <HouseholdEditor
                    key={"groups-" + form.key}
                    form={form}
                    bundle={editor.bundle}
                    update={updateForm}
                  />
                )}
                {editor && (
                  <StructureEditor
                    key={form.key}
                    form={form}
                    bundle={editor.bundle}
                    update={(changed) =>
                      update({
                        ...editor.bundle,
                        forms: editor.bundle.forms.map((entry) =>
                          entry.key === changed.key ? changed : entry,
                        ),
                      })
                    }
                  />
                )}
              </>
            )}
          {section === "history" && !editor && (
            <div className="configuration-columns">
              <section className="panel stack configuration-history">
                <h2>Version history</h2>
                {versions.length === 0 && <p>No versions saved.</p>}
                {versions.map((version) => (
                  <button
                    type="button"
                    key={version.id}
                    className="button"
                    disabled={busy}
                    aria-pressed={selected?.id === version.id}
                    onClick={() => {
                      if (!discard()) return;
                      setSelected(version);
                      setComparison(undefined);
                      setSelection(undefined);
                      changed(false);
                    }}
                  >
                    Version {version.number} ·{" "}
                    {versionStatus(version, directory.versionId)}
                  </button>
                ))}
                {older && (
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const more = await api<Version[]>(
                          root + "/versions?before=" + versions.at(-1)?.number,
                        );
                        setVersions([...versions, ...more]);
                        setOlder(more.length === 25);
                      })
                    }
                  >
                    Load older versions
                  </button>
                )}
              </section>
              {selected && (
                <section className="panel stack">
                  <h2>Version {selected.number}</h2>
                  <p>{versionStatus(selected, directory.versionId)}</p>
                  <div className="actions">
                    {maker &&
                      selected.state === "DRAFT" &&
                      selected.makerId === userId && (
                        <button
                          className="button"
                          type="button"
                          onClick={() => edit(selected)}
                        >
                          Edit draft
                        </button>
                      )}
                    {maker && selected.state === "PUBLISHED" && (
                      <button
                        className="button"
                        type="button"
                        onClick={() => edit(selected, true)}
                      >
                        Create rollback draft
                      </button>
                    )}
                    {actions.map((name) => (
                      <button
                        className="button"
                        type="button"
                        key={name}
                        onClick={() => {
                          if (!discard()) return;
                          setSelection(name);
                          setReason("");
                          changed(false);
                        }}
                      >
                        {actionLabels[name]}
                      </button>
                    ))}
                  </div>
                  {!governor &&
                    ["SUBMITTED", "APPROVED"].includes(selected.state) && (
                      <p className="help">
                        Independent review and publication require a
                        configuration governor with{" "}
                        <Link href="/security">
                          current authenticator verification
                        </Link>
                        .
                      </p>
                    )}
                  {selection && (
                    <div className="stack">
                      <label>
                        Decision reason
                        <select
                          value={reason}
                          onChange={(event) => {
                            setReason(event.target.value);
                            changed(true);
                          }}
                        >
                          <option value="">Select a reason</option>
                          {Object.entries(configurationDecisionReasons).map(
                            ([code, label]) => (
                              <option key={code} value={code}>
                                {label}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                      <button
                        className="button primary"
                        type="button"
                        disabled={busy || !reason}
                        onClick={() => void run(action)}
                      >
                        Confirm {actionLabels[selection].toLowerCase()}
                      </button>
                    </div>
                  )}
                  <label>
                    Compare with version
                    <select
                      defaultValue=""
                      key={selected.id}
                      onChange={(event) => {
                        const previous = versions.find(
                          ({ id }) => id === event.target.value,
                        );
                        setComparison(
                          previous
                            ? {
                                before: previous.payload,
                                after: selected.payload,
                              }
                            : undefined,
                        );
                      }}
                    >
                      <option value="">Choose a version</option>
                      {versions
                        .filter(({ id }) => id !== selected.id)
                        .map((version) => (
                          <option value={version.id} key={version.id}>
                            Version {version.number}
                          </option>
                        ))}
                    </select>
                  </label>
                  {comparison && <ConfigComparison value={comparison} />}
                </section>
              )}
            </div>
          )}
          {section === "runtime" && (
            <>
              <section className="panel stack">
                <h2>Published forms</h2>
                {directory.forms.length === 0 && <p>No effective forms.</p>}
                {directory.forms.map((form) => (
                  <div className="actions" key={form.key}>
                    <span>{form.label}</span>
                    {directory.canStart && (
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() => {
                          if (!discard()) return;
                          void run(async () => {
                            openAnswer(
                              await api<Answer>(
                                runtime + "/responses",
                                send({
                                  versionId: directory.versionId,
                                  formKey: form.key,
                                }),
                              ),
                            );
                            await refresh();
                          });
                        }}
                      >
                        Start {form.label}
                      </button>
                    )}
                  </div>
                ))}
                <h3>My synthetic responses</h3>
                {directory.responses.length === 0 && <p>No saved responses.</p>}
                {directory.responses.map((response) => (
                  <button
                    className="button"
                    type="button"
                    key={response.id}
                    disabled={busy}
                    onClick={() => {
                      if (!discard()) return;
                      void run(async () =>
                        openAnswer(
                          await api<Answer>(
                            runtime + "/responses/" + response.id,
                          ),
                        ),
                      );
                    }}
                  >
                    {response.submittedAt ? "View submitted" : "Resume draft"} ·{" "}
                    {response.formKey} ·{" "}
                    {new Date(response.createdAt).toLocaleString()}
                  </button>
                ))}
              </section>
              {answer && (
                <>
                  <DynamicFormView
                    key={answer.id}
                    form={answer.form}
                    fields={answer.fields}
                    values={answers}
                    groups={rows}
                    documents={answer.documents}
                    changeGroups={
                      answer.editable
                        ? (next) => {
                            setRows(next);
                            changed(true);
                          }
                        : undefined
                    }
                    writable={answer.editable ? answer.writable : []}
                    errors={Object.fromEntries(
                      issues.map(({ field, message }) => [field, message]),
                    )}
                    change={(key, value) => {
                      setAnswers(
                        (previous) =>
                          clearInvalidSelections(
                            answer.fields,
                            replaceAnswer(previous, key, value),
                          ).values,
                      );
                      changed(true);
                    }}
                  />
                  {answer.masked.map(({ key, label }) => (
                    <p className="notice" key={key}>
                      {label} · Restricted answer
                    </p>
                  ))}
                  <section className="panel stack">
                    <p className="help">
                      Pinned version {answer.versionId} · Revision{" "}
                      {answer.revision}
                    </p>
                    <div className="actions">
                      {answer.editable && (
                        <>
                          <button
                            className="button"
                            type="button"
                            disabled={busy}
                            onClick={() => void run(() => saveAnswer(false))}
                          >
                            Save response draft
                          </button>
                          <button
                            className="button primary"
                            type="button"
                            disabled={busy}
                            onClick={() => void run(() => saveAnswer(true))}
                          >
                            Submit synthetic response
                          </button>
                        </>
                      )}
                      <button
                        className="button"
                        type="button"
                        disabled={busy || dirty}
                        onClick={() =>
                          void run(async () => {
                            setMigration(
                              await api(
                                runtime +
                                  "/responses/" +
                                  answer.id +
                                  "/migration-preview",
                              ),
                            );
                          })
                        }
                      >
                        Preview version migration
                      </button>
                      {answer.canExport && (
                        <button
                          className="button"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              const result = await api(
                                runtime + "/responses/" + answer.id + "/export",
                              );
                              setExported(JSON.stringify(result, null, 2));
                            })
                          }
                        >
                          Show allowed export
                        </button>
                      )}
                    </div>
                    {migration && (
                      <div className="stack">
                        <h3>Migration preview</h3>
                        <p>
                          {migration.targetVersionId
                            ? "Target version " + migration.targetVersionId
                            : "No newer effective version for this form."}
                        </p>
                        <ul>
                          {migration.issues.map(({ field, message }, index) => (
                            <li key={index}>
                              {field} {message}
                            </li>
                          ))}
                        </ul>
                        {migration.targetVersionId &&
                          !migration.issues.length &&
                          !dirty &&
                          maker &&
                          !answer.submittedAt && (
                            <div className="actions">
                              <button
                                type="button"
                                className="button"
                                disabled={busy}
                                onClick={() =>
                                  void run(async () => {
                                    openAnswer(
                                      await api<Answer>(
                                        runtime +
                                          "/responses/" +
                                          answer.id +
                                          "/migrate",
                                        send({
                                          expectedRevision: answer.revision,
                                          targetVersionId:
                                            migration.targetVersionId,
                                        }),
                                      ),
                                    );
                                    setMessage(
                                      "Response draft moved to the reviewed version.",
                                    );
                                  })
                                }
                              >
                                Apply version migration
                              </button>
                            </div>
                          )}
                      </div>
                    )}
                    {exported && (
                      <pre className="dynamic-export">{exported}</pre>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
