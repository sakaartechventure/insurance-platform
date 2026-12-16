"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  configurationPermissions,
  configurationDecisionReasons,
  presentationAccents,
  privacyFamily,
  type PresentationSettings,
} from "@insurance/contracts";
import type { Api, Capability } from "./workspace-api";

type Scope = "PLATFORM" | "ORGANIZATION";
type Entry = {
  id: string | null;
  scope: Scope;
  family: string;
  subject: string;
};
type Payload = Partial<PresentationSettings> & {
  notice?: string;
  retentionPolicy?: string;
};
type Version = {
  id: string;
  number: number;
  revision: number;
  makerId: string;
  reviewerId: string | null;
  digest: string;
  reason: string;
  state:
    | "DRAFT"
    | "SUBMITTED"
    | "APPROVED"
    | "REJECTED"
    | "SUPERSEDED"
    | "PUBLISHED";
  payload: Payload;
  effectiveFrom: string | null;
  expiresAt: string | null;
  activatedFrom: string | null;
  stoppedAt: string | null;
  stopAction: "disable" | "retire" | "replaced" | null;
  replacesVersionId: string | null;
  rollbackSourceId: string | null;
};
type Comparison = {
  before: Payload | null;
  after: Payload;
  effectiveFrom?: string;
};
type Detail = {
  version: Version;
  publication: Comparison | null;
  audit: {
    id: string;
    action: string;
    createdAt: string;
    actor: { email: string } | null;
    reasonCode: string | null;
    details: {
      reason?: string;
      effectiveAt?: string;
      before?: PresentationSettings;
      after?: PresentationSettings;
    };
  }[];
};
type Editor = {
  original?: Version;
  rollback?: Version;
  accent: Payload["accent"] | "";
  displayLabel: string;
  notice: string;
  retentionPolicy: string;
  showOrganizationCode: boolean;
  effectiveFrom: string;
  expiresAt: string;
  replacesVersionId: string;
  reason: string;
};

const stateLabels = {
  DRAFT: "Draft",
  SUBMITTED: "In review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SUPERSEDED: "Superseded",
  PUBLISHED: "Published",
};
const actions = {
  submit: "Submit for review",
  approve: "Approve version",
  reject: "Reject version",
  publish: "Publish version",
  retire: "Retire publication",
  disable: "Emergency disable",
};
const auditLabels: Record<string, string> = {
  "draft-saved": "Draft saved",
  "rollback-drafted": "Rollback drafted",
  superseded: "Superseded by correction",
  submit: "Submitted for review",
  approve: "Approved",
  reject: "Rejected",
  publish: "Published",
  retire: "Retired",
  disable: "Emergency disabled",
  "replacement-scheduled": "Replacement scheduled",
};
const dateTime = (value: string) => new Date(value).toLocaleString();
const toLocalInput = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(+date - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
};
const instant = (value: string) =>
  value ? new Date(value).toISOString() : null;
const json = (body: object, method = "POST"): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const failureMessage = (failure: unknown) =>
  failure instanceof Error ? failure.message : "The request failed.";
const titleCase = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

function status(version: Version) {
  if (version.state !== "PUBLISHED" || !version.activatedFrom)
    return stateLabels[version.state];
  const now = Date.now();
  if (
    version.expiresAt &&
    Date.parse(version.expiresAt) <= now &&
    (!version.stoppedAt || version.expiresAt <= version.stoppedAt)
  )
    return "Expired";
  if (version.stoppedAt && Date.parse(version.stoppedAt) <= now)
    return version.stopAction === "disable"
      ? "Disabled"
      : version.stopAction === "replaced"
        ? "Replaced"
        : "Retired";
  return Date.parse(version.activatedFrom) > now ? "Scheduled" : "Effective";
}

function Preferences({ settings }: { settings: Payload | null }) {
  if (!settings) return <p>No effective policy</p>;
  if (settings.notice !== undefined)
    return (
      <dl className="configuration-values">
        <div>
          <dt>Optional marketing notice</dt>
          <dd>{settings.notice}</dd>
        </div>
        <div>
          <dt>Retention policy reference</dt>
          <dd>{settings.retentionPolicy}</dd>
        </div>
      </dl>
    );
  return (
    <dl className="configuration-values">
      <div>
        <dt>Display label</dt>
        <dd>{settings.displayLabel || "Company name"}</dd>
      </div>
      <div>
        <dt>Accent</dt>
        <dd>{settings.accent ? titleCase(settings.accent) : "Inherited"}</dd>
      </div>
      <div>
        <dt>Show company code</dt>
        <dd>
          {settings.showOrganizationCode === undefined
            ? "Inherited"
            : settings.showOrganizationCode
              ? "Yes"
              : "No"}
        </dd>
      </div>
    </dl>
  );
}

function Compare({ comparison }: { comparison: Comparison }) {
  return (
    <section aria-label="Before and after">
      <h3>Before and after</h3>
      {comparison.effectiveFrom && (
        <p>Effective preview at {dateTime(comparison.effectiveFrom)}</p>
      )}
      <div className="configuration-compare">
        <div>
          <h4>Before</h4>
          <Preferences settings={comparison.before} />
        </div>
        <div>
          <h4>After</h4>
          <Preferences settings={comparison.after} />
        </div>
      </div>
    </section>
  );
}

export function ConfigurationWorkspace({
  api,
  company,
  capabilities,
  userId,
  current,
  onDirty,
  onPublished,
}: {
  api: Api;
  company: string;
  capabilities: Capability[];
  userId: string;
  current?: PresentationSettings;
  onDirty: (dirty: boolean) => void;
  onPublished: () => void;
}) {
  const root = `/v1/organizations/${company}/business-configuration`;
  const has = (permission: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === permission,
    );
  const canRead = has(configurationPermissions.read);
  const [formsAvailable, setFormsAvailable] = useState(false);
  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    api(`/v1/organizations/${company}/synthetic-forms`, {
      signal: controller.signal,
    })
      .then(() => {
        if (!controller.signal.aborted) setFormsAvailable(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFormsAvailable(false);
      });
    return () => controller.abort();
  }, [api, company, canRead]);
  const [directory, setDirectory] = useState<Entry[]>();
  const [scope, setScope] = useState<Scope>("ORGANIZATION");
  const [privacy, setPrivacy] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [detail, setDetail] = useState<Detail>();
  const [editor, setEditor] = useState<Editor>();
  const [comparison, setComparison] = useState<Comparison>();
  const [action, setAction] = useState<keyof typeof actions>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [reload, setReload] = useState(0);
  const entry = directory?.find(
    (item) =>
      item.scope === scope && (item.family === privacyFamily) === privacy,
  );
  const endpoint = entry && `${root}/${scope}/${entry.family}/${entry.subject}`;
  const version = detail?.version;
  const editing = scope === "PLATFORM" || has(configurationPermissions.draft);
  const governing =
    scope === "PLATFORM" || has(configurationPermissions.govern);

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    api<Entry[]>(root, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setDirectory(result);
        if (!result.some((item) => item.scope === "PLATFORM"))
          setScope("ORGANIZATION");
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failureMessage(failure));
      });
    return () => controller.abort();
  }, [api, root, canRead, capabilities, reload]);

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    api<Version[]>(endpoint + "/versions", { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return;
        setVersions(items);
        setHasMore(items.length === 25);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failureMessage(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, endpoint, reload]);

  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  function discard() {
    if (dirty && !window.confirm("Discard unsaved configuration changes?"))
      return false;
    setDirty(false);
    setEditor(undefined);
    setComparison(undefined);
    setAction(undefined);
    setReason("");
    setError("");
    setMessage("");
    return true;
  }

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await operation();
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  function openEditor(source?: Version, rollback = false) {
    if (!discard()) return;
    setEditor({
      original: rollback ? undefined : source,
      rollback: rollback ? source : undefined,
      accent: source?.payload.accent ?? (scope === "PLATFORM" ? "slate" : ""),
      displayLabel: source?.payload.displayLabel ?? "",
      notice: source?.payload.notice ?? "",
      retentionPolicy: source?.payload.retentionPolicy ?? "",
      showOrganizationCode: source?.payload.showOrganizationCode ?? false,
      effectiveFrom: rollback ? "" : toLocalInput(source?.effectiveFrom),
      expiresAt: rollback ? "" : toLocalInput(source?.expiresAt),
      replacesVersionId: rollback
        ? (versions.find((item) => status(item) === "Effective")?.id ?? "")
        : (source?.replacesVersionId ?? ""),
      reason: "",
    });
    setDirty(true);
  }

  function change(fields: Partial<Editor>) {
    setEditor((value) => value && { ...value, ...fields });
    setComparison(undefined);
    setDirty(true);
  }

  function draft(value: Editor) {
    return {
      effectiveFrom: instant(value.effectiveFrom),
      expiresAt: instant(value.expiresAt),
      replacesVersionId: value.replacesVersionId || null,
      reason: value.reason,
      payload: privacy
        ? { notice: value.notice, retentionPolicy: value.retentionPolicy }
        : {
            ...(value.accent && { accent: value.accent }),
            ...(scope === "PLATFORM"
              ? { showOrganizationCode: value.showOrganizationCode }
              : value.displayLabel.trim()
                ? { displayLabel: value.displayLabel }
                : {}),
          },
    };
  }

  async function openDetail(id: string) {
    const loaded = await api<Detail>(endpoint + "/versions/" + id);
    setDetail(loaded);
    setVersions((items) =>
      items.map((item) => (item.id === id ? loaded.version : item)),
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || !endpoint) return;
    const input = draft(editor);
    await run(async () => {
      const path = endpoint + "/versions";
      let saved: Version;
      if (editor.rollback) {
        const { effectiveFrom, expiresAt, replacesVersionId, reason } = input;
        saved = await api<Version>(
          path + "/" + editor.rollback.id + "/rollback",
          json({
            effectiveFrom,
            expiresAt,
            replacesVersionId,
            reason,
            expectedRevision: editor.rollback.revision,
          }),
        );
      } else if (editor.original) {
        saved = await api<Version>(
          path + "/" + editor.original.id,
          json(
            { ...input, expectedRevision: editor.original.revision },
            "PATCH",
          ),
        );
      } else {
        saved = await api<Version>(path, json(input));
      }
      setEditor(undefined);
      setComparison(undefined);
      setDirty(false);
      setReload((value) => value + 1);
      await openDetail(saved.id);
      setMessage(`Draft version ${saved.number} saved.`);
    });
  }

  async function transition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!version || !action || !endpoint) return;
    await run(async () => {
      await api(
        endpoint + "/versions/" + version.id + "/" + action,
        json({
          expectedRevision: version.revision,
          digest: version.digest,
          reason,
        }),
      );
      setAction(undefined);
      setReason("");
      setDirty(false);
      setComparison(undefined);
      setReload((value) => value + 1);
      if (["publish", "retire", "disable"].includes(action)) onPublished();
      await openDetail(version.id);
      setMessage("Version history updated.");
    });
  }

  const publication = detail?.publication;
  const permittedActions: (keyof typeof actions)[] = [];
  if (version && !editor) {
    if (editing && version.makerId === userId && version.state === "DRAFT")
      permittedActions.push("submit");
    if (
      governing &&
      version.makerId !== userId &&
      version.state === "SUBMITTED"
    )
      permittedActions.push("approve", "reject");
    if (
      governing &&
      version.reviewerId === userId &&
      version.state === "APPROVED"
    )
      permittedActions.push("publish");
    if (governing && status(version) === "Effective")
      permittedActions.push("retire");
    if (governing && ["Effective", "Scheduled"].includes(status(version)))
      permittedActions.push("disable");
  }

  return (
    <div className="configuration-workspace stack">
      <header>
        <h1>Business Configuration</h1>
        <p className="subtitle">
          Manage reviewed settings and their effective dates.
        </p>
      </header>
      {!canRead ? (
        <p className="notice">
          Company-wide configuration read access is required.
        </p>
      ) : (
        <>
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
          {formsAvailable && (
            <section className="panel actions">
              <Link
                className="button"
                href="/business-configuration/forms"
                onClick={() => onDirty(false)}
              >
                Forms and Custom Fields
              </Link>
              <Link
                className="button"
                href="/business-configuration/masters"
                onClick={() => onDirty(false)}
              >
                Master data
              </Link>
              <Link
                className="button"
                href="/insurance-product-requirements"
                onClick={() => onDirty(false)}
              >
                Product requirements
              </Link>
            </section>
          )}
          <section className="panel stack">
            <h2>Configuration directory</h2>
            {!directory && !error && (
              <p role="status">Loading configuration directory…</p>
            )}
            {directory && (
              <div className="actions">
                {directory.map((item) => {
                  const privacyItem = item.family === privacyFamily;
                  const selected =
                    item.scope === scope && privacyItem === privacy;
                  return (
                    <button
                      className={`button ${selected ? "primary" : ""}`}
                      key={item.scope + item.family}
                      type="button"
                      aria-pressed={selected}
                      disabled={busy}
                      onClick={() => {
                        if (selected || !discard()) return;
                        setScope(item.scope);
                        setPrivacy(privacyItem);
                        setVersions([]);
                        setLoading(true);
                        setDetail(undefined);
                      }}
                    >
                      {privacyItem
                        ? "Synthetic privacy policy"
                        : item.scope === "ORGANIZATION"
                          ? "Organization presentation"
                          : "Platform presentation defaults"}
                    </button>
                  );
                })}
              </div>
            )}
            {current && !privacy && (
              <details>
                <summary>Effective presentation for this company</summary>
                <Preferences settings={current} />
              </details>
            )}
          </section>
          {entry && (
            <div className="configuration-columns">
              <section className="panel stack configuration-history">
                <h2>Version history</h2>
                {editing && (
                  <button
                    type="button"
                    className="button primary"
                    disabled={busy}
                    onClick={() => openEditor()}
                  >
                    New draft
                  </button>
                )}
                {loading && <p role="status">Loading versions…</p>}
                {!loading && !versions.length && (
                  <p>No versions in this scope yet.</p>
                )}
                {versions.length > 0 && (
                  <ul>
                    {versions.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="button"
                          aria-pressed={version?.id === item.id}
                          disabled={busy}
                          onClick={() => {
                            if (discard()) void run(() => openDetail(item.id));
                          }}
                        >
                          <span>Version {item.number}</span>
                          <span>{status(item)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {hasMore && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const older = await api<Version[]>(
                          endpoint +
                            "/versions?before=" +
                            versions.at(-1)?.number,
                        );
                        setVersions((items) => [...items, ...older]);
                        setHasMore(older.length === 25);
                      })
                    }
                  >
                    Load earlier versions
                  </button>
                )}
              </section>
              <div className="stack">
                {editor && (
                  <section className="panel stack">
                    <h2>
                      {editor.rollback
                        ? `Roll back from version ${editor.rollback.number}`
                        : editor.original
                          ? `Correct version ${editor.original.number}`
                          : "New draft"}
                    </h2>
                    <form className="stack" onSubmit={save}>
                      <fieldset
                        disabled={busy}
                        className="stack configuration-fieldset"
                      >
                        {!editor.rollback && privacy && (
                          <>
                            <label>
                              Optional marketing notice
                              <textarea
                                required
                                minLength={10}
                                maxLength={1000}
                                value={editor.notice}
                                onChange={(event) =>
                                  change({ notice: event.target.value })
                                }
                              />
                            </label>
                            <label>
                              Retention policy reference
                              <input
                                required
                                pattern="[a-z0-9][a-z0-9\-]{2,79}"
                                value={editor.retentionPolicy}
                                onChange={(event) =>
                                  change({
                                    retentionPolicy: event.target.value,
                                  })
                                }
                              />
                            </label>
                          </>
                        )}
                        {!editor.rollback &&
                          !privacy &&
                          scope === "ORGANIZATION" && (
                            <label>
                              Display label
                              <input
                                maxLength={80}
                                value={editor.displayLabel}
                                placeholder="Use company name"
                                onChange={(event) =>
                                  change({ displayLabel: event.target.value })
                                }
                              />
                            </label>
                          )}
                        {!editor.rollback && !privacy && (
                          <label>
                            Accent
                            <select
                              value={editor.accent}
                              onChange={(event) =>
                                change({
                                  accent: event.target
                                    .value as Editor["accent"],
                                })
                              }
                            >
                              {scope === "ORGANIZATION" && (
                                <option value="">
                                  Inherit platform accent
                                </option>
                              )}
                              {presentationAccents.map((accent) => (
                                <option key={accent} value={accent}>
                                  {titleCase(accent)}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {!editor.rollback && scope === "PLATFORM" && (
                          <label className="configuration-checkbox">
                            <input
                              type="checkbox"
                              checked={editor.showOrganizationCode}
                              onChange={(event) =>
                                change({
                                  showOrganizationCode: event.target.checked,
                                })
                              }
                            />{" "}
                            Show company code
                          </label>
                        )}
                        {editor.rollback && (
                          <Preferences settings={editor.rollback.payload} />
                        )}
                        <div className="configuration-compare">
                          <label>
                            Effective time
                            <input
                              type="datetime-local"
                              step="1"
                              value={editor.effectiveFrom}
                              onChange={(event) =>
                                change({ effectiveFrom: event.target.value })
                              }
                            />
                          </label>
                          <label>
                            Expiry time
                            <input
                              type="datetime-local"
                              step="1"
                              value={editor.expiresAt}
                              onChange={(event) =>
                                change({ expiresAt: event.target.value })
                              }
                            />
                          </label>
                        </div>
                        <p className="help">
                          Times use your device’s time zone. A blank effective
                          time starts at publication. A blank expiry leaves the
                          version in effect until it is stopped or replaced.
                        </p>
                        <label>
                          Replace publication
                          <select
                            value={editor.replacesVersionId}
                            onChange={(event) =>
                              change({ replacesVersionId: event.target.value })
                            }
                          >
                            <option value="">No replacement</option>
                            {versions
                              .filter((item) => item.state === "PUBLISHED")
                              .map((item) => (
                                <option key={item.id} value={item.id}>
                                  Version {item.number} · {status(item)}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          Change reason
                          <textarea
                            required
                            minLength={3}
                            maxLength={500}
                            value={editor.reason}
                            onChange={(event) =>
                              change({ reason: event.target.value })
                            }
                          />
                        </label>
                        <div className="actions">
                          <button
                            className="button"
                            type="button"
                            onClick={() =>
                              void run(async () => {
                                setComparison(undefined);
                                setComparison(
                                  await api<Comparison>(
                                    endpoint + "/preview",
                                    json(draft(editor)),
                                  ),
                                );
                                setMessage("Validation passed.");
                              })
                            }
                          >
                            Validate and preview
                          </button>
                          <button className="button primary" type="submit">
                            Save draft
                          </button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => discard()}
                          >
                            Cancel
                          </button>
                        </div>
                      </fieldset>
                    </form>
                    {comparison && <Compare comparison={comparison} />}
                  </section>
                )}
                {!editor && version && (
                  <section className="panel stack">
                    <header className="configuration-version-heading">
                      <h2>Version {version.number}</h2>
                      <span className="badge">{status(version)}</span>
                    </header>
                    <p>{version.reason}</p>
                    <Preferences settings={version.payload} />
                    <dl className="configuration-values">
                      <div>
                        <dt>Effective from</dt>
                        <dd>
                          {version.activatedFrom || version.effectiveFrom
                            ? dateTime(
                                (version.activatedFrom ??
                                  version.effectiveFrom)!,
                              )
                            : "On publication"}
                        </dd>
                      </div>
                      <div>
                        <dt>Expiry</dt>
                        <dd>
                          {version.expiresAt
                            ? dateTime(version.expiresAt)
                            : "No expiry scheduled"}
                        </dd>
                      </div>
                      {version.stoppedAt && (
                        <div>
                          <dt>Publication ends</dt>
                          <dd>{dateTime(version.stoppedAt)}</dd>
                        </div>
                      )}
                      {version.rollbackSourceId && (
                        <div>
                          <dt>Rollback source</dt>
                          <dd>
                            <button
                              type="button"
                              className="button"
                              disabled={busy}
                              onClick={() => {
                                if (discard())
                                  void run(() =>
                                    openDetail(version.rollbackSourceId!),
                                  );
                              }}
                            >
                              View source version
                            </button>
                          </dd>
                        </div>
                      )}
                    </dl>
                    <div className="actions">
                      {editing &&
                        version.makerId === userId &&
                        !["SUPERSEDED", "PUBLISHED"].includes(
                          version.state,
                        ) && (
                          <button
                            className="button"
                            type="button"
                            disabled={busy}
                            onClick={() => openEditor(version)}
                          >
                            Correct draft
                          </button>
                        )}
                      {editing && version.state === "PUBLISHED" && (
                        <button
                          className="button"
                          type="button"
                          disabled={busy}
                          onClick={() => openEditor(version, true)}
                        >
                          Create rollback draft
                        </button>
                      )}
                      {["DRAFT", "SUBMITTED", "APPROVED"].includes(
                        version.state,
                      ) && (
                        <button
                          className="button"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              setComparison(undefined);
                              const {
                                effectiveFrom,
                                expiresAt,
                                replacesVersionId,
                                reason,
                                payload,
                              } = version;
                              setComparison(
                                await api<Comparison>(
                                  endpoint + "/preview",
                                  json({
                                    effectiveFrom,
                                    expiresAt,
                                    replacesVersionId,
                                    reason,
                                    payload,
                                  }),
                                ),
                              );
                              setMessage("Validation passed.");
                            })
                          }
                        >
                          Preview version
                        </button>
                      )}
                      {permittedActions.map((name) => (
                        <button
                          key={name}
                          className="button"
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (discard()) setAction(name);
                          }}
                        >
                          {actions[name]}
                        </button>
                      ))}
                    </div>
                    {scope === "ORGANIZATION" &&
                      !governing &&
                      ["SUBMITTED", "APPROVED"].includes(version.state) && (
                        <p className="help">
                          Review and publication require a configuration
                          governor with current{" "}
                          <Link href="/security">
                            authenticator verification
                          </Link>
                          .
                        </p>
                      )}
                    {action && (
                      <form className="stack" onSubmit={transition}>
                        <label>
                          {actions[action]} reason
                          <select
                            required
                            value={reason}
                            onChange={(event) => {
                              setReason(event.target.value);
                              setDirty(true);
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
                        {action === "disable" && (
                          <p className="help">
                            This version will immediately stop applying or be
                            canceled if scheduled.
                          </p>
                        )}
                        <div className="actions">
                          <button
                            className="button primary"
                            disabled={busy}
                            type="submit"
                          >
                            Confirm {actions[action].toLowerCase()}
                          </button>
                          <button
                            className="button"
                            type="button"
                            disabled={busy}
                            onClick={() => discard()}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                    {comparison && <Compare comparison={comparison} />}
                    {publication?.before && publication.after && (
                      <Compare
                        comparison={{
                          before: publication.before,
                          after: publication.after,
                        }}
                      />
                    )}
                    <details open>
                      <summary>Audit history</summary>
                      <ol className="configuration-audit">
                        {detail.audit.map((event) => (
                          <li key={event.id}>
                            <strong>
                              {auditLabels[
                                event.action.slice("configuration.".length)
                              ] ?? event.action}
                            </strong>
                            <div>
                              {dateTime(event.createdAt)} ·{" "}
                              {event.actor?.email ?? "Former account"}
                            </div>
                            {event.reasonCode &&
                              Object.hasOwn(
                                configurationDecisionReasons,
                                event.reasonCode,
                              ) && (
                                <p>
                                  {
                                    configurationDecisionReasons[
                                      event.reasonCode as keyof typeof configurationDecisionReasons
                                    ]
                                  }
                                </p>
                              )}
                            {event.details.effectiveAt && (
                              <div>
                                Effective {dateTime(event.details.effectiveAt)}
                              </div>
                            )}
                          </li>
                        ))}
                      </ol>
                    </details>
                  </section>
                )}
                {!version && !editor && (
                  <p className="panel">
                    Select a version to see its settings, review status and
                    audit history.
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
