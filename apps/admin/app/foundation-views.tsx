"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  documentUploadLimit,
  foundationPermissions as permissions,
} from "@insurance/contracts";
import type { Api, Capability } from "./workspace-api";

type PrivacyState = {
  contact: string;
  notice: { versionId: string; text: string } | null;
  evidence: { decision: "GRANTED" | "WITHDRAWN"; recordedAt: string } | null;
  marketingAllowed: boolean;
};
type Version = {
  id: string;
  number: number;
  size: number;
  status: keyof typeof scanLabels;
};
type Document = {
  id: string;
  createdAt: string;
  held: boolean;
  latest: Version;
};
type Page<T, C = string> = { items: T[]; next: C | null };
type DocumentHistory = Page<Version, number> & {
  id: string;
  held: boolean;
  retention: { policy: string; versionId: string } | null;
  deletionEligible: boolean;
};
type AuditEvent = {
  id: string;
  createdAt: string;
  action: string;
  actorId: string | null;
  targetId: string | null;
  correlationId: string | null;
  reasonCode: string | null;
};
const scanLabels = {
  UPLOAD_PENDING: "Upload pending recovery",
  UPLOAD_MISSING: "Upload missing",
  QUARANTINED: "Quarantined",
  CLEAN: "Clean scan recorded",
  REJECTED: "Rejected",
};
const json = (body: object, method = "POST"): RequestInit => ({
  method,
  body: JSON.stringify(body),
});
const date = (value: string) => new Date(value).toLocaleString();
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Request failed";

function Feedback({ error, message }: { error: string; message?: string }) {
  return (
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
    </>
  );
}

function useLoad<T>(api: Api, url: string) {
  const [result, setResult] = useState<T>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<T>(url, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult(data);
          setError("");
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [api, url, revision]);
  return { result, error, reload: () => setRevision((value) => value + 1) };
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function run(operation: () => Promise<void>, success = "") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await operation();
      setMessage(success);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, message };
}

type SectionProps = {
  api: Api;
  root: string;
  has: (permission: string) => boolean;
};

function Privacy({ api, root, has }: SectionProps) {
  const path = root + "/privacy";
  const state = useLoad<PrivacyState>(api, path);
  const action = useAction();
  const data = state.result;
  const consent = (decision: "GRANTED" | "WITHDRAWN") =>
    action.run(async () => {
      await api(
        path + "/consent",
        json(
          decision === "GRANTED"
            ? { decision, noticeVersionId: data?.notice?.versionId }
            : { decision },
        ),
      );
      state.reload();
    }, "Preference saved.");
  return (
    <section className="panel stack">
      <h2>Privacy preference</h2>
      <Feedback error={action.error || state.error} message={action.message} />
      {!data && !state.error && (
        <p role="status">Loading privacy preference…</p>
      )}
      {data && (
        <>
          <dl className="configuration-values">
            <div>
              <dt>Synthetic contact</dt>
              <dd>{data.contact}</dd>
            </div>
            <div>
              <dt>Optional marketing</dt>
              <dd>{data.marketingAllowed ? "Allowed" : "Suppressed"}</dd>
            </div>
            {data.evidence && (
              <div>
                <dt>Latest decision</dt>
                <dd>
                  {data.evidence.decision === "GRANTED"
                    ? "Granted"
                    : "Withdrawn"}{" "}
                  · {date(data.evidence.recordedAt)}
                </dd>
              </div>
            )}
          </dl>
          {data.notice ? (
            <div className="stack">
              <h3>Effective marketing notice</h3>
              <p>{data.notice.text}</p>
            </div>
          ) : (
            <p className="notice">
              Publish a synthetic privacy policy in Business Configuration to
              record opt-in.
            </p>
          )}
          {has(permissions.privacyWrite) && (
            <div className="actions">
              {data.notice && !data.marketingAllowed && (
                <button
                  className="button primary"
                  disabled={action.busy}
                  onClick={() => void consent("GRANTED")}
                >
                  Record opt-in
                </button>
              )}
              {data.evidence?.decision === "GRANTED" && (
                <button
                  className="button"
                  disabled={action.busy}
                  onClick={() => void consent("WITHDRAWN")}
                >
                  Withdraw opt-in
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Upload({
  api,
  path,
  onUpload,
  label,
  fileLabel,
}: {
  api: Api;
  path: string;
  onUpload: (id: string) => void;
  label: string;
  fileLabel: string;
}) {
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("document");
    void action.run(async () => {
      if (!(file instanceof File) || !file.size)
        throw new Error("Choose a synthetic TXT file.");
      if (file.size > documentUploadLimit)
        throw new Error("Choose a TXT file up to 16 KiB.");
      if (
        file.type !== "text/plain" ||
        !file.name.toLowerCase().endsWith(".txt")
      )
        throw new Error("Choose a TXT file.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { documentId } = await api<{ documentId: string }>(
        path,
        json({
          filename: file.name,
          mime: file.type,
          body: btoa(String.fromCharCode(...bytes)),
        }),
      );
      form.reset();
      onUpload(documentId);
    }, "Upload quarantined pending a trusted scan.");
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Feedback error={action.error} message={action.message} />
      <label>
        {fileLabel}
        <input
          name="document"
          type="file"
          accept=".txt,text/plain"
          required
          disabled={action.busy}
        />
      </label>
      <div className="actions">
        <button className="button primary" disabled={action.busy}>
          {label}
        </button>
      </div>
    </form>
  );
}

function DocumentDetail({
  api,
  path,
  has,
  refresh,
}: {
  api: Api;
  path: string;
  has: SectionProps["has"];
  refresh: () => void;
}) {
  const [before, setBefore] = useState<number>();
  const state = useLoad<DocumentHistory>(
    api,
    path + (before ? "?before=" + before : ""),
  );
  const action = useAction();
  const detail = state.result;
  function updated() {
    setBefore(undefined);
    state.reload();
    refresh();
  }
  const hold = () =>
    action.run(async () => {
      const held = !detail?.held;
      await api(
        path + "/hold",
        json(
          {
            held,
            reason: held ? "PRESERVATION_REQUEST" : "PRESERVATION_RELEASE",
          },
          "PATCH",
        ),
      );
      updated();
    }, "Legal hold updated.");
  const recover = (version: Version) =>
    action.run(async () => {
      await api(path + "/versions/" + version.id + "/recover", json({}));
      updated();
    }, "Upload recovery completed.");
  const download = (version: Version) =>
    action.run(async () => {
      const versionPath = path + "/versions/" + version.id;
      const { token } = await api<{ token: string }>(
        versionPath + "/authorize",
        json({}),
      );
      const file = await api<{ body: string; filename: string }>(
        versionPath + "/download",
        json({ token }),
      );
      const bytes = Uint8Array.from(atob(file.body), (character) =>
        character.charCodeAt(0),
      );
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/octet-stream" }),
      );
      const link = window.document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  return (
    <section className="panel stack">
      <h3>Document versions</h3>
      <Feedback error={action.error || state.error} message={action.message} />
      {!detail && !state.error && (
        <p role="status">Loading document versions…</p>
      )}
      {detail && (
        <>
          <dl className="configuration-values">
            <div>
              <dt>Legal hold</dt>
              <dd>{detail.held ? "Active" : "None recorded"}</dd>
            </div>
            <div>
              <dt>Deletion eligibility</dt>
              <dd>
                {detail.deletionEligible ? "Eligible for review" : "Ineligible"}
              </dd>
            </div>
            <div>
              <dt>Retention policy</dt>
              <dd>{detail.retention?.policy ?? "Unavailable"}</dd>
            </div>
            {detail.retention && (
              <div>
                <dt>Policy version</dt>
                <dd>{detail.retention.versionId}</dd>
              </div>
            )}
          </dl>
          {has(permissions.documentHold) && (
            <div className="actions">
              <button
                className="button"
                disabled={action.busy}
                onClick={() => void hold()}
              >
                {detail.held ? "Release legal hold" : "Place legal hold"}
              </button>
            </div>
          )}
          {has(permissions.documentWrite) && (
            <Upload
              api={api}
              path={path + "/versions"}
              onUpload={updated}
              label="Upload new version"
              fileLabel="New version file"
            />
          )}
          <ul className="foundation-list">
            {detail.items.map((version) => (
              <li key={version.id}>
                <div>
                  <strong>Version {version.number}</strong>
                  <p>
                    {scanLabels[version.status]} · {version.size} bytes
                  </p>
                </div>
                {version.status === "UPLOAD_PENDING" &&
                  has(permissions.documentWrite) && (
                    <button
                      className="button"
                      disabled={action.busy}
                      onClick={() => void recover(version)}
                    >
                      Recover upload
                    </button>
                  )}
                {version.status === "CLEAN" &&
                  has(permissions.documentDownload) && (
                    <button
                      className="button"
                      disabled={action.busy}
                      onClick={() => void download(version)}
                    >
                      Download
                    </button>
                  )}
              </li>
            ))}
          </ul>
          <Pagination before={before} next={detail.next} change={setBefore} />
        </>
      )}
    </section>
  );
}

function Pagination<C extends number | string>({
  before,
  next,
  change,
}: {
  before?: C;
  next: C | null;
  change: (value?: C) => void;
}) {
  if (!before && !next) return null;
  return (
    <div className="actions">
      {before && (
        <button className="button" onClick={() => change()}>
          Back to latest
        </button>
      )}
      {next && (
        <button className="button" onClick={() => change(next)}>
          Older entries
        </button>
      )}
    </div>
  );
}

function Documents({ api, root, has }: SectionProps) {
  const path = root + "/documents";
  const [before, setBefore] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const state = useLoad<Page<Document>>(
    api,
    path + (before ? "?before=" + before : ""),
  );
  return (
    <section className="panel stack">
      <h2>Private documents</h2>
      <p>
        Use synthetic TXT files up to 16 KiB. Uploads stay quarantined until a
        trusted scanner verifies them.
      </p>
      <Feedback error={state.error} />
      {has(permissions.documentWrite) && (
        <Upload
          api={api}
          path={path}
          label="Upload document"
          fileLabel="Document file"
          onUpload={(id) => {
            setBefore(undefined);
            setSelected(id);
            state.reload();
          }}
        />
      )}
      {!state.result && !state.error && <p role="status">Loading documents…</p>}
      {state.result && (
        <>
          {!state.result.items.length && <p>No documents recorded.</p>}
          <ul className="foundation-list">
            {state.result.items.map((document) => (
              <li key={document.id}>
                <div>
                  <strong>{document.id}</strong>
                  <p>
                    {scanLabels[document.latest.status]} ·{" "}
                    {date(document.createdAt)}
                  </p>
                </div>
                <button
                  className="button"
                  aria-pressed={selected === document.id}
                  onClick={() => setSelected(document.id)}
                >
                  View versions
                </button>
              </li>
            ))}
          </ul>
          <Pagination
            before={before}
            next={state.result.next}
            change={setBefore}
          />
        </>
      )}
      {selected && (
        <DocumentDetail
          key={selected}
          api={api}
          path={path + "/" + selected}
          has={has}
          refresh={state.reload}
        />
      )}
    </section>
  );
}

function Audit({ api, root }: SectionProps) {
  const [before, setBefore] = useState<string>();
  const state = useLoad<Page<AuditEvent>>(
    api,
    root + "/audit" + (before ? "?before=" + before : ""),
  );
  return (
    <section className="panel stack">
      <h2>Organization audit</h2>
      <Feedback error={state.error} />
      {!state.result && !state.error && (
        <p role="status">Loading audit history…</p>
      )}
      {state.result && (
        <>
          {!state.result.items.length && <p>No audit events recorded.</p>}
          <ul className="foundation-list">
            {state.result.items.map((entry) => (
              <li key={entry.id}>
                <details>
                  <summary>
                    <strong>{entry.action}</strong> · {date(entry.createdAt)}
                  </summary>
                  <dl className="configuration-values">
                    <div>
                      <dt>Actor</dt>
                      <dd>{entry.actorId ?? "System"}</dd>
                    </div>
                    <div>
                      <dt>Target</dt>
                      <dd>{entry.targetId ?? "Organization"}</dd>
                    </div>
                    {entry.reasonCode && (
                      <div>
                        <dt>Reason</dt>
                        <dd>{entry.reasonCode}</dd>
                      </div>
                    )}
                    {entry.correlationId && (
                      <div>
                        <dt>Correlation</dt>
                        <dd>{entry.correlationId}</dd>
                      </div>
                    )}
                  </dl>
                </details>
              </li>
            ))}
          </ul>
          <Pagination
            before={before}
            next={state.result.next}
            change={setBefore}
          />
        </>
      )}
    </section>
  );
}

export function FoundationWorkspace({
  api,
  capabilities,
  company,
}: {
  api: Api;
  capabilities: Capability[];
  company: string;
}) {
  const has = (permission: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === permission,
    );
  const props = { api, has, root: `/v1/organizations/${company}/foundation` };
  const sections: ReactNode[] = [
    has(permissions.privacyRead) && <Privacy key="privacy" {...props} />,
    has(permissions.documentRead) && <Documents key="documents" {...props} />,
    has(permissions.auditReview) && <Audit key="audit" {...props} />,
  ].filter(Boolean);
  return (
    <div className="stack foundation-workspace">
      <header>
        <h1>Data protection</h1>
      </header>
      {sections.length ? (
        sections
      ) : (
        <p className="notice">
          Company-wide privacy, document, or audit access is required. Audit
          review requires current authenticator verification.{" "}
          <Link href="/security">Account security</Link>
        </p>
      )}
    </div>
  );
}
