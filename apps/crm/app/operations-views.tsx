"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  approvalStates,
  exceptionStates,
  taskStates,
  workPriorities,
  type CrmOperations,
} from "@insurance/contracts";
import {
  request,
  type Collection,
  type OperationSection,
  type Options,
  type Page,
} from "./crm-api";
import {
  ActionButton,
  Back,
  Badge,
  ErrorMessage,
  Heading,
  Notice,
  Pagination,
  formatDate,
} from "./workspace";

type QueueOptions = {
  queues: CrmOperations["queues"];
  exceptions: CrmOperations["exceptions"];
};
type Target = { id: string; kind: Collection };
type Task = {
  id: string;
  revision: number;
  queueKey: string;
  category: string;
  priority: string;
  state: string;
  dueAt: string;
  nextAction: string;
  overdue: boolean;
  unitId: string | null;
  ownerId: string | null;
  target: (Target & { label: string }) | null;
  actions: { claim: boolean; release: boolean; manage: boolean; work: boolean };
  events?: {
    id: string;
    action: string;
    createdAt: string;
    details: Record<string, string | null>;
  }[];
};
type Approval = {
  id: string;
  revision: number;
  operation: string;
  state: string;
  step: number;
  steps: string[];
  target: Target;
  targetRevision: number;
  reason: string;
  evidence?: string;
  command?: {
    action: string;
    revision?: number;
    ownerId?: string;
    unitId?: string | null;
    relatedPartyId?: string;
    decision?: string;
    reason?: string;
  };
  expiresAt: string;
  canDecide: boolean;
  canCancel: boolean;
  canResubmit: boolean;
  evidenceRequired: boolean;
  events: {
    id: string;
    action: string;
    reason?: string;
    evidence?: string;
    actorId?: string;
    createdAt: string;
  }[];
};
type ExceptionItem = {
  id: string;
  revision: number;
  category: string;
  queueKey: string;
  state: string;
  classification: string;
  attempts: number;
  correlationId: string;
  ownerId?: string;
  target: Target | null;
  canManage: boolean;
  canClaim: boolean;
  canRetry: boolean;
  automation?: {
    status: string;
    type: string;
    attempts: number;
    recoveryCount: number;
    canRedrive: boolean;
  } | null;
  events: {
    id: string;
    action: string;
    reason: string;
    evidence?: string;
    outcome?: string;
    createdAt: string;
  }[];
};
const empty: QueueOptions = { queues: [], exceptions: [] };
const titles = {
  "my-tasks": "My Tasks",
  "team-queues": "Team Queues",
  approvals: "Approval Inbox",
  exceptions: "Exception Queue",
};
const names: Record<string, string> = {
  "assign-lead": "Lead reassignment",
  "review-duplicate": "Customer duplicate review",
  "correct-duplicate": "Customer duplicate correction",
};
const label = (value: string) => value.toLowerCase().replaceAll(/[_-]/g, " ");
const taskSection = (section: OperationSection) =>
  section === "my-tasks" || section === "team-queues";
const endpoint = (section: OperationSection) =>
  taskSection(section) ? "queue-tasks" : section;
const valueOf = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();

function useResource<T>(path: string | undefined) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!path) return;
    let current = true;
    request<T>(path)
      .then((value) => {
        if (current) {
          setData(value);
          setError("");
        }
      })
      .catch((failure: Error) => {
        if (current) {
          setData(undefined);
          setError(failure.message);
        }
      });
    return () => {
      current = false;
    };
  }, [path, revision]);
  return { data, error, reload: () => refresh((current) => current + 1) };
}

function Filter({
  title,
  values,
  value,
  change,
}: {
  title: string;
  values: readonly string[];
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label>
      {title}
      <select value={value} onChange={(event) => change(event.target.value)}>
        <option value="">All</option>
        {values.map((item) => (
          <option key={item} value={item}>
            {label(item)}
          </option>
        ))}
      </select>
    </label>
  );
}

function TargetLink({
  target,
  children,
}: {
  target: Target;
  children?: React.ReactNode;
}) {
  return (
    <Link className="crm-link" href={"/" + target.kind + "/" + target.id}>
      {children ?? "Open source record"}
    </Link>
  );
}

export function OperationsView({
  base,
  section,
  id,
  options,
}: {
  base: string;
  section: OperationSection;
  id?: string;
  options: Options;
}) {
  return id ? (
    <OperationDetail base={base} section={section} id={id} options={options} />
  ) : (
    <OperationsList base={base} section={section} options={options} />
  );
}

function OperationsList({
  base,
  section,
  options,
}: {
  base: string;
  section: OperationSection;
  options: Options;
}) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [queue, setQueue] = useState("");
  const [priority, setPriority] = useState("");
  const [category, setCategory] = useState("");
  const [unit, setUnit] = useState("");
  const [sort, setSort] = useState("due");
  const [overdue, setOverdue] = useState(false);
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(1);
  const [checked, setChecked] = useState<Task[]>([]);
  const [action, setAction] = useState("claim");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isTask = taskSection(section);
  const query = new URLSearchParams({ q, page: String(page) });
  if (status) query.set(section === "approvals" ? "status" : "state", status);
  if (queue) query.set("queue", queue);
  if (isTask) {
    query.set("sort", sort);
    if (priority) query.set("priority", priority);
    if (category) query.set("category", category);
    if (unit) query.set("unit", unit);
    if (overdue) query.set("overdue", "1");
  }
  if (section === "my-tasks" || mine) query.set("mine", "1");
  const settings = useResource<QueueOptions>(base + "/queue-options");
  const rows = useResource<Page<Task | Approval | ExceptionItem>>(
    base + "/" + endpoint(section) + "?" + query,
  );
  const queues = settings.data?.queues ?? [];
  const reset = (run: () => void) => {
    run();
    setPage(1);
    setChecked([]);
  };
  const change = (set: (value: string) => void) => (value: string) =>
    reset(() => set(value));
  const permitted = (row: Task, operation: string) =>
    operation === "claim"
      ? row.actions.claim
      : operation === "release"
        ? row.actions.release
        : operation === "cancel"
          ? row.actions.manage
          : row.actions.work;
  const bulkActions = ["claim", "release", "complete", "cancel"].filter(
    (item) => checked.every((task) => permitted(task, item)),
  );
  const bulkAction = bulkActions.includes(action) ? action : bulkActions[0];

  async function bulk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await request<{ updated: number }>(
        base + "/queue-tasks/bulk",
        "POST",
        {
          records: checked.map(({ id, revision }) => ({ id, revision })),
          action: bulkAction,
          reason: valueOf(data, "reason"),
        },
      );
      setChecked([]);
      setMessage(result.updated + " tasks updated.");
      rows.reload();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Heading title={titles[section]} />
      <ErrorMessage message={error || rows.error || settings.error} />
      {message && <Notice>{message}</Notice>}
      <section
        className="crm-panel crm-stack"
        aria-label={titles[section] + " filters"}
      >
        <div className="crm-filters">
          <label>
            Search
            <input
              type="search"
              maxLength={100}
              value={q}
              onChange={(event) => change(setQ)(event.target.value)}
            />
          </label>
          <Filter
            title="Status"
            values={
              isTask
                ? taskStates
                : section === "approvals"
                  ? approvalStates
                  : exceptionStates
            }
            value={status}
            change={change(setStatus)}
          />
          {section !== "approvals" && (
            <label>
              Queue
              <select
                value={queue}
                onChange={(event) =>
                  reset(() => {
                    setQueue(event.target.value);
                    setCategory("");
                  })
                }
              >
                <option value="">All accessible</option>
                {queues.map(({ key, label: queueLabel }) => (
                  <option key={key} value={key}>
                    {queueLabel}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isTask && (
            <>
              <Filter
                title="Priority"
                values={workPriorities}
                value={priority}
                change={change(setPriority)}
              />
              <Filter
                title="Category"
                values={[
                  ...new Set(
                    queues
                      .filter(({ key }) => !queue || key === queue)
                      .flatMap(({ categories }) => categories),
                  ),
                ]}
                value={category}
                change={change(setCategory)}
              />
              <label>
                Branch
                <select
                  value={unit}
                  onChange={(event) => change(setUnit)(event.target.value)}
                >
                  <option value="">All accessible</option>
                  {options.units.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Sort by
                <select
                  value={sort}
                  onChange={(event) => change(setSort)(event.target.value)}
                >
                  <option value="due">Due date</option>
                  <option value="priority">Priority</option>
                  <option value="recent">Recently updated</option>
                </select>
              </label>
              <label className="crm-inline">
                <input
                  type="checkbox"
                  checked={overdue}
                  onChange={(event) =>
                    reset(() => setOverdue(event.target.checked))
                  }
                />{" "}
                Overdue only
              </label>
            </>
          )}
          {section === "approvals" && (
            <label className="crm-inline">
              <input
                type="checkbox"
                checked={mine}
                onChange={(event) => reset(() => setMine(event.target.checked))}
              />{" "}
              My requests
            </label>
          )}
        </div>
        {checked.length > 0 && bulkAction && (
          <form className="crm-inline" onSubmit={bulk}>
            <label>
              Action for {checked.length} selected
              <select
                value={bulkAction}
                onChange={(event) => setAction(event.target.value)}
              >
                {bulkActions.map((item) => (
                  <option key={item} value={item}>
                    {label(item)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <input name="reason" required minLength={3} maxLength={500} />
            </label>
            <ActionButton disabled={busy}>Apply to selected tasks</ActionButton>
          </form>
        )}
        {!rows.data && !rows.error && (
          <Notice>Loading {titles[section].toLowerCase()}…</Notice>
        )}
        {rows.data &&
          (rows.data.items.length ? (
            <ul className="crm-history">
              {rows.data.items.map((row) => {
                const task = isTask ? (row as Task) : undefined;
                const name =
                  task?.nextAction ??
                  ("operation" in row
                    ? names[row.operation]
                    : (row as ExceptionItem).category);
                return (
                  <li className="crm-stack" key={row.id}>
                    <div className="crm-inline">
                      {task && Object.values(task.actions).some(Boolean) && (
                        <input
                          type="checkbox"
                          aria-label={"Select " + name}
                          checked={checked.some(({ id }) => id === row.id)}
                          onChange={(event) =>
                            setChecked(
                              event.target.checked
                                ? [...checked, task]
                                : checked.filter(({ id }) => id !== row.id),
                            )
                          }
                        />
                      )}
                      <Link
                        className="crm-link"
                        href={"/" + section + "/" + row.id}
                      >
                        {name}
                      </Link>
                      <Badge value={row.state} />
                      {task?.overdue && (
                        <Badge value="Overdue" tone="warning" />
                      )}
                    </div>
                    {task && (
                      <span>
                        {queues.find(({ key }) => key === task.queueKey)
                          ?.label ?? label(task.queueKey)}{" "}
                        · {label(task.priority)} · Due {formatDate(task.dueAt)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Notice>
              {section === "my-tasks"
                ? "No assigned tasks match these filters."
                : section === "team-queues"
                  ? "No queue tasks match these filters."
                  : section === "approvals"
                    ? "No approval requests match these filters."
                    : "No exceptions match these filters."}
            </Notice>
          ))}
        {rows.data && (
          <Pagination
            result={rows.data}
            setPage={(next) => {
              setPage(next);
              setChecked([]);
            }}
          />
        )}
      </section>
    </>
  );
}

function Activity({
  events,
}: {
  events: {
    id: string;
    action: string;
    reason?: string;
    evidence?: string;
    outcome?: string;
    createdAt: string;
    details?: Record<string, string | null>;
  }[];
}) {
  return (
    <section className="crm-panel crm-stack">
      <h2>Activity history</h2>
      <ul className="crm-history">
        {events.map((item) => (
          <li key={item.id}>
            <div className="crm-inline">
              <Badge value={item.action} />
              <time dateTime={item.createdAt}>
                {formatDate(item.createdAt)}
              </time>
            </div>
            {item.reason && <p>{item.reason}</p>}
            {item.evidence && <p>Evidence {item.evidence}</p>}
            {item.outcome && <p>{label(item.outcome)}</p>}
            {item.details?.note && <p>{item.details.note}</p>}
            {item.details?.reason && <p>{item.details.reason}</p>}
            {item.details?.ownerId !== undefined &&
              item.details.ownerId !== item.details.oldOwnerId && (
                <p>Task owner {item.details.ownerId ?? "Unassigned"}</p>
              )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Evidence({ required }: { required?: boolean }) {
  return (
    <label>
      Evidence reference
      <input
        name="evidence"
        pattern="SYNTHETIC-[0-9]{1,8}"
        placeholder="SYNTHETIC-123"
        required={required}
      />
    </label>
  );
}
const reasonInput = (
  <label>
    Reason
    <input name="reason" required minLength={3} maxLength={500} />
  </label>
);

export function ApprovalRequest({
  base,
  target,
  revision,
  command,
  close,
}: {
  base: string;
  target: Target;
  revision: number;
  command: Record<string, unknown>;
  close: () => void;
}) {
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const item = await request<{ id: string }>(base + "/approvals", "POST", {
        target,
        targetRevision: revision,
        command,
        reason: valueOf(data, "reason"),
        evidence: valueOf(data, "evidence") || undefined,
      });
      setId(item.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="crm-panel crm-stack"
      aria-label="Request independent approval"
    >
      <h2>Request independent approval</h2>
      {id ? (
        <Notice>
          Request submitted.{" "}
          <Link className="crm-link" href={"/approvals/" + id}>
            Open approval request
          </Link>
        </Notice>
      ) : (
        <form className="crm-inline" onSubmit={submit}>
          {reasonInput}
          <Evidence />
          <ActionButton disabled={busy}>Submit approval request</ActionButton>
        </form>
      )}
      <button type="button" className="crm-secondary" onClick={close}>
        {id ? "Close" : "Cancel request"}
      </button>
      <ErrorMessage message={error} />
    </section>
  );
}

function OperationDetail({
  base,
  section,
  id,
  options,
}: {
  base: string;
  section: OperationSection;
  id: string;
  options: Options;
}) {
  const path = base + "/" + endpoint(section) + "/" + id;
  const item = useResource<Task | Approval | ExceptionItem>(path);
  const settings = useResource<QueueOptions>(base + "/queue-options");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (body.action === "redrive")
        await request(path + "/redrive", "POST", { reason: body.reason });
      else await request(path, "PATCH", body);
      item.reload();
      setMessage("Changes saved.");
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const row = item.data;
  return (
    <>
      <Back href={"/" + section}>{titles[section]}</Back>
      <ErrorMessage message={error || item.error} />
      {message && <Notice>{message}</Notice>}
      {!row && !item.error && <Notice>Loading work item…</Notice>}
      {row &&
        ("actions" in row ? (
          <TaskDetail
            key={row.revision}
            task={row}
            options={options}
            base={base}
            settings={settings.data ?? empty}
            busy={busy}
            submit={submit}
          />
        ) : "operation" in row ? (
          <ReviewDetail
            key={row.revision}
            approval={row}
            base={base}
            options={options}
            busy={busy}
            submit={submit}
          />
        ) : (
          <ExceptionDetail
            key={row.revision}
            item={row}
            busy={busy}
            submit={submit}
          />
        ))}
    </>
  );
}

type Submit = (body: Record<string, unknown>) => Promise<void>;
function ReviewDetail({
  approval,
  base,
  options,
  busy,
  submit,
}: {
  approval: Approval;
  base: string;
  options: Options;
  busy: boolean;
  submit: Submit;
}) {
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [unit, setUnit] = useState<string | null>(
    approval.command?.unitId ?? null,
  );
  const [staff, setStaff] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (action !== "resubmit" || approval.command?.action !== "assign") return;
    let current = true;
    request<{ id: string; label: string }[]>(
      base + "/staff" + (unit ? "?unit=" + unit : ""),
    )
      .then((items) => {
        if (current) setStaff(items);
      })
      .catch((failure: Error) => {
        if (current) {
          setStaff([]);
          setError(failure.message);
        }
      });
    return () => {
      current = false;
    };
  }, [base, unit, action, approval.command?.action]);
  const actions = [
    ...(approval.canDecide
      ? [
          ["approve", "Approve"],
          ["reject", "Reject"],
          ["return", "Request correction"],
        ]
      : []),
    ...(approval.canCancel ? [["cancel", "Cancel approval"]] : []),
    ...(approval.canResubmit ? [["resubmit", "Resubmit for review"]] : []),
  ];
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const reason = valueOf(data, "reason");
    const evidence = valueOf(data, "evidence") || undefined;
    if (action !== "resubmit") {
      await submit({ action, revision: approval.revision, reason, evidence });
      return;
    }
    try {
      const record = await request<{ revision: number }>(
        base + "/" + approval.target.kind + "/" + approval.target.id,
      );
      const command = { ...approval.command };
      if (command.action === "assign")
        Object.assign(command, {
          revision: record.revision,
          unitId: unit,
          ownerId: valueOf(data, "owner"),
        });
      if (command.action === "review-duplicate")
        Object.assign(command, { decision: valueOf(data, "decision") });
      await submit({
        action,
        revision: approval.revision,
        submission: {
          target: approval.target,
          targetRevision: record.revision,
          command,
          reason,
          evidence,
        },
      });
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return (
    <>
      <Heading title={names[approval.operation] ?? "Approval request"} />
      <section className="crm-panel crm-stack">
        <div className="crm-inline">
          <Badge value={approval.state} />
          <TargetLink target={approval.target} />
        </div>
        <p>Review due {formatDate(approval.expiresAt)}</p>
        {approval.reason && <p>{approval.reason}</p>}
        {approval.evidence && <p>Evidence {approval.evidence}</p>}
        {approval.command?.ownerId && (
          <p>
            Proposed lead owner <code>{approval.command.ownerId}</code>
          </p>
        )}
        {approval.command?.relatedPartyId && (
          <p>
            <TargetLink
              target={{
                kind: "customers",
                id: approval.command.relatedPartyId,
              }}
            >
              Open proposed duplicate
            </TargetLink>{" "}
            · {label(approval.command.decision ?? "")}
          </p>
        )}
        <ol className="crm-history">
          {approval.steps.map((step, index) => (
            <li key={index}>
              {step} {index < approval.step && <Badge value="Approved" />}{" "}
              {index === approval.step && approval.state === "PENDING" && (
                <Badge value="Awaiting review" />
              )}
            </li>
          ))}
        </ol>
        {actions.length > 0 && (
          <form className="crm-stack" onSubmit={save}>
            <label>
              Decision
              <select
                value={action}
                required
                onChange={(event) => setAction(event.target.value)}
              >
                <option value="">Choose a decision</option>
                {actions.map(([key, name]) => (
                  <option value={key} key={key}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {action === "resubmit" && approval.command?.action === "assign" && (
              <>
                <label>
                  Destination branch
                  <select
                    value={unit ?? ""}
                    onChange={(event) => setUnit(event.target.value || null)}
                  >
                    {options.assignmentUnits.map((id) => (
                      <option key={id ?? "company"} value={id ?? ""}>
                        {options.units.find((option) => option.id === id)
                          ?.name ?? "Company"}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Lead owner
                  <select
                    name="owner"
                    required
                    defaultValue={approval.command.ownerId}
                  >
                    <option value="">Choose an employee</option>
                    {staff.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {action === "resubmit" &&
              approval.command?.action === "review-duplicate" && (
                <label>
                  Proposed decision
                  <select
                    name="decision"
                    defaultValue={approval.command.decision}
                  >
                    <option value="LINKED">Link as duplicate</option>
                    <option value="DISTINCT">Keep distinct</option>
                  </select>
                </label>
              )}
            {action && (
              <>
                {reasonInput}
                <Evidence
                  required={
                    approval.evidenceRequired &&
                    ["approve", "resubmit"].includes(action)
                  }
                />
                <ActionButton disabled={busy}>Save decision</ActionButton>
              </>
            )}
            <ErrorMessage message={error} />
          </form>
        )}
      </section>
      <Activity events={approval.events} />
    </>
  );
}

function TaskDetail({
  task,
  base,
  settings,
  busy,
  submit,
  options,
}: {
  task: Task;
  base: string;
  settings: QueueOptions;
  busy: boolean;
  submit: Submit;
  options: Options;
}) {
  const [action, setAction] = useState("");
  const [destination, setDestination] = useState("");
  const destinationUnit =
    action === "transfer"
      ? (settings.queues.find(({ key }) => key === destination)?.unitId ??
        task.unitId)
      : task.unitId;
  const managers = useResource<{ id: string; label: string }[]>(
    task.actions.manage
      ? base + "/staff" + (destinationUnit ? "?unit=" + destinationUnit : "")
      : undefined,
  );
  const choices = [
    ...(task.actions.claim ? [["claim", "Claim task"]] : []),
    ...(task.actions.release ? [["release", "Release task"]] : []),
    ...(task.actions.work
      ? [
          ["state", "Update status"],
          ["note", "Add note"],
          ["schedule", "Change due date and next action"],
        ]
      : []),
    ...(task.actions.manage
      ? [
          ["reassign", "Reassign task"],
          ["transfer", "Transfer queue"],
        ]
      : []),
  ];
  const queues = settings.queues.filter(
    ({ unitId, categories, key }) =>
      key !== task.queueKey &&
      (unitId === null || options.assignmentUnits.includes(unitId)) &&
      categories.includes(task.category),
  );
  const available = choices.filter(
    ([key]) => key !== "transfer" || queues.length,
  );
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (key: string) => valueOf(data, key);
    const fields =
      action === "claim" || action === "release"
        ? {}
        : action === "note"
          ? { note: read("note") }
          : action === "schedule"
            ? {
                dueAt: new Date(read("dueAt")).toISOString(),
                nextAction: read("nextAction"),
              }
            : action === "state"
              ? { state: read("state"), reason: read("reason") }
              : {
                  ownerId: read("ownerId") || null,
                  reason: read("reason"),
                  ...(action === "transfer"
                    ? { queueKey: read("queueKey") }
                    : {}),
                };
    void submit({ action, revision: task.revision, ...fields });
  }
  return (
    <>
      <Heading title={task.nextAction} />
      <section className="crm-panel crm-stack">
        <div className="crm-inline">
          <Badge value={task.state} />
          <Badge value={task.priority} />
          {task.overdue && <Badge value="Overdue" />}
        </div>
        {task.target && (
          <TargetLink target={task.target}>{task.target.label}</TargetLink>
        )}
        <p>
          Due {formatDate(task.dueAt)} ·{" "}
          {settings.queues.find(({ key }) => key === task.queueKey)?.label ??
            label(task.queueKey)}{" "}
          · {label(task.category)}
        </p>
        <p>
          Assigned employee{" "}
          {managers.data?.find(({ id }) => id === task.ownerId)?.label ??
            task.ownerId ??
            "Unassigned"}
        </p>
        {available.length > 0 && (
          <form onSubmit={save} className="crm-stack">
            <label>
              Task action
              <select
                required
                value={action}
                onChange={(event) => setAction(event.target.value)}
              >
                <option value="">Choose an action</option>
                {available.map(([key, name]) => (
                  <option value={key} key={key}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {action === "state" && (
              <label>
                Status
                <select name="state" required>
                  <option value="">Choose status</option>
                  {taskStates
                    .filter(
                      (state) =>
                        state !== "PENDING" &&
                        state !== task.state &&
                        (state !== "CANCELLED" || task.actions.manage) &&
                        (state !== "IN_PROGRESS" || task.ownerId),
                    )
                    .map((state) => (
                      <option key={state} value={state}>
                        {label(state)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {action === "note" && (
              <label>
                Note
                <textarea name="note" required maxLength={500} />
              </label>
            )}
            {action === "schedule" && (
              <>
                <label>
                  Due date
                  <input name="dueAt" type="datetime-local" required />
                </label>
                <label>
                  Next action
                  <input
                    name="nextAction"
                    required
                    defaultValue={task.nextAction}
                    maxLength={500}
                  />
                </label>
              </>
            )}
            {action === "transfer" && (
              <label>
                Destination queue
                <select
                  name="queueKey"
                  required
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                >
                  <option value="">Choose queue</option>
                  {queues.map(({ key, label }) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {["reassign", "transfer"].includes(action) && (
              <label>
                Assigned employee
                <select
                  key={destinationUnit ?? "company"}
                  name="ownerId"
                  required={action === "reassign"}
                >
                  <option value="">
                    {action === "reassign" ? "Choose employee" : "Unassigned"}
                  </option>
                  {managers.data?.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {["reassign", "transfer", "state"].includes(action) && reasonInput}
            {action && available.some(([key]) => key === action) && (
              <ActionButton disabled={busy}>Save task action</ActionButton>
            )}
          </form>
        )}
      </section>
      <Activity events={task.events ?? []} />
    </>
  );
}

function ExceptionDetail({
  item,
  busy,
  submit,
}: {
  item: ExceptionItem;
  busy: boolean;
  submit: Submit;
}) {
  const [action, setAction] = useState("");
  const choices =
    item.state === "RESOLVED"
      ? [["reopen", "Reopen"]]
      : [
          ...(item.canClaim ? [["claim", "Claim exception"]] : []),
          ...(item.canRetry ? [["retry", "Retry internal operation"]] : []),
          ...(item.automation?.canRedrive
            ? [["redrive", "Re-drive automation"]]
            : []),
          ...(item.state !== "MANUAL_REVIEW"
            ? [["review", "Send to manual review"]]
            : []),
          ["resolve", "Resolve exception"],
        ];
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void submit({
      action,
      revision: item.revision,
      reason: valueOf(data, "reason"),
      evidence: valueOf(data, "evidence") || undefined,
    });
  }
  return (
    <>
      <Heading title={label(item.category)} />
      <section className="crm-panel crm-stack">
        <div className="crm-inline">
          <Badge value={item.state} />
          <Badge value={item.classification} />
        </div>
        <p>
          Queue {label(item.queueKey)} · {item.ownerId ?? "Unassigned"}
        </p>
        <p>
          Correlation ID <code>{item.correlationId}</code>
        </p>
        <p>Retry attempts {item.attempts}</p>
        {item.target && <TargetLink target={item.target} />}
        {item.automation && (
          <div className="crm-stack">
            <p>Automation event {label(item.automation.type)}</p>
            <p>
              {label(item.automation.status)} · {item.automation.attempts}{" "}
              failed attempts · {item.automation.recoveryCount} replays
            </p>
          </div>
        )}
        {item.canManage && (
          <form onSubmit={save} className="crm-stack">
            <label>
              Exception action
              <select
                value={action}
                required
                onChange={(event) => setAction(event.target.value)}
              >
                <option value="">Choose action</option>
                {choices.map(([key, name]) => (
                  <option value={key} key={key}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {action && (
              <>
                {reasonInput}
                <Evidence
                  required={action === "resolve" || action === "reopen"}
                />
                <ActionButton disabled={busy}>
                  Save exception action
                </ActionButton>
              </>
            )}
          </form>
        )}
      </section>
      <Activity events={item.events} />
    </>
  );
}

export function RecordQueueHistory({
  base,
  target,
  unitId,
  canWrite,
  canManage,
}: {
  base: string;
  target: Target;
  unitId: string | null;
  canWrite: boolean;
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rows = useResource<Page<Task>>(
    open ? base + "/queue-tasks?target=" + target.id : undefined,
  );
  const settings = useResource<QueueOptions>(
    open ? base + "/queue-options" : undefined,
  );
  const [queueKey, setQueue] = useState("");
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const queues =
    settings.data?.queues.filter(
      (queue) => queue.unitId === null || queue.unitId === unitId,
    ) ?? [];
  const exceptions =
    settings.data?.exceptions.filter(
      ({ queueKey, operation }) =>
        queues.some(({ key }) => queueKey === key) &&
        (operation !== "ENQUIRY_CORRECTION" || target.kind === "enquiries"),
    ) ?? [];
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (key: string) => valueOf(data, key);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "task") {
        await request(base + "/queue-tasks", "POST", {
          target,
          queueKey,
          category: read("category"),
          priority: read("priority"),
          ownerId: null,
          dueAt: new Date(read("dueAt")).toISOString(),
          nextAction: read("nextAction"),
        });
        rows.reload();
        setMessage("Task created.");
      } else {
        const item = await request<{ id: string }>(
          base + "/exceptions",
          "POST",
          {
            target,
            category: read("category"),
            classification: read("classification"),
            reason: read("reason"),
          },
        );
        setMessage("Exception recorded.");
        setMode("exception:" + item.id);
        return;
      }
      setMode("");
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="crm-panel crm-stack"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Queue task history</summary>
      <ErrorMessage message={error || rows.error} />
      {message && (
        <Notice>
          {message}{" "}
          {mode.startsWith("exception:") && (
            <Link href={"/exceptions/" + mode.slice(10)}>Open exception</Link>
          )}
        </Notice>
      )}
      {rows.data &&
        (rows.data.items.length ? (
          <ul className="crm-history">
            {rows.data.items.map((task) => (
              <li key={task.id} className="crm-inline">
                <Link className="crm-link" href={"/team-queues/" + task.id}>
                  {task.nextAction}
                </Link>
                <Badge value={task.state} />
                <span>Due {formatDate(task.dueAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No queue tasks for this record.</p>
        ))}
      <div className="crm-inline">
        {canWrite && queues.length > 0 && (
          <button
            type="button"
            className="crm-secondary"
            onClick={() => setMode("task")}
          >
            Create queue task
          </button>
        )}
        {canManage && exceptions.length > 0 && (
          <button
            type="button"
            className="crm-secondary"
            onClick={() => setMode("exception")}
          >
            Record exception
          </button>
        )}
      </div>
      {(mode === "task" || mode === "exception") && (
        <form className="crm-stack" onSubmit={create}>
          {mode === "task" ? (
            <>
              <label>
                Queue
                <select
                  value={queueKey}
                  required
                  onChange={(event) => setQueue(event.target.value)}
                >
                  <option value="">Choose a queue</option>
                  {queues.map(({ key, label }) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select name="category" required>
                  <option value="">Choose a category</option>
                  {queues
                    .find(({ key }) => key === queueKey)
                    ?.categories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                </select>
              </label>
              <label>
                Priority
                <select name="priority" defaultValue="NORMAL">
                  {workPriorities.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
              <label>
                Due date
                <input type="datetime-local" name="dueAt" required />
              </label>
              <label>
                Next action
                <input name="nextAction" required maxLength={500} />
              </label>
            </>
          ) : (
            <>
              <label>
                Exception category
                <select name="category" required>
                  <option value="">Choose a category</option>
                  {exceptions.map(({ key, label }) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Failure classification
                <select name="classification" required>
                  <option value="">Choose classification</option>
                  <option value="INTERNAL_TRANSIENT">Internal transient</option>
                  <option value="VALIDATION">Validation</option>
                  <option value="AMBIGUOUS_EXTERNAL">
                    Ambiguous external outcome
                  </option>
                </select>
              </label>
              {reasonInput}
            </>
          )}
          <div className="crm-inline">
            <ActionButton disabled={busy}>
              Save {mode === "task" ? "task" : "exception"}
            </ActionButton>
            <button
              type="button"
              className="crm-secondary"
              onClick={() => setMode("")}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </details>
  );
}
