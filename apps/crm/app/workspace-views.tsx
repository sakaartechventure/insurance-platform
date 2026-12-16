"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  request,
  ApiError,
  type Collection,
  type Consent,
  type ConsentEvidence,
  type Customer,
  type Item,
  type Options,
  type Timeline,
  type Work,
} from "./crm-api";
import {
  ActionButton,
  ActionLink,
  Back,
  Badge,
  ErrorMessage,
  Heading,
  Notice,
  formatDate,
  useAfterSave,
} from "./workspace";
import { Answers, CustomerPicker, UnitSelect } from "./workspace-forms";

import { ApprovalRequest, RecordQueueHistory } from "./operations-views";

export { CustomerEditor, EnquiryEditor } from "./workspace-forms";
type Act = (action: string, fields?: Record<string, unknown>) => Promise<void>;
const label = (text?: string | null) =>
  text?.toLowerCase().replaceAll(/[_-]/g, " ") ?? "—";
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="crm-panel crm-stack">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
function displayUnit(options: Options, id: string | null) {
  return id
    ? (options.units.find((unit) => unit.id === id)?.name ?? "Assigned unit")
    : "Company";
}

function useActions(path: string, reload: () => Promise<void>) {
  const [proposal, setProposal] = useState<Record<string, unknown>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const action: Act = async (action, fields) => {
    setBusy(true);
    setError("");
    try {
      await request(path + "/actions", "POST", { action, ...fields });
      await reload();
    } catch (problem) {
      if (
        problem instanceof ApiError &&
        problem.code === "CRM_APPROVAL_REQUIRED"
      )
        setProposal({ action, ...fields });
      else setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return {
    error,
    setError,
    busy,
    action,
    proposal,
    closeProposal: () => setProposal(undefined),
  };
}

export function Assignment({
  base,
  options,
  initialUnit,
  onAssign,
  title = "Manual assignment",
}: {
  base: string;
  options: Options;
  initialUnit: string | null;
  onAssign: (ownerId: string, unitId: string | null) => Promise<void>;
  title?: string;
}) {
  const [unit, setUnit] = useState(
    options.assignmentUnits.includes(initialUnit)
      ? initialUnit
      : (options.assignmentUnits[0] ?? null),
  );
  const [staff, setStaff] = useState<{ id: string; label: string }[]>([]);
  const [owner, setOwner] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!options.assignmentUnits.includes(unit)) return;
    let current = true;
    request<typeof staff>(base + "/staff" + (unit ? "?unit=" + unit : ""))
      .then((items) => {
        if (current) {
          setStaff(items);
          setError("");
        }
      })
      .catch((problem: Error) => {
        if (current) setError(problem.message);
      });
    return () => {
      current = false;
    };
  }, [base, options.assignmentUnits, unit]);
  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onAssign(owner, unit);
      setOwner("");
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!options.assignmentUnits.length) return null;
  return (
    <Panel title={title}>
      <form className="crm-inline" onSubmit={assign}>
        <UnitSelect
          units={options.assignmentUnits}
          options={options}
          current={unit}
          onChange={(value) => {
            setStaff([]);
            setOwner("");
            setUnit(value);
          }}
        />
        <label>
          Employee
          <select
            value={owner}
            required
            onChange={(event) => setOwner(event.target.value)}
          >
            <option value="">Select an employee</option>
            {staff.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <ActionButton disabled={busy || !owner}>Assign</ActionButton>
      </form>
      <ErrorMessage message={error} />
    </Panel>
  );
}

function History({
  items,
  canNote,
  act,
  busy,
}: {
  items: Timeline[];
  canNote: boolean;
  act: Act;
  busy: boolean;
}) {
  const [note, setNote] = useState("");
  return (
    <Panel title="Activity timeline">
      {canNote && (
        <form
          className="crm-inline"
          onSubmit={(event) => {
            event.preventDefault();
            void act("note", { content: note });
          }}
        >
          <label>
            Synthetic note
            <input
              required
              pattern="SYNTHETIC-[0-9]{1,8}"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="SYNTHETIC-101"
            />
          </label>
          <ActionButton disabled={busy}>Add note</ActionButton>
        </form>
      )}
      {items.length ? (
        <ul className="crm-events">
          {items.map(({ id, action, createdAt, content, metadata }) => (
            <li key={id}>
              <div>
                <strong className="crm-cap">{label(action)}</strong>
                {content && <p>{content}</p>}
                {action === "stage-changed" && metadata && (
                  <small>
                    {label(metadata.from)} → {label(metadata.to)}
                    {metadata.reason && " · " + label(metadata.reason)}
                  </small>
                )}
                {action === "assigned" && metadata && (
                  <small>
                    {metadata.fromOwnerId?.slice(0, 8)} →{" "}
                    {metadata.toOwnerId?.slice(0, 8)} ·{" "}
                    {metadata.fromUnitId?.slice(0, 8) ?? "Company"} →{" "}
                    {metadata.toUnitId?.slice(0, 8) ?? "Company"}
                  </small>
                )}
              </div>
              <span>{formatDate(createdAt)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Notice>No activity yet.</Notice>
      )}
    </Panel>
  );
}

function ConsentPanel({
  consent,
  evidence,
  allowed,
  act,
  busy,
}: {
  consent: Consent | null;
  evidence: ConsentEvidence[];
  allowed: boolean;
  act: Act;
  busy: boolean;
}) {
  if (!consent) return null;
  return (
    <Panel title="Consent and privacy">
      <div className="crm-inline">
        <Badge value={consent.evidence?.decision ?? "No consent evidence"} />
        <span>
          {consent.outreachSuppressed
            ? "Optional outreach suppressed"
            : "Optional outreach preference granted"}
        </span>
      </div>
      {consent.notice && <p>{consent.notice.text}</p>}
      {allowed && (
        <div className="crm-inline">
          {consent.notice && (
            <ActionButton
              type="button"
              disabled={busy}
              onClick={() =>
                act("consent", {
                  decision: "GRANTED",
                  noticeVersionId: consent.notice?.versionId,
                })
              }
            >
              Record consent
            </ActionButton>
          )}
          <button
            type="button"
            className="crm-secondary"
            disabled={busy}
            onClick={() => act("consent", { decision: "WITHDRAWN" })}
          >
            Record withdrawal
          </button>
        </div>
      )}
      {!!evidence.length && (
        <ul className="crm-events">
          {evidence.map((item) => (
            <li key={item.id ?? item.recordedAt}>
              <span className="crm-cap">
                {label(item.decision)} · {label(item.channel)}
                {item.noticeVersionId &&
                  " · Notice " + item.noticeVersionId.slice(0, 8)}
              </span>
              <span>{formatDate(item.recordedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Relationships({
  base,
  customer,
  options,
  act,
  busy,
}: {
  base: string;
  customer: Customer;
  options: Options;
  act: Act;
  busy: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [peer, setPeer] = useState<Item | null>(null);
  const [kind, setKind] = useState("HOUSEHOLD");
  const [unit, setUnit] = useState<string | null>(customer.unitId);
  const [staff, setStaff] = useState<{ id: string; label: string }[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (
      !adding ||
      kind !== "REPRESENTATIVE" ||
      !options.assignmentUnits.includes(unit)
    )
      return;
    let current = true;
    request<typeof staff>(base + "/staff" + (unit ? "?unit=" + unit : ""))
      .then((items) => {
        if (current) setStaff(items);
      })
      .catch((problem: Error) => {
        if (current) setError(problem.message);
      });
    return () => {
      current = false;
    };
  }, [base, kind, adding, unit, options.assignmentUnits]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!peer) return;
    const data = new FormData(event.currentTarget);
    const start = String(data.get("start"));
    const end = String(data.get("end") ?? "");
    const employee = String(data.get("employee") ?? "");
    void act("relationship", {
      relatedPartyId: peer.id,
      kind,
      validFrom: new Date(start).toISOString(),
      ...(end ? { validUntil: new Date(end).toISOString() } : {}),
      ...(kind === "REPRESENTATIVE"
        ? {
            scope: "PROFILE_READ",
            ...(employee ? { granteeId: employee } : {}),
          }
        : {}),
    });
  }
  return (
    <Panel title="Relationships">
      {customer.relationships.length ? (
        <ul className="crm-events">
          {customer.relationships.map((item) => (
            <li key={item.id}>
              <div>
                <Link href={"/customers/" + item.peer}>{item.name}</Link>
                <small className="crm-cap">
                  {label(item.kind)} · {label(item.direction)}
                  {item.scope && " · " + label(item.scope)}
                </small>
              </div>
              <div>
                <small>
                  {item.revokedAt
                    ? "Revoked " + formatDate(item.revokedAt)
                    : formatDate(item.validFrom) +
                      (item.validUntil
                        ? " – " + formatDate(item.validUntil)
                        : "")}
                </small>
                {customer.canWrite &&
                  item.direction === "OUTGOING" &&
                  !item.revokedAt && (
                    <button
                      className="crm-link"
                      type="button"
                      onClick={() =>
                        act("revoke-relationship", { id: item.id })
                      }
                      disabled={busy}
                    >
                      Revoke
                    </button>
                  )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Notice>No visible relationships.</Notice>
      )}
      {customer.canWrite && (
        <div>
          <button
            className="crm-secondary"
            type="button"
            onClick={() => setAdding(!adding)}
          >
            {adding ? "Hide relationship form" : "Add relationship"}
          </button>
        </div>
      )}
      {adding && (
        <form onSubmit={submit} className="crm-stack">
          <CustomerPicker base={base} selected={peer} onSelect={setPeer} />
          <div className="crm-form-grid">
            <label>
              Relationship type
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              >
                <option value="HOUSEHOLD">Household</option>
                <option value="REPRESENTATIVE">
                  Authorized representative
                </option>
              </select>
            </label>
            <label>
              Valid from
              <input type="datetime-local" required name="start" />
            </label>
            <label>
              Valid until
              <input
                type="datetime-local"
                name="end"
                required={kind === "REPRESENTATIVE"}
              />
            </label>
          </div>
          {kind === "REPRESENTATIVE" && (
            <>
              <p className="crm-sub">
                Scope is basic customer profile access. Employee delegation is
                optional.
              </p>
              {customer.canAssign && options.assignmentUnits.length > 0 && (
                <div className="crm-form-grid">
                  <UnitSelect
                    units={options.assignmentUnits}
                    options={options}
                    current={unit}
                    onChange={(value) => {
                      setStaff([]);
                      setUnit(value);
                    }}
                  />
                  <label>
                    Employee delegate
                    <select key={unit} name="employee">
                      <option value="">Record relationship only</option>
                      {staff.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </>
          )}
          <ErrorMessage message={error} />
          <div>
            <ActionButton disabled={!peer || busy}>
              Save relationship
            </ActionButton>
          </div>
        </form>
      )}
    </Panel>
  );
}

function Duplicates({
  path,
  customer,
  act,
  busy,
}: {
  path: string;
  customer: Customer;
  act: Act;
  busy: boolean;
}) {
  const [matches, setMatches] = useState<(Item & { matchKinds: string[] })[]>();
  const [error, setError] = useState("");
  async function find() {
    try {
      setMatches(await request<typeof matches>(path + "/candidates"));
      setError("");
    } catch (problem) {
      setError((problem as Error).message);
    }
  }
  return (
    <Panel title="Duplicate review">
      <div>
        <button type="button" className="crm-secondary" onClick={find}>
          Find duplicate candidates
        </button>
      </div>
      <ErrorMessage message={error} />
      {matches?.length ? (
        <ul className="crm-events">
          {matches.map((item) => (
            <li key={item.id}>
              <div>
                <Link href={"/customers/" + item.id}>{item.name}</Link>
                <small>Matching {item.matchKinds.map(label).join(", ")}</small>
              </div>
              <div className="crm-inline">
                <button
                  type="button"
                  className="crm-secondary"
                  disabled={busy}
                  onClick={() =>
                    act("review-duplicate", {
                      relatedPartyId: item.id,
                      decision: "LINKED",
                      reason: item.matchKinds.includes("IDENTITY")
                        ? "SAME_IDENTITY"
                        : "SHARED_CONTACT",
                    })
                  }
                >
                  Link after review
                </button>
                <button
                  type="button"
                  className="crm-secondary"
                  disabled={busy}
                  onClick={() =>
                    act("review-duplicate", {
                      relatedPartyId: item.id,
                      decision: "DISTINCT",
                      reason: "VERIFIED_DISTINCT",
                    })
                  }
                >
                  Mark distinct
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        matches && (
          <Notice>
            No candidates match accessible contact or identity references.
          </Notice>
        )
      )}
      {customer.duplicateReviews.length > 0 && (
        <ul className="crm-events">
          {customer.duplicateReviews.map((review) => (
            <li key={review.id}>
              <div>
                <Link href={"/customers/" + review.peer}>{review.name}</Link>
                <small className="crm-cap">
                  {label(review.decision)} · {label(review.reason)} ·{" "}
                  {formatDate(review.decidedAt)}
                </small>
              </div>
              {review.correctedAt ? (
                <span>Corrected {formatDate(review.correctedAt)}</span>
              ) : (
                review.canCorrect && (
                  <button
                    className="crm-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      act("correct-duplicate", {
                        id: review.id,
                        reason: "REVIEW_CORRECTION",
                      })
                    }
                  >
                    Correct decision
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function CustomerDetail({
  base,
  options,
  customer,
  reload,
}: {
  base: string;
  options: Options;
  customer: Customer;
  reload: () => Promise<void>;
}) {
  const path = base + "/customers/" + customer.id;
  const { busy, error, action, proposal, closeProposal } = useActions(
    path,
    reload,
  );
  const target = { kind: "customers" as const, id: customer.id };
  return (
    <>
      <Back href="/customers">Customer directory</Back>
      <Heading
        title={customer.name}
        description="Customer 360"
        actions={
          customer.canWrite && (
            <ActionLink href={"/customers/" + customer.id + "/edit"}>
              Edit customer
            </ActionLink>
          )
        }
      />
      <ErrorMessage message={error} />
      {proposal && (
        <ApprovalRequest
          base={base}
          target={target}
          revision={customer.revision}
          command={proposal}
          close={closeProposal}
        />
      )}
      <Panel title="Profile">
        <div className="crm-inline">
          <Badge value={customer.status} tone="positive" />
          <span className="crm-cap">{label(customer.type)}</span>
        </div>
        <dl className="crm-facts">
          <div>
            <dt>Customer ID</dt>
            <dd>{customer.id}</dd>
          </div>
          {!customer.representativeView && (
            <>
              <div>
                <dt>Unit</dt>
                <dd>{displayUnit(options, customer.unitId)}</dd>
              </div>
              <div>
                <dt>Owner ID</dt>
                <dd>{customer.ownerId}</dd>
              </div>
            </>
          )}
        </dl>
      </Panel>
      {!customer.representativeView && (
        <div className="crm-detail-grid">
          <div className="crm-stack">
            <Panel title="Contacts and addresses">
              {customer.contacts.length ? (
                <ul className="crm-events">
                  {customer.contacts.map((item, index) => (
                    <li key={item.id ?? index}>
                      <div>
                        <strong>{item.value}</strong>
                        <small className="crm-cap">
                          {label(item.kind)}
                          {item.verified !== null &&
                            item.kind !== "IDENTITY" &&
                            " · " +
                              (item.verified
                                ? "Verified in demo"
                                : "Unverified")}
                        </small>
                      </div>
                      {customer.canWriteContact &&
                        item.id &&
                        item.kind !== "IDENTITY" && (
                          <button
                            className="crm-link"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              action("verify-contact", {
                                id: item.id,
                                verified: !item.verified,
                                revision: customer.revision,
                              })
                            }
                          >
                            {item.verified
                              ? "Clear verification"
                              : "Attest synthetic contact"}
                          </button>
                        )}
                    </li>
                  ))}
                </ul>
              ) : (
                <Notice>No contact methods are visible.</Notice>
              )}
              {!!customer.addresses.length && (
                <ul className="crm-events">
                  {customer.addresses.map((value, index) => (
                    <li key={index}>{value}</li>
                  ))}
                </ul>
              )}
            </Panel>
            <Relationships
              base={base}
              customer={customer}
              options={options}
              act={action}
              busy={busy}
            />
            {customer.form && <Answers form={customer.form} />}
            {customer.canReview && (
              <Duplicates
                path={path}
                customer={customer}
                act={action}
                busy={busy}
              />
            )}
          </div>
          <div className="crm-stack">
            <Panel title="Enquiry and lead history">
              {customer.work.length ? (
                <ul className="crm-events">
                  {customer.work.map((work) => (
                    <li key={work.id}>
                      <div>
                        <Link
                          href={
                            "/" +
                            (work.kind === "LEAD" ? "leads" : "enquiries") +
                            "/" +
                            work.id
                          }
                        >
                          {work.requirement ?? "Incomplete enquiry"}
                        </Link>
                        <small className="crm-cap">{label(work.kind)}</small>
                      </div>
                      <Badge value={work.stage ?? work.enquiryState} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Notice>No visible enquiries or leads yet.</Notice>
              )}
            </Panel>
            <ConsentPanel
              consent={customer.consent}
              evidence={customer.consentHistory}
              allowed={customer.canConsent}
              act={action}
              busy={busy}
            />
            <History
              items={customer.timeline}
              canNote={customer.canNote}
              act={action}
              busy={busy}
            />
          </div>
        </div>
      )}
      {customer.canAssign && (
        <Assignment
          base={base}
          options={options}
          initialUnit={customer.unitId}
          onAssign={(ownerId, unitId) =>
            action("assign", { ownerId, unitId, revision: customer.revision })
          }
        />
      )}
      {!customer.representativeView && (
        <RecordQueueHistory
          base={base}
          target={target}
          unitId={customer.unitId}
          canWrite={customer.canWrite}
          canManage={customer.canAssign}
        />
      )}
    </>
  );
}

function WorkActions({
  work,
  act,
  busy,
}: {
  work: Work;
  act: Act;
  busy: boolean;
}) {
  const [stage, setStage] = useState("");
  const [reason, setReason] = useState("");
  const [attempt, setAttempt] = useState("NO_ANSWER");
  const previous = work.pipeline?.stages.find(({ key }) => key === work.stage);
  const next = work.pipeline?.stages.find(({ key }) => key === stage);
  if (!work.canWrite) return null;
  return (
    <Panel title="Work actions">
      {previous?.next.length ? (
        <form
          className="crm-inline"
          onSubmit={(event) => {
            event.preventDefault();
            void act("stage", {
              stage,
              revision: work.revision,
              ...(next?.lost ? { lostReason: reason } : {}),
            });
          }}
        >
          <label>
            Move to stage
            <select
              required
              value={stage}
              onChange={(event) => {
                setStage(event.target.value);
                setReason("");
              }}
            >
              <option value="">Select stage</option>
              {work.pipeline?.stages
                .filter(({ key }) => previous.next.includes(key))
                .map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          {next?.lost && (
            <label>
              Lost reason
              <select
                required
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              >
                <option value="">Select reason</option>
                {work.pipeline?.lostReasons.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ActionButton disabled={!stage || busy}>Move stage</ActionButton>
        </form>
      ) : null}
      <form
        className="crm-inline"
        onSubmit={(event) => {
          event.preventDefault();
          void act("contact-attempt", { result: attempt });
        }}
      >
        <label>
          Contact attempt result
          <select
            value={attempt}
            onChange={(event) => setAttempt(event.target.value)}
          >
            <option value="NO_ANSWER">No answer</option>
            <option value="REACHED">Reached</option>
            <option value="CALLBACK_REQUESTED">Callback requested</option>
          </select>
        </label>
        <ActionButton disabled={busy}>Log synthetic attempt</ActionButton>
      </form>
    </Panel>
  );
}

function Tasks({ work, act, busy }: { work: Work; act: Act; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act("task", {
      label: form.get("label"),
      dueAt: new Date(String(form.get("date"))).toISOString(),
    });
  }
  return (
    <Panel title="Follow-up tasks">
      {work.tasks.length ? (
        <ul className="crm-events">
          {work.tasks.map((task) => (
            <li key={task.id}>
              <div>
                <strong>{task.label}</strong>
                <small>
                  {task.completedAt
                    ? "Completed " + formatDate(task.completedAt)
                    : "Due " + formatDate(task.dueAt)}
                </small>
              </div>
              {work.canWrite && !task.completedAt && (
                <button
                  type="button"
                  className="crm-link"
                  disabled={busy}
                  onClick={() => act("complete-task", { id: task.id })}
                >
                  Complete task
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Notice>No follow-up tasks yet.</Notice>
      )}
      {work.canWrite && (
        <form className="crm-inline" onSubmit={submit}>
          <label>
            Task
            <select name="label">
              {[
                "Follow up",
                "Review enquiry",
                "Review missing details",
                "Check customer preference",
              ].map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label>
            Due date and time
            <input name="date" type="datetime-local" required />
          </label>
          <ActionButton disabled={busy}>Add follow-up</ActionButton>
        </form>
      )}
    </Panel>
  );
}

export function WorkDetail({
  work,
  options,
  base,
  reload,
}: {
  work: Work;
  options: Options;
  base: string;
  reload: () => Promise<void>;
}) {
  const lead = work.kind === "LEAD";
  const path = base + (lead ? "/leads/" : "/enquiries/") + work.id;
  const { error, setError, busy, action, proposal, closeProposal } = useActions(
    path,
    reload,
  );
  const target = {
    kind: (lead ? "leads" : "enquiries") as Collection,
    id: work.id,
  };
  const [converting, setConverting] = useState(false);
  const save = useAfterSave();
  const currentStage = work.pipeline?.stages.find(
    ({ key }) => key === work.stage,
  );
  const lostReason = work.pipeline?.lostReasons.find(
    ({ key }) => key === work.lostReason,
  );
  async function convert() {
    setConverting(true);
    setError("");
    try {
      const result = await request<{ id: string }>(path + "/actions", "POST", {
        action: "convert",
        revision: work.revision,
      });
      save("/leads/" + result.id);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setConverting(false);
    }
  }
  async function updateSla(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const action = form.get("action");
    setError("");
    try {
      await request(
        base + "/work/" + work.id + "/sla/" + id,
        "POST",
        action === "pause"
          ? { action, reason: form.get("reason") }
          : { action },
      );
      await reload();
    } catch (problem) {
      setError((problem as Error).message);
    }
  }
  const category = options.categories.find(({ id }) => id === work.categoryId);
  return (
    <>
      {proposal && (
        <ApprovalRequest
          base={base}
          target={target}
          revision={work.revision}
          command={proposal}
          close={closeProposal}
        />
      )}
      <Back href={lead ? "/leads" : "/enquiries"}>
        {lead ? "Lead directory" : "Enquiry directory"}
      </Back>
      <Heading
        title={lead ? "Lead detail" : "Enquiry detail"}
        description={work.requirement ?? "Incomplete enquiry"}
        actions={
          !lead &&
          work.canWrite &&
          work.enquiryState !== "CONVERTED" && (
            <ActionLink href={"/enquiries/" + work.id + "/edit"}>
              Edit enquiry
            </ActionLink>
          )
        }
      />
      <ErrorMessage message={error} />
      <Panel title="Record summary">
        <div className="crm-inline">
          <Badge
            value={currentStage?.label ?? work.enquiryState}
            tone="positive"
          />
          <Badge value={work.priority + " priority"} />
          {lostReason && <span>{lostReason.label}</span>}
          {work.enquiryId && (
            <Link href={"/enquiries/" + work.enquiryId}>
              View originating enquiry
            </Link>
          )}
          {work.leadId && (
            <Link href={"/leads/" + work.leadId}>View converted lead</Link>
          )}
        </div>
        <dl className="crm-facts">
          <div>
            <dt>{lead ? "Lead ID" : "Enquiry ID"}</dt>
            <dd>{work.id}</dd>
          </div>
          <div>
            <dt>Customer</dt>
            <dd>
              {work.customer ? (
                <Link href={"/customers/" + work.customer.id}>
                  {work.customer.name}
                </Link>
              ) : (
                "Unavailable"
              )}
            </dd>
          </div>
          <div>
            <dt>Product category</dt>
            <dd>{category?.name ?? "Unspecified"}</dd>
          </div>
          <div>
            <dt>Unit</dt>
            <dd>{displayUnit(options, work.unitId)}</dd>
          </div>
          <div>
            <dt>Owner ID</dt>
            <dd>{work.ownerId}</dd>
          </div>
          <div>
            <dt>Source and channel</dt>
            <dd className="crm-cap">
              {label(work.source)} · {label(work.channel)}
            </dd>
          </div>
          {(work.campaignRef || work.referralRef) && (
            <div>
              <dt>Attribution references</dt>
              <dd>
                {[work.campaignRef, work.referralRef]
                  .filter(Boolean)
                  .join(" · ")}
              </dd>
            </div>
          )}
        </dl>
        {work.missingFields.length > 0 ? (
          <Notice>Incomplete · {work.missingFields.join(", ")}</Notice>
        ) : (
          <p className="crm-sub">Intake information is complete.</p>
        )}
        {!lead &&
          work.pipeline &&
          work.canWrite &&
          work.enquiryState === "OPEN" &&
          work.missingFields.length === 0 && (
            <div>
              <ActionButton
                type="button"
                disabled={converting}
                onClick={convert}
              >
                Convert to lead
              </ActionButton>
            </div>
          )}
      </Panel>
      <div className="crm-detail-grid">
        <div className="crm-stack">
          {work.form && <Answers form={work.form} />}
          <WorkActions
            key={work.revision}
            work={work}
            act={action}
            busy={busy}
          />
          <ConsentPanel
            consent={work.consent}
            evidence={work.consentHistory}
            allowed={work.canConsent}
            act={action}
            busy={busy}
          />
        </div>
        <div className="crm-stack">
          <Tasks work={work} act={action} busy={busy} />
          <History
            items={work.timeline}
            canNote={work.canNote}
            act={action}
            busy={busy}
          />
        </div>
      </div>
      {work.canAssign && (
        <Assignment
          base={base}
          options={options}
          initialUnit={work.unitId}
          onAssign={(ownerId, unitId) =>
            action("assign", { ownerId, unitId, revision: work.revision })
          }
        />
      )}
      {!!work.automation?.sla.length && (
        <section className="crm-panel crm-stack" aria-label="Service deadlines">
          <h2>Service deadlines</h2>
          {work.automation.sla.map((item) => {
            const overdue =
              !!item.breachAt ||
              (!item.completedAt &&
                !item.pausedAt &&
                new Date(item.dueAt).getTime() <= Date.now());
            return (
              <article className="crm-stack" key={item.id}>
                <div className="crm-inline">
                  <strong>{item.kind.replaceAll("_", " ")}</strong>
                  <Badge
                    value={
                      overdue
                        ? "OVERDUE"
                        : item.completedAt
                          ? "COMPLETE"
                          : item.pausedAt
                            ? "PAUSED"
                            : "RUNNING"
                    }
                  />
                </div>
                <p>Due {new Date(item.dueAt).toLocaleString()}</p>
                {item.originalDueAt !== item.dueAt && (
                  <p>
                    Original deadline{" "}
                    {new Date(item.originalDueAt).toLocaleString()}
                  </p>
                )}
                {work.canWrite &&
                  !item.completedAt &&
                  !overdue &&
                  (item.pausedAt || item.pauseReasons.length > 0) && (
                    <form
                      className="crm-inline"
                      onSubmit={(event) => void updateSla(event, item.id)}
                    >
                      {item.pausedAt ? (
                        <>
                          <input type="hidden" name="action" value="resume" />
                          <ActionButton>Resume SLA</ActionButton>
                        </>
                      ) : (
                        <>
                          <input type="hidden" name="action" value="pause" />
                          <label>
                            Pause reason{" "}
                            <select name="reason" required defaultValue="">
                              <option value="">Choose reason</option>
                              {item.pauseReasons.map((reason) => (
                                <option key={reason} value={reason}>
                                  {reason.replaceAll("_", " ")}
                                </option>
                              ))}
                            </select>
                          </label>
                          <ActionButton>Pause SLA</ActionButton>
                        </>
                      )}
                    </form>
                  )}
                {work.canWrite &&
                  !item.completedAt &&
                  item.kind === "FIRST_RESPONSE" && (
                    <form onSubmit={(event) => void updateSla(event, item.id)}>
                      <input type="hidden" name="action" value="responded" />
                      <ActionButton>Record first response</ActionButton>
                    </form>
                  )}
              </article>
            );
          })}
        </section>
      )}
      {!!work.automation?.routing.length && (
        <section
          className="crm-panel crm-stack"
          aria-label="Automatic assignment history"
        >
          <h2>Automatic assignment history</h2>
          {work.automation.routing.map((item) => (
            <p key={item.eventId}>
              {new Date(item.createdAt).toLocaleString()} · {item.ruleKey} ·{" "}
              {item.assigneeId
                ? "Assigned to " + item.assigneeId
                : "Queue " + item.queueKey}
            </p>
          ))}
        </section>
      )}
      <RecordQueueHistory
        base={base}
        target={target}
        unitId={work.unitId}
        canWrite={work.canWrite}
        canManage={work.canAssign}
      />
    </>
  );
}
