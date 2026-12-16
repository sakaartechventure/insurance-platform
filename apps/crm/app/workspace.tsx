"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  Building2,
  CalendarClock,
  Columns3,
  ContactRound,
  Inbox,
  LogOut,
  PanelsTopLeft,
  Search,
  Target,
  UsersRound,
  ListTodo,
  ListChecks,
  ShieldCheck,
  TriangleAlert,
  Bell,
} from "lucide-react";
import { buttonVariants } from "@insurance/ui";
import {
  ApiError,
  parseCrmRoute,
  isOperation,
  type OperationSection,
  request,
  type Collection,
  type Customer,
  type CustomerRow,
  type Item,
  type Options,
  type Page,
  type Section,
  type Work,
  type WorkRow,
} from "./crm-api";
import {
  Assignment,
  CustomerDetail,
  EnquiryEditor,
  CustomerEditor,
  WorkDetail,
} from "./workspace-views";

import { OperationsView } from "./operations-views";

const menu = [
  ["customers", "Customers", ContactRound],
  ["enquiries", "Enquiries", Inbox],
  ["leads", "Leads", Target],
  ["pipeline", "Sales pipeline", Columns3],
  ["followups", "Follow-ups", CalendarClock],
  ["assignments", "Assignments", UsersRound],
  ["my-tasks", "My Tasks", ListTodo],
  ["team-queues", "Team Queues", ListChecks],
  ["approvals", "Approval Inbox", ShieldCheck],
  ["exceptions", "Exception Queue", TriangleAlert],
  ["notifications", "Notifications", Bell],
] as const;
const headings: Record<Exclude<Section, OperationSection>, string> = {
  customers: "Customer directory",
  enquiries: "Enquiry directory",
  leads: "Lead directory",
  pipeline: "Sales pipeline",
  followups: "Follow-ups",
  assignments: "Assignments",
  notifications: "Notifications",
};
const descriptions: Record<Exclude<Section, OperationSection>, string> = {
  customers: "Find customers, maintain profiles, and review relationships.",
  enquiries: "Capture new insurance requirements and manage saved drafts.",
  leads: "Review qualified enquiries, ownership, and next actions.",
  pipeline: "Review lead counts by sales stage and pipeline version.",
  followups: "Review open tasks by due date across enquiries and leads.",
  assignments: "Assign selected leads to an employee in an eligible unit.",
  notifications: "Review your internal notifications.",
};
const kinds = { customers: "Customer", enquiries: "Enquiry", leads: "Lead" };
const flag = (value?: string | null) =>
  (value ?? "Unspecified").toLowerCase().replaceAll("_", " ");
export const formatDate = (value?: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
export function Badge({
  value,
  tone,
}: {
  value?: string | null;
  tone?: string;
}) {
  return <span className={"crm-badge " + (tone ?? "")}>{flag(value)}</span>;
}

export function ActionButton({
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={buttonVariants({
        variant: "default",
        className: "crm-action " + (rest.className ?? ""),
      })}
    >
      {children}
    </button>
  );
}
export function ActionLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={buttonVariants({
        variant: "default",
        className: "crm-action",
      })}
    >
      {children}
    </Link>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="crm-notice" role="status">
      {children}
    </p>
  );
}
export function ErrorMessage({ message }: { message: string }) {
  return (
    message && (
      <p className="crm-error" role="alert">
        {message}
      </p>
    )
  );
}
export function Heading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="crm-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions}
    </div>
  );
}

type Session = {
  email: string;
  mfaRequired: boolean;
  enrolledAt: string | null;
  assuranceUntil: string | null;
};

function SignIn({
  session,
  refresh,
}: {
  session: Session | null;
  refresh: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (session?.mfaRequired) {
        const challenge = await request<{ id?: string; challengeId?: string }>(
          "/session/mfa/challenge",
          "POST",
        );
        await request("/session/mfa/verify", "POST", {
          challengeId: challenge.challengeId ?? challenge.id,
          code: String(data.get("code")),
        });
      } else {
        await request("/session", "POST", {
          email: String(data.get("email")),
          password: String(data.get("password")),
        });
      }
      await refresh();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="crm-sign-in">
      <section className="crm-panel">
        <span className="crm-mark">
          <PanelsTopLeft size={22} />
        </span>
        <h1>Employee CRM</h1>
        <p>Sign in to work with synthetic customers, enquiries, and leads.</p>
        <form onSubmit={submit} className="crm-stack">
          {session?.mfaRequired ? (
            <label>
              Authenticator code
              <input
                name="code"
                required
                pattern="[0-9]{6}"
                autoComplete="one-time-code"
                inputMode="numeric"
              />
            </label>
          ) : (
            <>
              <label>
                Email
                <input
                  name="email"
                  required
                  type="email"
                  autoComplete="username"
                />
              </label>
              <label>
                Password
                <input
                  name="password"
                  required
                  type="password"
                  autoComplete="current-password"
                />
              </label>
            </>
          )}
          <ErrorMessage message={error} />
          <ActionButton disabled={busy}>
            {session?.mfaRequired ? "Verify" : "Sign in"}{" "}
            <ArrowRight size={16} />
          </ActionButton>
        </form>
        {session?.mfaRequired && (
          <button
            className="crm-secondary"
            onClick={async () => {
              try {
                await request("/session/logout", "POST");
                await refresh();
              } catch (problem) {
                setError((problem as Error).message);
              }
            }}
          >
            Use a different account
          </button>
        )}
      </section>
    </main>
  );
}

export function CrmApp() {
  const pathname = usePathname();
  const route = parseCrmRoute(pathname.split("/").filter(Boolean));
  return route && <Workspace {...route} />;
}

function Workspace({
  section,
  id,
  editing = false,
}: {
  section: Section;
  id?: string;
  editing?: boolean;
}) {
  const [session, setSession] = useState<Session | null>();
  const [companies, setCompanies] = useState<Item[]>([]);
  const [company, setCompany] = useState("");
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState("");
  const [challenge, setChallenge] = useState(false);
  const reset = useCallback(() => {
    setOptions(undefined);
    setCompanies([]);
    setCompany("");
    setSession(null);
    setError("");
    setChallenge(false);
  }, []);
  const refresh = useCallback(async () => {
    try {
      setSession(await request<Session>("/session"));
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) reset();
      else setError((problem as Error).message);
    }
  }, [reset]);
  useEffect(() => {
    void refresh();
    window.addEventListener("crm-session-expired", reset);
    return () => window.removeEventListener("crm-session-expired", reset);
  }, [refresh, reset]);
  useEffect(() => {
    if (!session || session.mfaRequired) return;
    let current = true;
    request<Item[]>("/crm/organizations")
      .then((items) => {
        if (!current) return;
        setCompanies(items);
        const previous = sessionStorage.getItem("crm-organization");
        setCompany(
          items.find(({ id }) => id === previous)?.id ?? items[0]?.id ?? "",
        );
      })
      .catch((problem: Error) => {
        if (current) setError(problem.message);
      });
    return () => {
      current = false;
    };
  }, [session]);
  const base = "/crm/" + company;
  useEffect(() => {
    if (!company) return;
    let current = true;
    request<Options>(base + "/options")
      .then((value) => {
        if (current) setOptions(value);
      })
      .catch((problem: Error) => {
        if (current) setError(problem.message);
      });
    return () => {
      current = false;
    };
  }, [base, company]);
  async function logout() {
    try {
      await request("/session/logout", "POST");
      reset();
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) reset();
      else setError((problem as Error).message);
    }
  }
  if (session === undefined)
    return (
      <main className="crm-sign-in">
        <section className="crm-panel">
          <h1>Employee CRM</h1>
          <ErrorMessage message={error} />
          {!error && <Notice>Checking session…</Notice>}
        </section>
      </main>
    );
  if (!session || session.mfaRequired)
    return <SignIn session={session} refresh={refresh} />;

  return (
    <div className="crm-shell">
      <aside className="crm-side">
        <Link href="/customers" className="crm-brand">
          <span className="crm-mark">
            <PanelsTopLeft size={19} />
          </span>{" "}
          <span>Employee CRM</span>
        </Link>
        <nav aria-label="CRM navigation">
          {menu.map(([href, label, Icon]) => (
            <Link
              key={href}
              href={"/" + href}
              aria-current={href === section ? "page" : undefined}
            >
              <Icon size={18} />
              {label}
            </Link>
          ))}
        </nav>
        <span className="crm-local">Synthetic workspace</span>
      </aside>
      <div className="crm-main">
        <header className="crm-top">
          {companies.length > 0 ? (
            <label className="crm-company">
              <Building2 size={17} aria-hidden="true" />
              <span className="sr-only">Organization</span>
              <select
                value={company}
                onChange={(event) => {
                  const value = event.target.value;
                  setOptions(undefined);
                  setCompany(value);
                  setError("");
                  sessionStorage.setItem("crm-organization", value);
                }}
              >
                {companies.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span>Employee workspace</span>
          )}
          <div className="crm-account">
            {session.enrolledAt && (
              <button
                className="crm-link"
                onClick={() => setChallenge(!challenge)}
              >
                {session.assuranceUntil &&
                new Date(session.assuranceUntil).getTime() > Date.now()
                  ? "Verification active"
                  : "Verify for protected actions"}
              </button>
            )}
            <button
              aria-label="Sign out"
              title="Sign out"
              className="crm-icon"
              onClick={logout}
            >
              <LogOut size={18} />
            </button>
          </div>
        </header>
        <main className="crm-content">
          <ErrorMessage message={error} />
          {challenge && (
            <Verification
              onDone={async () => {
                setOptions(await request<Options>(base + "/options"));
                await refresh();
                setChallenge(false);
              }}
            />
          )}
          {company && options ? (
            <Content
              key={
                company +
                "/" +
                section +
                "/" +
                (id ?? "") +
                "/" +
                editing +
                "/" +
                (session.assuranceUntil ?? "")
              }
              {...{ section, id, editing, options, base }}
            />
          ) : (
            !error && (
              <>
                <Heading title="Employee CRM" />
                <Notice>
                  {company
                    ? "Loading workspace…"
                    : "No authorized CRM organization is available for this account."}
                </Notice>
              </>
            )
          )}
        </main>
      </div>
    </div>
  );
}

function Verification({ onDone }: { onDone: () => Promise<void> }) {
  const [error, setError] = useState("");
  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get("code");
    try {
      const { id } = await request<{ id: string }>(
        "/session/mfa/challenge",
        "POST",
      );
      await request("/session/mfa/verify", "POST", { challengeId: id, code });
      await onDone();
    } catch (problem) {
      setError((problem as Error).message);
    }
  }
  return (
    <form onSubmit={verify} className="crm-panel crm-inline">
      <label>
        Authenticator code
        <input
          name="code"
          required
          pattern="[0-9]{6}"
          inputMode="numeric"
          autoComplete="one-time-code"
        />
      </label>
      <ActionButton>Verify</ActionButton>
      <ErrorMessage message={error} />
    </form>
  );
}

type Notification = {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

function NotificationInbox({ base }: { base: string }) {
  const endpoint = base + "/notifications";
  const [items, setItems] = useState<Notification[]>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    let active = true;
    request<Notification[]>(endpoint)
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((error: Error) => {
        if (active) setFailure(error.message);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);
  async function mark(item: Notification) {
    setBusy(true);
    setFailure("");
    try {
      await request(
        endpoint + "/" + item.id + (item.readAt ? "/unread" : "/read"),
        "PATCH",
      );
      setItems(await request<Notification[]>(endpoint));
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const visible = items?.filter((item) => !unread || !item.readAt);
  return (
    <>
      <Heading title="Notifications" />
      <ErrorMessage message={failure} />
      <section className="crm-panel crm-stack" aria-label="Notification inbox">
        <label className="crm-inline">
          <input
            type="checkbox"
            checked={unread}
            onChange={(event) => setUnread(event.target.checked)}
          />
          Unread only
        </label>
        {!items && !failure && <Notice>Loading notifications…</Notice>}
        {visible?.length === 0 && (
          <p>{unread ? "No unread notifications." : "No notifications."}</p>
        )}
        {visible?.map((item) => (
          <article className="crm-panel crm-stack" key={item.id}>
            <div className="crm-inline">
              <h2>{item.title}</h2>
              <Badge value={item.readAt ? "READ" : "UNREAD"} />
            </div>
            <p>{item.message}</p>
            <p>{new Date(item.createdAt).toLocaleString()}</p>
            <div>
              <ActionButton disabled={busy} onClick={() => void mark(item)}>
                {item.readAt ? "Mark unread" : "Mark read"}
              </ActionButton>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}

function Content({
  section,
  id,
  editing,
  options,
  base,
}: {
  section: Section;
  id?: string;
  editing: boolean;
  options: Options;
  base: string;
}) {
  if (isOperation(section))
    return <OperationsView {...{ section, id, base, options }} />;
  if (section === "pipeline") return <PipelineView base={base} />;
  if (section === "followups") return <Followups base={base} />;
  if (section === "notifications") return <NotificationInbox base={base} />;
  if (!id || section === "assignments")
    return <Directory section={section} base={base} options={options} />;
  if (id === "new")
    return section === "customers" ? (
      <CustomerEditor options={options} base={base} />
    ) : (
      <EnquiryEditor options={options} base={base} />
    );
  return (
    <RecordView
      section={section}
      id={id}
      editing={editing}
      options={options}
      base={base}
    />
  );
}

function RecordView({
  section,
  id,
  editing,
  options,
  base,
}: {
  section: Collection;
  id: string;
  editing: boolean;
  options: Options;
  base: string;
}) {
  const [record, setRecord] = useState<Customer | Work>();
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setRecord(
        await request<Customer | Work>(base + "/" + section + "/" + id),
      );
      setError("");
    } catch (problem) {
      if (
        problem instanceof ApiError &&
        [401, 403, 404].includes(problem.status)
      ) {
        setRecord(undefined);
        setError(problem.message);
      }
      throw problem;
    }
  }, [base, section, id]);
  useEffect(() => {
    reload().catch((problem: Error) => setError(problem.message));
  }, [reload]);
  if (!record)
    return (
      <>
        <Heading title={kinds[section]} />
        <ErrorMessage message={error} />
        {!error && <Notice>Loading record…</Notice>}
      </>
    );
  if (section === "customers") {
    const customer = record as Customer;
    return editing && customer.canWrite ? (
      <CustomerEditor customer={customer} options={options} base={base} />
    ) : (
      <CustomerDetail
        customer={customer}
        options={options}
        base={base}
        reload={reload}
      />
    );
  }
  const work = record as Work;
  return editing &&
    section === "enquiries" &&
    work.canWrite &&
    work.enquiryState !== "CONVERTED" ? (
    <EnquiryEditor enquiry={work} options={options} base={base} />
  ) : (
    <WorkDetail work={work} options={options} base={base} reload={reload} />
  );
}

export function Pagination({
  result,
  setPage,
}: {
  result: Page<unknown>;
  setPage: (page: number) => void;
}) {
  return (
    result.total > result.size && (
      <div className="crm-pagination">
        <button
          className="crm-secondary"
          disabled={result.page <= 1}
          onClick={() => setPage(result.page - 1)}
        >
          Previous
        </button>
        <span>
          Page {result.page} of {Math.ceil(result.total / result.size)}
        </span>
        <button
          className="crm-secondary"
          disabled={result.page * result.size >= result.total}
          onClick={() => setPage(result.page + 1)}
        >
          Next
        </button>
      </div>
    )
  );
}

function Directory({
  section,
  options,
  base,
}: {
  section: Collection | "assignments";
  options: Options;
  base: string;
}) {
  const kind = section === "assignments" ? "leads" : section;
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [unit, setUnit] = useState("");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<WorkRow[]>([]);
  const [result, setResult] = useState<Page<CustomerRow | WorkRow>>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ q, sort, page: String(page) });
    if (status) query.set("status", status);
    if (source) query.set("source", source);
    if (unit) query.set("unit", unit);
    request<Page<CustomerRow | WorkRow>>(base + "/" + kind + "?" + query)
      .then((items) => {
        if (current) {
          setResult(items);
          setError("");
        }
      })
      .catch((problem: Error) => {
        if (current) {
          setResult(undefined);
          setError(problem.message);
        }
      });
    return () => {
      current = false;
    };
  }, [base, kind, page, q, sort, source, status, unit, version]);
  const stages = options.pipeline?.stages ?? [];
  const statuses =
    kind === "customers"
      ? ["ACTIVE", "PROSPECT", "INACTIVE"].map((key) => ({
          key,
          label: flag(key),
        }))
      : kind === "enquiries"
        ? ["DRAFT", "OPEN", "CLOSED", "CONVERTED"].map((key) => ({
            key,
            label: flag(key),
          }))
        : stages;
  const unitName = (id: string | null | undefined) =>
    id
      ? (options.units.find((unit) => unit.id === id)?.name ?? "Assigned unit")
      : id === null
        ? "Company"
        : "—";
  const update = (set: (value: string) => void, value: string) => {
    set(value);
    setPage(1);
    setSelected([]);
  };
  return (
    <>
      <Heading
        title={headings[section]}
        description={descriptions[section]}
        actions={
          kind !== "leads" && options.creationUnits.length > 0 ? (
            <ActionLink href={"/" + kind + "/new"}>
              New {kinds[kind].toLowerCase()}
            </ActionLink>
          ) : undefined
        }
      />
      <section className="crm-panel crm-directory">
        <div className="crm-filters">
          <label className="crm-search">
            <span>Search</span>
            <span>
              <Search size={17} aria-hidden="true" />
              <input
                placeholder={
                  kind === "customers"
                    ? "Name or customer ID"
                    : "Customer, requirement, or record ID"
                }
                value={q}
                onChange={(event) => update(setQ, event.target.value)}
              />
            </span>
          </label>
          <label>
            {kind === "leads" ? "Stage" : "Status"}
            <select
              value={status}
              onChange={(event) => update(setStatus, event.target.value)}
            >
              <option value="">All</option>
              {statuses.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {kind !== "customers" && (
            <label>
              Source
              <select
                value={source}
                onChange={(event) => update(setSource, event.target.value)}
              >
                <option value="">All</option>
                {["WEBSITE", "POSP", "EMPLOYEE", "REFERRAL", "OFFLINE"].map(
                  (value) => (
                    <option key={value} value={value}>
                      {flag(value)}
                    </option>
                  ),
                )}
              </select>
            </label>
          )}
          <label>
            Unit
            <select
              value={unit}
              onChange={(event) => update(setUnit, event.target.value)}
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
            Sort
            <select
              value={sort}
              onChange={(event) => update(setSort, event.target.value)}
            >
              <option value="recent">Recently updated</option>
              <option value="oldest">Oldest updated</option>
            </select>
          </label>
        </div>
        <ErrorMessage message={error} />
        {result?.items.length ? (
          <>
            <div className="crm-results">
              <strong>
                {result.total} {result.total === 1 ? "record" : "records"}
              </strong>
            </div>
            <table className="crm-table">
              <thead>
                <tr>
                  {section === "assignments" && <th scope="col">Select</th>}
                  <th scope="col">
                    {kind === "customers"
                      ? "Customer"
                      : "Insurance requirement"}
                  </th>
                  <th scope="col">
                    {kind === "customers" ? "Type" : "Source"}
                  </th>
                  <th scope="col">{kind === "leads" ? "Stage" : "Status"}</th>
                  <th scope="col">Unit</th>
                  <th scope="col">
                    {kind === "leads" ? "Next action" : "Updated"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((row) => {
                  const customer = "type" in row;
                  const title = customer
                    ? row.name
                    : (row.requirement ?? "Incomplete enquiry");
                  const state = customer
                    ? row.status
                    : row.kind === "LEAD"
                      ? (row.stageLabel ?? row.stage)
                      : row.enquiryState;
                  const secondary = customer
                    ? row.id.slice(0, 8)
                    : (row.customer ?? row.id.slice(0, 8));
                  return (
                    <tr key={row.id}>
                      {section === "assignments" && (
                        <td data-label="Select">
                          {!customer && row.canAssign && (
                            <input
                              type="checkbox"
                              aria-label={"Select " + secondary}
                              checked={selected.some(({ id }) => id === row.id)}
                              onChange={(event) =>
                                setSelected(
                                  event.target.checked
                                    ? [...selected, row]
                                    : selected.filter(
                                        ({ id }) => id !== row.id,
                                      ),
                                )
                              }
                            />
                          )}
                        </td>
                      )}
                      <td className="crm-record-cell">
                        <Link href={"/" + kind + "/" + row.id}>{title}</Link>
                        <small>{secondary}</small>
                      </td>
                      <td data-label={customer ? "Type" : "Source"}>
                        {flag(customer ? row.type : row.source)}
                      </td>
                      <td data-label="Status">
                        <Badge
                          value={state}
                          tone={
                            state === "ACTIVE" || state === "OPEN"
                              ? "positive"
                              : ""
                          }
                        />
                      </td>
                      <td data-label="Unit">{unitName(row.unitId)}</td>
                      <td
                        data-label={
                          kind === "leads" ? "Next action" : "Updated"
                        }
                      >
                        {formatDate(
                          !customer && kind === "leads"
                            ? row.nextAction
                            : row.updatedAt,
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pagination
              result={result}
              setPage={(page) => {
                setPage(page);
                setSelected([]);
              }}
            />
          </>
        ) : (
          !error && (
            <Notice>
              {result ? "No records match these filters." : "Loading records…"}
            </Notice>
          )
        )}
      </section>
      {section === "assignments" && selected.length > 0 && (
        <Assignment
          base={base}
          options={options}
          initialUnit={selected[0]?.unitId ?? null}
          onAssign={async (ownerId, unitId) => {
            await request(base + "/leads/bulk-assignment", "POST", {
              ownerId,
              unitId,
              records: selected.map(({ id, revision }) => ({ id, revision })),
            });
            setSelected([]);
            setVersion(version + 1);
          }}
          title={
            "Assign " +
            selected.length +
            " selected " +
            (selected.length === 1 ? "lead" : "leads")
          }
        />
      )}
    </>
  );
}

function PipelineView({ base }: { base: string }) {
  const [data, setData] = useState<
    {
      id: string;
      current: boolean;
      stages: { key: string; label: string; count: number }[];
    }[]
  >();
  const [error, setError] = useState("");
  useEffect(() => {
    request<typeof data>(base + "/pipeline")
      .then(setData)
      .catch((problem: Error) => setError(problem.message));
  }, [base]);
  return (
    <>
      <Heading
        title={headings.pipeline}
        description={descriptions.pipeline}
        actions={<ActionLink href="/leads">Open lead directory</ActionLink>}
      />
      <ErrorMessage message={error} />
      {data?.length
        ? data.map((board) => (
            <section key={board.id} className="crm-panel">
              <h2>{board.current ? "Current pipeline" : "Earlier pipeline"}</h2>
              <div className="crm-board">
                {board.stages.map((stage) => (
                  <article key={stage.key}>
                    <h3>{stage.label}</h3>
                    <strong>{stage.count}</strong>
                    <p>{stage.count === 1 ? "lead" : "leads"}</p>
                  </article>
                ))}
              </div>
            </section>
          ))
        : !error && (
            <Notice>
              {data
                ? "Publish a pipeline configuration to start converting enquiries."
                : "Loading pipeline…"}
            </Notice>
          )}
    </>
  );
}

function Followups({ base }: { base: string }) {
  const [result, setResult] =
    useState<
      Page<{ id: string; label: string; dueAt: string; work: WorkRow }>
    >();
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    request<typeof result>(base + "/followups?page=" + page)
      .then(setResult)
      .catch((problem: Error) => setError(problem.message));
  }, [base, page]);
  return (
    <>
      <Heading
        title={headings.followups}
        description={descriptions.followups}
      />
      <section className="crm-panel">
        <ErrorMessage message={error} />
        {result?.items.length ? (
          <>
            <ul className="crm-events">
              {result.items.map((task) => (
                <li key={task.id}>
                  <Link
                    href={
                      "/" +
                      (task.work.kind === "LEAD" ? "leads" : "enquiries") +
                      "/" +
                      task.work.id
                    }
                  >
                    {task.label}
                  </Link>
                  <span>{formatDate(task.dueAt)}</span>
                </li>
              ))}
            </ul>
            <Pagination result={result} setPage={setPage} />
          </>
        ) : (
          !error && (
            <Notice>
              {result
                ? "There are no open follow-ups in your scope."
                : "Loading follow-ups…"}
            </Notice>
          )
        )}
      </section>
    </>
  );
}

export function Back({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link className="crm-back" href={href}>
      ← {children}
    </Link>
  );
}

export function useAfterSave() {
  const router = useRouter();
  return (path: string) => router.push(path);
}
