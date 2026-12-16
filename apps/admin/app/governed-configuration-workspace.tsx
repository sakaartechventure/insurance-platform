"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  configurationDecisionReasons,
  configurationPermissions,
  formKey,
  crmOperationsFamily,
  crmOperationsSubject,
  crmAutomation,
  crmAutomationFamily,
  crmAutomationSubject,
  type CrmAutomation,
  type CrmOperations,
  insurerPermissions,
  masterFamily,
  productRulesFamily,
  type MasterDirectory,
  type MasterItem,
  type ProductRequirements,
} from "@insurance/contracts";
import {
  instant,
  localTime,
  MasterDataEditor,
  masterSamples,
} from "./master-data-editor";
import {
  ProductRuleEditor,
  type DocumentDirectory,
} from "./product-rule-editor";
import { CrmOperationsEditor } from "./crm-operations-editor";
import type { Api, Capability } from "./workspace-api";

type Scope = "PLATFORM" | "ORGANIZATION";
type Payload =
  MasterDirectory | ProductRequirements | CrmOperations | CrmAutomation;
type Entry = {
  subject: string;
  scope: Scope;
  active: string | null;
  label?: string;
};
type Version = {
  id: string;
  number: number;
  state: string;
  payload: Payload;
  digest: string;
  revision: number;
  reason: string;
  makerId: string;
  reviewerId: string | null;
  stopAction: string | null;
  stoppedAt: string | null;
  activatedFrom: string | null;
  effectiveFrom: string | null;
  expiresAt: string | null;
  replacesVersionId: string | null;
};
type Detail = {
  version: Version;
  audit: {
    id: string;
    action: string;
    reasonCode: string;
    createdAt: string;
  }[];
};
type Directory = {
  canManagePlatform: boolean;
  entries: Entry[];
  units?: { id: string; name: string }[];
  roles?: { id: string; name: string }[];
};
type Catalog = {
  id: string;
  name: string;
  code: string;
  plans: { id: string; name: string; active: boolean }[];
};
type MasterPage = {
  total: number;
  versionIds: string[];
  items: (MasterItem & { status: string })[];
};
type Draft = {
  payload: Payload;
  source?: Version;
  rollback?: boolean;
  from: string;
  until: string;
  replace: string;
  reason: string;
};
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

export function GovernedConfigurationWorkspace({
  api,
  company,
  capabilities,
  userId,
  onDirty,
  kind,
}: {
  api: Api;
  company: string;
  capabilities: Capability[];
  userId: string;
  onDirty: (dirty: boolean) => void;
  kind: "master" | "product" | "operations" | "automation";
}) {
  const master = kind === "master";
  const automation = kind === "automation";
  const operations = kind === "operations" || automation;
  const family = automation
    ? crmAutomationFamily
    : operations
      ? crmOperationsFamily
      : master
        ? masterFamily
        : productRulesFamily;
  const root = `/v1/organizations/${company}/business-configuration`;
  const endpoint =
    root +
    (automation
      ? "/crm-automation"
      : operations
        ? "/crm-operations"
        : master
          ? "/masters"
          : "/product-rules");
  const [directory, setDirectory] = useState<Directory>();
  const [scope, setScope] = useState<Scope>("ORGANIZATION");
  const [subject, setSubject] = useState(
    automation ? crmAutomationSubject : operations ? crmOperationsSubject : "",
  );
  const [namespace, setNamespace] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [detail, setDetail] = useState<Detail>();
  const [draft, setDraft] = useState<Draft>();
  const [automationText, setAutomationText] = useState("");
  const [executions, setExecutions] = useState<
    {
      id: string;
      type: string;
      status: string;
      correlationId: string;
      attempts: number;
      recoveryCount: number;
      createdAt: string;
      failureCode: string | null;
    }[]
  >();
  const [action, setAction] = useState<Action>();
  const [decision, setDecision] = useState("");
  const [comparison, setComparison] = useState<{
    effectiveFrom: string;
    before: Payload | null;
    after: Payload;
  }>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [parent, setParent] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MasterPage>();
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalog, setCatalog] = useState<Catalog[]>([]);
  const [product, setProduct] = useState<Catalog>();
  const [plan, setPlan] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentDirectory>();
  const has = (code: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === code,
    );
  const catalogRead = has(insurerPermissions.read);
  const authorized = scope !== "PLATFORM" || !!directory?.canManagePlatform;
  const maker =
    authorized && (scope === "PLATFORM" || has(configurationPermissions.draft));
  const governor =
    authorized &&
    (scope === "PLATFORM" || has(configurationPermissions.govern));
  const selected = detail?.version;
  const active = directory?.entries.find(
    (entry) => entry.subject === subject && entry.scope === scope,
  )?.active;
  const versionPath = `${root}/${scope}/${family}/${subject}/versions`;

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    api<Directory>(endpoint, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setDirectory(result);
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [api, endpoint, revision]);

  useEffect(() => {
    if (!subject || !authorized) return;
    const controller = new AbortController();
    api<Version[]>(versionPath, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setVersions(result);
          setHasOlder(result.length === 25);
        }
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [api, subject, authorized, versionPath, revision]);

  useEffect(() => {
    if (!master || !subject) return;
    const controller = new AbortController();
    const query = new URLSearchParams({
      search,
      status,
      page: String(page),
      size: "10",
    });
    if (parent) query.set("parent", parent === "root" ? "" : parent);
    api<MasterPage>(endpoint + "/" + subject + "?" + query, {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setItems(result);
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [
    api,
    master,
    operations,
    subject,
    endpoint,
    search,
    status,
    page,
    parent,
    revision,
  ]);

  useEffect(() => {
    if (master || operations) return;
    const controller = new AbortController();
    api<DocumentDirectory>(
      root +
        "/masters/document_types?status=active&size=50" +
        (scope === "PLATFORM" ? "&scope=PLATFORM" : ""),
      { signal: controller.signal },
    )
      .then((result) => {
        if (!controller.signal.aborted) setDocuments(result);
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [api, master, operations, root, revision, scope]);
  useEffect(() => () => onDirty(false), [onDirty]);

  function reset(nextSubject: string, nextScope: Scope) {
    setSubject(nextSubject);
    setScope(nextScope);
    setVersions([]);
    setHasOlder(false);
    setDetail(undefined);
    setDraft(undefined);
    setComparison(undefined);
    setAction(undefined);
    setItems(undefined);
    setParent("");
    setPage(1);
    setError("");
    setMessage("");
    onDirty(false);
  }
  function select(nextSubject: string, nextScope = scope) {
    if (nextSubject === subject && nextScope === scope) return;
    if (
      (draft || action) &&
      !window.confirm("Discard unsaved configuration changes?")
    )
      return;
    reset(nextSubject, nextScope);
  }
  function edit(source?: Version, rollback = false, seed?: Version) {
    if (
      operations &&
      !source &&
      !seed &&
      active &&
      !versions.some(({ id }) => id === active)
    ) {
      void run(async () => {
        const current = await api<Detail>(versionPath + "/" + active);
        edit(undefined, false, current.version);
      });
      return;
    }
    const base =
      source ??
      seed ??
      versions.find(({ id }) => id === active) ??
      versions.find(({ state }) => state === "PUBLISHED");
    if (!operations && !master && !base && !product) return;
    const payload = base
      ? structuredClone(base.payload)
      : automation
        ? {
            enabled: false,
            failureQueue: "",
            routing: [],
            calendars: [],
            policies: [],
            rules: [],
            templates: [],
          }
        : operations
          ? {
              approvals: [],
              queues: [],
              enquiryCorrection: null,
              exceptions: [],
            }
          : master
            ? {
                label: masterSamples[subject]?.label ?? subject,
                description: "",
                items: [],
              }
            : {
                productId: product!.id,
                planId: plan,
                allowOrganizationExtensions: false,
                channels: ["employeeAssisted" as const],
                fields: [],
                questions: [],
                documents: [],
              };
    setDraft({
      payload,
      source,
      rollback,
      reason: source && !rollback ? source.reason : "",
      from: localTime(source && !rollback ? source.effectiveFrom : null),
      until: localTime(source && !rollback ? source.expiresAt : null),
      replace:
        source && !rollback ? (source.replacesVersionId ?? "") : (active ?? ""),
    });
    if (automation) setAutomationText(JSON.stringify(payload, null, 2));
    setAction(undefined);
    setComparison(undefined);
    onDirty(true);
  }
  function editDraft(patch: Partial<Draft>) {
    setDraft((value) => value && { ...value, ...patch });
    setComparison(undefined);
  }
  function requestBody(value: Draft) {
    if (automation && !value.rollback) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(automationText);
      } catch {
        throw new Error("Enter valid JSON in the automation configuration.");
      }
      const result = crmAutomation.safeParse(parsed);
      if (!result.success) {
        const issue = result.error.issues[0];
        throw new Error(
          [issue?.path.join("."), issue?.message].filter(Boolean).join(" · "),
        );
      }
      value = { ...value, payload: result.data };
    }
    return {
      payload: value.payload,
      reason: value.reason,
      effectiveFrom: instant(value.from),
      expiresAt: instant(value.until),
      replacesVersionId: value.replace || null,
    };
  }
  async function open(id: string) {
    setDetail(await api<Detail>(versionPath + "/" + id));
    setDraft(undefined);
    setAction(undefined);
    setComparison(undefined);
    onDirty(false);
  }
  const actions: Action[] = [];
  if (selected && !draft) {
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
    if (governor && active === selected.id) actions.push("retire", "disable");
    else if (
      governor &&
      selected.state === "PUBLISHED" &&
      !selected.stoppedAt &&
      Date.parse(selected.activatedFrom ?? "") > Date.now()
    )
      actions.push("disable");
  }
  const entries = directory?.entries ?? [];
  const namespaces = new Set([
    ...Object.keys(masterSamples),
    ...entries.map(({ subject }) => subject),
    ...(subject ? [subject] : []),
  ]);
  const published = new Set(
    versions
      .filter(({ state }) => state === "PUBLISHED")
      .flatMap(({ payload }) =>
        "items" in payload ? payload.items.map(({ id }) => id) : [],
      ),
  );
  return (
    <div className="configuration-workspace dynamic-forms-workspace stack">
      <header className="stack">
        <div className="actions">
          <Link href="/business-configuration">Business Configuration</Link>
          {operations ? null : master ? (
            <Link href="/business-configuration/forms">
              Forms and Custom Fields
            </Link>
          ) : (
            <Link href="/insurance-products">Insurance products</Link>
          )}
        </div>
        <h1>
          {automation
            ? "Business automation"
            : operations
              ? "Approvals and work queues"
              : master
                ? "Master data"
                : "Product requirements"}
        </h1>
        <p className="subtitle">
          Local synthetic configuration. Use fictional values and references.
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
      {directory && (
        <>
          <section
            className="panel stack"
            aria-label={
              automation
                ? "Business automation configuration"
                : operations
                  ? "CRM operations configuration"
                  : master
                    ? "Master data directory"
                    : "Product requirement directory"
            }
          >
            <h2>
              {automation
                ? "Business automation configuration"
                : operations
                  ? "CRM operations configuration"
                  : master
                    ? "Master directories"
                    : "Product and plan selection"}
            </h2>
            {!operations && (
              <>
                <label>
                  Configuration scope
                  <select
                    value={scope}
                    disabled={busy}
                    onChange={(event) =>
                      select(subject, event.target.value as Scope)
                    }
                  >
                    <option value="ORGANIZATION">Organization</option>
                    {directory.canManagePlatform && (
                      <option value="PLATFORM">Platform</option>
                    )}
                  </select>
                </label>
                {master ? (
                  <>
                    <label>
                      Master namespace
                      <select
                        value={subject}
                        disabled={busy}
                        onChange={(event) => select(event.target.value)}
                      >
                        <option value="">Choose a directory</option>
                        {[...namespaces].sort().map((key) => (
                          <option key={key} value={key}>
                            {entries.find(
                              (entry) =>
                                entry.subject === key && entry.scope === scope,
                            )?.label ??
                              masterSamples[key]?.label ??
                              key}
                          </option>
                        ))}
                      </select>
                    </label>
                    {maker && (
                      <div className="actions">
                        <label>
                          New namespace
                          <input
                            value={namespace}
                            onChange={(event) =>
                              setNamespace(event.target.value)
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="button"
                          disabled={
                            busy || !formKey.safeParse(namespace).success
                          }
                          onClick={() => select(namespace)}
                        >
                          Choose new namespace
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {catalogRead && (
                      <div className="actions">
                        <label>
                          Filter catalog
                          <input
                            type="search"
                            value={catalogSearch}
                            onChange={(event) =>
                              setCatalogSearch(event.target.value)
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              setCatalog(
                                await api<Catalog[]>(
                                  endpoint +
                                    "/catalog?" +
                                    new URLSearchParams({
                                      search: catalogSearch,
                                    }),
                                ),
                              );
                            })
                          }
                        >
                          Search catalog
                        </button>
                      </div>
                    )}
                    {catalog.length > 0 && (
                      <label>
                        Catalog product
                        <select
                          value={product?.id ?? ""}
                          disabled={busy || !!draft}
                          onChange={(event) => {
                            const found = catalog.find(
                              ({ id }) => id === event.target.value,
                            );
                            setProduct(found);
                            setPlan(null);
                            select(found?.id ?? "");
                          }}
                        >
                          <option value="">Choose a product</option>
                          {catalog.map(({ id, name, code }) => (
                            <option key={id} value={id}>
                              {name} ({code})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {product?.plans.length ? (
                      <label>
                        Catalog plan
                        <select
                          disabled={busy || !!draft}
                          value={plan ?? ""}
                          onChange={(event) => {
                            const next = event.target.value || null;
                            setPlan(next);
                            select(next ?? product.id);
                          }}
                        >
                          <option value="">Product baseline</option>
                          {product.plans.map(({ id, name, active }) => (
                            <option key={id} value={id} disabled={!active}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {entries.length > 0 && (
                      <label>
                        Existing product or plan configuration
                        <select
                          value={subject}
                          disabled={busy || !!draft}
                          onChange={(event) => {
                            setProduct(undefined);
                            setPlan(null);
                            select(event.target.value);
                          }}
                        >
                          <option value="">
                            Choose a configured catalog ID
                          </option>
                          {[
                            ...new Set(entries.map(({ subject }) => subject)),
                          ].map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
              </>
            )}
            {subject && (
              <p className="help">
                Configuration key <code>{subject}</code>
              </p>
            )}
            {subject &&
              maker &&
              !draft &&
              (operations ||
                master ||
                product ||
                versions.some(({ state }) => state === "PUBLISHED")) && (
                <div className="actions">
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() => edit()}
                  >
                    {automation
                      ? "New automation draft"
                      : operations
                        ? "New operations draft"
                        : master
                          ? "New master draft"
                          : "New product requirements draft"}
                  </button>
                </div>
              )}
          </section>
          {automation && (
            <section className="panel stack" aria-label="Automation executions">
              <h2>Execution history</h2>
              <div className="actions">
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setExecutions(
                        await api<typeof executions>(endpoint + "/executions"),
                      );
                    })
                  }
                >
                  Load recent executions
                </button>
              </div>
              {executions?.length === 0 && <p>No automation executions.</p>}
              {executions?.map((item) => (
                <div className="stack" key={item.id}>
                  <strong>
                    {item.type.replaceAll("_", " ")} · {item.status}
                  </strong>
                  <span>
                    {new Date(item.createdAt).toLocaleString()} ·{" "}
                    {item.attempts} failed attempts · {item.recoveryCount}{" "}
                    replays
                  </span>
                  {item.failureCode && (
                    <span>{item.failureCode.replaceAll("_", " ")}</span>
                  )}
                  <span>
                    Correlation{" "}
                    <code style={{ overflowWrap: "anywhere" }}>
                      {item.correlationId}
                    </code>
                  </span>
                </div>
              ))}
            </section>
          )}
          {master && subject && (
            <section
              className="panel stack"
              aria-label="Published master values"
            >
              <h2>Published values</h2>
              <div className="configuration-compare">
                <label>
                  Search master values
                  <input
                    type="search"
                    maxLength={100}
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(1);
                    }}
                  />
                </label>
                <label>
                  Value status
                  <select
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All statuses</option>
                    <option value="active">Active</option>
                    <option value="retired">Retired</option>
                    <option value="unavailable">
                      Outside effective window or inactive parent
                    </option>
                  </select>
                </label>
                <label>
                  Parent filter
                  <input
                    placeholder="Parent ID or root"
                    value={parent}
                    onChange={(event) => {
                      setParent(event.target.value);
                      setPage(1);
                    }}
                  />
                </label>
              </div>
              {items && (
                <>
                  {items.versionIds.length > 0 && (
                    <p className="help">
                      Effective version IDs {items.versionIds.join(", ")}
                    </p>
                  )}
                  {items.items.length ? (
                    <ul>
                      {items.items.map((item) => (
                        <li key={item.id}>
                          <strong>{item.label}</strong> · {item.code} ·{" "}
                          {item.status}
                          {item.parentId && <> · Parent {item.parentId}</>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No published values match.</p>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      className="button"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous page
                    </button>
                    <span>
                      Page {page} · {items.total} values
                    </span>
                    <button
                      type="button"
                      className="button"
                      disabled={page * 10 >= items.total}
                      onClick={() => setPage(page + 1)}
                    >
                      Next page
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
          {draft && (
            <>
              <section className="panel stack" aria-label="Configuration draft">
                <h2>
                  {draft.rollback
                    ? "Forward rollback draft"
                    : "Publication settings"}
                </h2>
                <label>
                  Change reason
                  <input
                    value={draft.reason}
                    maxLength={500}
                    onChange={(event) =>
                      editDraft({ reason: event.target.value })
                    }
                  />
                </label>
                <div className="configuration-compare">
                  <label>
                    Effective from
                    <input
                      type="datetime-local"
                      step="1"
                      value={draft.from}
                      onChange={(event) =>
                        editDraft({ from: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Expires at
                    <input
                      type="datetime-local"
                      step="1"
                      value={draft.until}
                      onChange={(event) =>
                        editDraft({ until: event.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  Replace publication
                  <select
                    value={draft.replace}
                    onChange={(event) =>
                      editDraft({ replace: event.target.value })
                    }
                  >
                    <option value="">None</option>
                    {versions
                      .filter(({ state }) => state === "PUBLISHED")
                      .map(({ id, number }) => (
                        <option key={id} value={id}>
                          Version {number}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="actions">
                  {!draft.rollback && (
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          setComparison(
                            await api(
                              versionPath.replace(/\/versions$/, "/preview"),
                              send(requestBody(draft)),
                            ),
                          );
                          setMessage("Draft validated.");
                        })
                      }
                    >
                      Validate and preview
                    </button>
                  )}
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const body = requestBody(draft);
                        const { payload, ...window } = body;
                        const source = draft.source;
                        const result =
                          draft.rollback && source
                            ? await api<Version>(
                                versionPath + "/" + source.id + "/rollback",
                                send({
                                  ...window,
                                  expectedRevision: source.revision,
                                }),
                              )
                            : source
                              ? await api<Version>(
                                  versionPath + "/" + source.id,
                                  send(
                                    {
                                      ...body,
                                      expectedRevision: source.revision,
                                    },
                                    "PATCH",
                                  ),
                                )
                              : await api<Version>(
                                  versionPath,
                                  send({ ...window, payload }),
                                );
                        await open(result.id);
                        setRevision((value) => value + 1);
                        setMessage("Draft version saved.");
                      })
                    }
                  >
                    Save configuration draft
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      setDraft(undefined);
                      setComparison(undefined);
                      onDirty(false);
                    }}
                  >
                    Close editor
                  </button>
                </div>
              </section>
              {!draft.rollback &&
                ("enabled" in draft.payload ? (
                  <section className="panel stack">
                    <h2>Rule definitions</h2>
                    <p className="help">
                      Define routing, business calendars, SLA policies, event
                      rules and internal notification templates. Validate before
                      submitting for independent publication.
                    </p>
                    <label>
                      Automation configuration JSON
                      <textarea
                        value={automationText}
                        rows={18}
                        spellCheck={false}
                        onChange={(event) => {
                          const value = event.target.value;
                          setAutomationText(value);
                          onDirty(true);
                        }}
                      />
                    </label>
                  </section>
                ) : "approvals" in draft.payload ? (
                  <CrmOperationsEditor
                    value={draft.payload}
                    units={directory.units ?? []}
                    roles={directory.roles ?? []}
                    update={(payload) => editDraft({ payload })}
                  />
                ) : "items" in draft.payload ? (
                  <MasterDataEditor
                    subject={subject}
                    directory={draft.payload}
                    published={published}
                    update={(payload) => editDraft({ payload })}
                  />
                ) : (
                  <ProductRuleEditor
                    rules={draft.payload}
                    documents={documents}
                    platform={scope === "PLATFORM"}
                    update={(payload) => editDraft({ payload })}
                  />
                ))}
            </>
          )}
          {comparison && (
            <section className="panel stack" aria-label="Configuration preview">
              <h2>Validated comparison</h2>
              <p>
                Effective {new Date(comparison.effectiveFrom).toLocaleString()}
              </p>
              <div className="configuration-compare">
                <div>
                  <h3>Before</h3>
                  <pre className="dynamic-export">
                    {JSON.stringify(comparison.before, null, 2)}
                  </pre>
                </div>
                <div>
                  <h3>After</h3>
                  <pre className="dynamic-export">
                    {JSON.stringify(comparison.after, null, 2)}
                  </pre>
                </div>
              </div>
            </section>
          )}
          {subject && authorized && (
            <section
              className="panel stack"
              aria-label="Configuration version history"
            >
              <h2>Versions and approval</h2>
              {versions.length ? (
                <div className="actions">
                  {versions.map((version) => (
                    <button
                      type="button"
                      className="button"
                      aria-pressed={selected?.id === version.id}
                      disabled={busy || !!draft}
                      key={version.id}
                      onClick={() => void run(() => open(version.id))}
                    >
                      Version {version.number} ·{" "}
                      {version.id === active
                        ? "Effective"
                        : (version.stopAction ?? version.state.toLowerCase())}
                    </button>
                  ))}
                </div>
              ) : (
                <p>No versions in this scope.</p>
              )}
              {hasOlder && (
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const older = await api<Version[]>(
                          versionPath + "?before=" + versions.at(-1)!.number,
                        );
                        setVersions((value) => [...value, ...older]);
                        setHasOlder(older.length === 25);
                      })
                    }
                  >
                    Load older versions
                  </button>
                </div>
              )}
              {selected && !draft && (
                <>
                  <p className="help">
                    Version ID <code>{selected.id}</code> · Revision{" "}
                    {selected.revision}
                  </p>
                  <details>
                    <summary>Reviewed configuration</summary>
                    <pre className="dynamic-export">
                      {JSON.stringify(selected.payload, null, 2)}
                    </pre>
                  </details>
                  <details>
                    <summary>Audit evidence</summary>
                    <ul>
                      {detail.audit.map((event) => (
                        <li key={event.id}>
                          {event.action.replace("configuration.", "")} ·{" "}
                          {event.reasonCode} ·{" "}
                          {new Date(event.createdAt).toLocaleString()}
                        </li>
                      ))}
                    </ul>
                  </details>
                  <div className="actions">
                    {maker &&
                      selected.makerId === userId &&
                      !["PUBLISHED", "SUPERSEDED"].includes(selected.state) && (
                        <button
                          type="button"
                          className="button"
                          onClick={() => edit(selected)}
                        >
                          Correct draft version
                        </button>
                      )}
                    {maker && selected.state === "PUBLISHED" && (
                      <button
                        type="button"
                        className="button"
                        onClick={() => edit(selected, true)}
                      >
                        Draft forward rollback
                      </button>
                    )}
                    {actions.map((key) => (
                      <button
                        type="button"
                        className="button"
                        key={key}
                        disabled={busy}
                        onClick={() => {
                          setAction(key);
                          setDecision("");
                          onDirty(true);
                        }}
                      >
                        {actionLabels[key]}
                      </button>
                    ))}
                  </div>
                  {action && (
                    <div className="stack">
                      <label>
                        Decision reason
                        <select
                          value={decision}
                          onChange={(event) => setDecision(event.target.value)}
                        >
                          <option value="">Choose a reason</option>
                          {Object.entries(configurationDecisionReasons).map(
                            ([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                      <div className="actions">
                        <button
                          type="button"
                          className="button primary"
                          disabled={busy || !decision}
                          onClick={() =>
                            void run(async () => {
                              await api(
                                versionPath + "/" + selected.id + "/" + action,
                                send({
                                  digest: selected.digest,
                                  expectedRevision: selected.revision,
                                  reason: decision,
                                }),
                              );
                              await open(selected.id);
                              setRevision((value) => value + 1);
                              setMessage("Version history updated.");
                            })
                          }
                        >
                          Confirm {actionLabels[action].toLowerCase()}
                        </button>
                        <button
                          type="button"
                          className="button"
                          onClick={() => {
                            setAction(undefined);
                            onDirty(false);
                          }}
                        >
                          Cancel decision
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
