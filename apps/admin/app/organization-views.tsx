"use client";
import {
  Building2,
  ChevronRight,
  GitFork,
  Layers3,
  Plus,
  Search,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type {
  Api,
  Assignment,
  Capability,
  Page,
  Person,
  Profile,
  Unit,
} from "./workspace-api";
import { formatAdminDate, ScrollTable } from "./admin-presentation";

export function useResource<T>(api: Api, path: string, revision = 0) {
  const [result, setResult] = useState<{
    path: string;
    revision: number;
    value?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setResult({ path, revision, value });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ path, revision, error: error.message });
      });
    return () => controller.abort();
  }, [api, path, revision]);
  return result?.path === path && result.revision === revision
    ? result
    : undefined;
}

export function Heading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <p className="subtitle">{description}</p>
      </div>
      {action}
    </div>
  );
}

export function State({
  result,
  children,
}: {
  result?: { error?: string };
  children: ReactNode;
}) {
  if (!result)
    return (
      <div role="status" className="panel skeleton">
        <span className="sr-only">Loading…</span>
        <i />
        <i />
        <i />
      </div>
    );
  if (result.error)
    return (
      <p role="alert" className="notice error">
        {result.error}
      </p>
    );
  return children;
}

export function Dialog({
  title,
  submitLabel,
  onClose,
  onSave,
  children,
  noValidate,
}: {
  title: string;
  submitLabel: string;
  onClose: () => void;
  onSave: (data: FormData) => Promise<void>;
  children: ReactNode;
  noValidate?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const target = dialog.current;
    target?.showModal();
    return () => target?.close();
  }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await onSave(new FormData(event.currentTarget));
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Save failed");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <form onSubmit={save} noValidate={noValidate}>
        <h2 id="dialog-title">{title}</h2>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-fields">{children}</div>
        <div className="dialog-actions">
          <button
            className="button"
            type="button"
            onClick={onClose}
            disabled={pending}
          >
            Cancel
          </button>
          <button className="button primary" disabled={pending}>
            {pending ? "Saving…" : submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Contacts({ item }: { item?: Profile }) {
  return (
    <>
      <label>
        Email
        <input
          name="email"
          type="email"
          maxLength={254}
          defaultValue={item?.email ?? ""}
        />
      </label>
      <label>
        Phone
        <input
          name="phone"
          type="tel"
          maxLength={40}
          defaultValue={item?.phone ?? ""}
        />
      </label>
      <label className="wide">
        Address
        <textarea
          name="address"
          maxLength={500}
          defaultValue={item?.address ?? ""}
        />
      </label>
    </>
  );
}

const field = (data: FormData, name: string) =>
  String(data.get(name) ?? "").trim();
const contacts = (data: FormData) => ({
  email: field(data, "email") || null,
  phone: field(data, "phone") || null,
  address: field(data, "address") || null,
});
const send = (method: string, data: unknown) => ({
  method,
  body: JSON.stringify(data),
});
const activeLabel = (active: boolean) => (
  <span className={active ? "status active" : "status"}>
    {active ? "Active" : "Inactive"}
  </span>
);

function ProfileView({
  api,
  base,
  editable,
}: {
  api: Api;
  base: string;
  editable: boolean;
}) {
  const [revision, refresh] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "status">();
  const [message, setMessage] = useState("");
  const result = useResource<Profile>(api, base + "/profile", revision);
  const item = result?.value;
  return (
    <>
      <Heading
        title="Company profile"
        description="Company identity, contact information, and operational status."
        action={
          editable &&
          item && (
            <button
              className="button primary"
              onClick={() => setDialog("edit")}
            >
              Edit profile
            </button>
          )
        }
      />
      {message && (
        <p className="notice success" role="status">
          {message}
        </p>
      )}
      <State result={result}>
        {item && (
          <section className="panel">
            <div className="panel-heading">
              <div className="section-icon">
                <Building2 size={21} />
              </div>
              <div>
                <h2>{item.name}</h2>
                <p>{item.code}</p>
              </div>
              {activeLabel(item.active)}
            </div>
            <dl className="details">
              <div>
                <dt>Email</dt>
                <dd>{item.email ?? "—"}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{item.phone ?? "—"}</dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{item.address ?? "—"}</dd>
              </div>
            </dl>
            {editable && (
              <div className="panel-footer danger-section">
                <div>
                  <h3>Operational status</h3>
                  <p>
                    Manage whether this company can accept active units and
                    assignments.
                  </p>
                </div>
                <button
                  className={item.active ? "button danger" : "button"}
                  onClick={() => setDialog("status")}
                >
                  {item.active ? "Deactivate company" : "Activate company"}
                </button>
              </div>
            )}
          </section>
        )}
      </State>
      {dialog && item && (
        <Dialog
          title={
            dialog === "edit"
              ? "Edit company profile"
              : item.active
                ? "Deactivate company"
                : "Activate company"
          }
          submitLabel={
            dialog === "edit" ? "Save profile" : "Confirm status change"
          }
          onClose={() => setDialog(undefined)}
          onSave={async (data) => {
            await api(
              base + "/profile",
              send(
                "PATCH",
                dialog === "edit"
                  ? { name: field(data, "name"), ...contacts(data) }
                  : { name: item.name, active: !item.active },
              ),
            );
            setMessage(
              dialog === "edit"
                ? "Company profile updated."
                : "Company status updated.",
            );
            refresh((n) => n + 1);
          }}
        >
          {dialog === "edit" ? (
            <>
              <label className="wide">
                Company name
                <input
                  name="name"
                  required
                  maxLength={160}
                  defaultValue={item.name}
                />
              </label>
              <Contacts item={item} />
            </>
          ) : (
            <p className="wide">
              Change the status of <strong>{item.name}</strong> to{" "}
              {item.active ? "inactive" : "active"}?
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

export function Pagination({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (value: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pagination">
      <span>
        {total} {total === 1 ? "record" : "records"} · Page {page} of {pages}
      </span>
      <div>
        <button
          className="button"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </button>
        <button
          className="button"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

function UnitView({
  api,
  base,
  branches,
  canWrite,
}: {
  api: Api;
  base: string;
  branches: boolean;
  canWrite: (unitId?: string) => boolean;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("name:asc");
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [message, setMessage] = useState("");
  const [edit, setEdit] = useState<{ unit?: Unit; statusOnly?: boolean }>();
  const [sortKey, direction] = sort.split(":");
  const query = new URLSearchParams({
    page: String(page),
    sort: sortKey ?? "name",
    direction: direction ?? "asc",
  });
  if (search.trim()) query.set("search", search.trim());
  if (status) query.set("status", status);
  if (branches || kind) query.set("kind", branches ? "branch" : kind);
  const result = useResource<Page<Unit>>(
    api,
    base + "/units?" + query,
    revision,
  );
  const hierarchy = useResource<Unit[]>(api, base + "/hierarchy", revision);
  const units = hierarchy?.value ?? [];
  const label = branches ? "branch" : "unit";
  const kinds = [...new Set(units.map((unit) => unit.kind))].sort();
  const selected = edit?.unit;
  return (
    <>
      <Heading
        title={branches ? "Branches" : "Departments & units"}
        description={
          branches
            ? "Manage branch codes, contacts, and operational status."
            : "Configure departments, teams, and other organizational units."
        }
        action={
          canWrite() && (
            <button className="button primary" onClick={() => setEdit({})}>
              <Plus size={17} />
              Add {label}
            </button>
          )
        }
      />
      {message && (
        <p className="notice success" role="status">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="filters">
          <label className="search">
            <Search size={17} />
            <span className="sr-only">Search units</span>
            <input
              value={search}
              placeholder="Search by name or code"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          {!branches && (
            <label>
              <span className="sr-only">Unit type</span>
              <select
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All types</option>
                {kinds.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span className="sr-only">Status filter</span>
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>
            <span className="sr-only">Sort units</span>
            <select
              value={sort}
              onChange={(event) => {
                setSort(event.target.value);
                setPage(1);
              }}
            >
              <option value="name:asc">Name A–Z</option>
              <option value="name:desc">Name Z–A</option>
              <option value="code:asc">Code A–Z</option>
              <option value="kind:asc">Type A–Z</option>
            </select>
          </label>
        </div>
        <State result={result}>
          {result?.value && (
            <>
              {result.value.items.length ? (
                <ScrollTable
                  label={branches ? "Branches" : "Departments and units"}
                >
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Code</th>
                        <th>{branches ? "Contact" : "Type"}</th>
                        <th>Parent</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.value.items.map((unit) => (
                        <tr key={unit.id}>
                          <th scope="row">{unit.name}</th>
                          <td>
                            <code>{unit.code}</code>
                          </td>
                          <td>
                            {branches
                              ? (unit.email ?? unit.phone ?? "—")
                              : unit.kind}
                          </td>
                          <td>
                            {units.find(
                              (candidate) => candidate.id === unit.parentId,
                            )?.name ?? "—"}
                          </td>
                          <td>{activeLabel(unit.active)}</td>
                          <td>
                            {canWrite(unit.id) && (
                              <details className="row-actions action-menu">
                                <summary aria-label="Unit actions">•••</summary>
                                <div>
                                  <button
                                    className="text-button"
                                    onClick={() => setEdit({ unit })}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    className="text-button"
                                    onClick={() =>
                                      setEdit({ unit, statusOnly: true })
                                    }
                                  >
                                    {unit.active ? "Deactivate" : "Activate"}
                                  </button>
                                </div>
                              </details>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollTable>
              ) : (
                <p className="empty">
                  No {branches ? "branches" : "units"} match the current
                  filters.
                </p>
              )}
              <Pagination {...result.value} onPage={setPage} />
            </>
          )}
        </State>
      </section>
      {edit && (
        <Dialog
          title={
            edit.statusOnly
              ? (selected?.active ? "Deactivate" : "Activate") + " " + label
              : selected
                ? "Edit " + label
                : "Add " + label
          }
          submitLabel={
            edit.statusOnly ? "Confirm status change" : "Save " + label
          }
          onClose={() => setEdit(undefined)}
          onSave={async (data) => {
            const payload =
              edit.statusOnly && selected
                ? {
                    name: selected.name,
                    code: selected.code,
                    kind: selected.kind,
                    active: !selected.active,
                  }
                : {
                    name: field(data, "name"),
                    code: field(data, "code"),
                    kind: branches ? "branch" : field(data, "kind"),
                    ...contacts(data),
                    ...(canWrite()
                      ? { parentId: field(data, "parentId") || null }
                      : {}),
                    active: selected?.active ?? true,
                  };
            await api(
              base + "/units" + (selected ? "/" + selected.id : ""),
              send(selected ? "PATCH" : "POST", payload),
            );
            refresh((n) => n + 1);
            setMessage(
              edit.statusOnly
                ? "Status updated."
                : selected
                  ? "Changes saved."
                  : "New " + label + " created.",
            );
          }}
        >
          {edit.statusOnly ? (
            <p className="wide">
              Change <strong>{selected?.name}</strong> to{" "}
              {selected?.active ? "inactive" : "active"}? Existing records are
              preserved.
            </p>
          ) : (
            <>
              <label>
                Name
                <input
                  name="name"
                  required
                  maxLength={160}
                  defaultValue={selected?.name}
                />
              </label>
              <label>
                Code
                <input
                  name="code"
                  required
                  maxLength={64}
                  defaultValue={selected?.code}
                />
              </label>
              {!branches && (
                <label>
                  Unit type
                  <input
                    name="kind"
                    required
                    maxLength={64}
                    defaultValue={selected?.kind ?? "department"}
                  />
                </label>
              )}
              {canWrite() && (
                <label>
                  Parent unit
                  <select
                    name="parentId"
                    defaultValue={selected?.parentId ?? ""}
                  >
                    <option value="">Company level</option>
                    {units
                      .filter(
                        (unit) =>
                          unit.id !== selected?.id &&
                          (unit.active || unit.id === selected?.parentId),
                      )
                      .map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.name} · {unit.code}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <Contacts item={selected} />
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

function HierarchyView({ api, base }: { api: Api; base: string }) {
  const result = useResource<Unit[]>(api, base + "/hierarchy");
  const units = result?.value ?? [];
  const groups = new Map<string | null, Unit[]>();
  for (const unit of units) {
    const siblings = groups.get(unit.parentId) ?? [];
    siblings.push(unit);
    groups.set(unit.parentId, siblings);
  }
  function tree(parent: string | null): ReactNode {
    return (
      <ul>
        {groups.get(parent)?.map((unit) => {
          const Icon =
            unit.kind === "branch"
              ? Building2
              : unit.kind === "department"
                ? Layers3
                : GitFork;
          const label = (
            <>
              <Icon size={16} />
              <strong>{unit.name}</strong>
              <code>{unit.code}</code>
              <span className="unit-kind">{unit.kind}</span>
              {activeLabel(unit.active)}
            </>
          );
          return (
            <li key={unit.id}>
              {groups.has(unit.id) ? (
                <details open>
                  <summary>
                    <ChevronRight size={16} />
                    {label}
                  </summary>
                  {tree(unit.id)}
                </details>
              ) : (
                <div className="hierarchy-leaf">{label}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <>
      <Heading
        title="Organization hierarchy"
        description="Explore the organizational units visible to your account."
      />
      <section className="panel hierarchy">
        <div className="panel-heading">
          <div className="section-icon">
            <GitFork size={20} />
          </div>
          <h2>Organization tree</h2>
        </div>
        <State result={result}>
          {units.length ? (
            tree(null)
          ) : (
            <p className="empty">No organizational units are available.</p>
          )}
        </State>
      </section>
    </>
  );
}

function PersonPicker({
  api,
  base,
  label,
  name,
  initial,
}: {
  api: Api;
  base: string;
  label: string;
  name: string;
  initial?: Person;
}) {
  const [search, setSearch] = useState(initial?.email ?? "");
  const [selected, setSelected] = useState(initial?.id ?? "");
  const result = useResource<Person[]>(
    api,
    base + "/people?" + new URLSearchParams({ search }),
  );
  return (
    <label>
      {label}
      <input
        aria-label={`Find ${label.toLowerCase()}`}
        placeholder="Search existing users by email"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <select
        aria-label={label}
        name={name}
        required={name === "userId"}
        value={selected}
        onChange={(event) => setSelected(event.target.value)}
      >
        <option value="">
          {name === "managerId" ? "No manager" : "Choose a user"}
        </option>
        {initial &&
          !result?.value?.some((person) => person.id === initial.id) && (
            <option value={initial.id}>{initial.email}</option>
          )}
        {result?.value?.map((person) => (
          <option key={person.id} value={person.id}>
            {person.email}
          </option>
        ))}
      </select>
      {result?.error && <span role="alert">{result.error}</span>}
    </label>
  );
}

function EmailValue({ email }: { email: string }) {
  return (
    <details className="email-value">
      <summary title={email} aria-label={email}>
        {email}
      </summary>
      <span>{email}</span>
    </details>
  );
}

function AssignmentsView({ api, base }: { api: Api; base: string }) {
  const [state, setState] = useState("current");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, refresh] = useState(0);
  const [message, setMessage] = useState("");
  const [edit, setEdit] = useState<{
    assignment?: Assignment;
    end?: boolean;
  }>();
  const result = useResource<Page<Assignment>>(
    api,
    base +
      "/assignments?" +
      new URLSearchParams({ state, search, page: String(page) }),
    revision,
  );
  const unitOptions = useResource<Pick<Unit, "id" | "name" | "code">[]>(
    api,
    base + "/assignment-units",
    revision,
  );
  const selected = edit?.assignment;
  return (
    <>
      <Heading
        title="Assignments"
        description="Assign existing users at company or unit level and review reporting history."
        action={
          <button
            className="button primary"
            disabled={!unitOptions?.value}
            onClick={() => setEdit({})}
          >
            <Plus size={17} />
            Add assignment
          </button>
        }
      />
      {message && (
        <p className="notice success" role="status">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="filters">
          <label className="search">
            <Search size={17} />
            <span className="sr-only">Search assignments</span>
            <input
              placeholder="Search by user email"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            <span className="sr-only">Assignment history</span>
            <select
              value={state}
              onChange={(event) => {
                setState(event.target.value);
                setPage(1);
              }}
            >
              <option value="current">Current assignments</option>
              <option value="history">Assignment history</option>
            </select>
          </label>
        </div>
        <State result={result}>
          {result?.value && (
            <>
              {result.value.items.length ? (
                <ScrollTable label="Organization assignments">
                  <table>
                    <thead>
                      <tr>
                        <th>User</th>
                        <th>Unit</th>
                        <th>Manager</th>
                        <th>From</th>
                        <th>Until</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.value.items.map((row) => (
                        <tr key={row.id}>
                          <th scope="row">
                            {row.user.name && <span>{row.user.name}</span>}
                            <EmailValue email={row.user.email} />
                          </th>
                          <td>{row.unit?.name ?? "Company level"}</td>
                          <td>
                            {row.manager ? (
                              <>
                                {row.manager.name && (
                                  <span>{row.manager.name}</span>
                                )}
                                <EmailValue email={row.manager.email} />
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>{formatAdminDate(row.effectiveFrom)}</td>
                          <td>
                            {row.effectiveUntil
                              ? formatAdminDate(row.effectiveUntil)
                              : "—"}
                          </td>
                          <td>
                            {state === "current" && (
                              <details className="row-actions action-menu">
                                <summary aria-label="Assignment actions">
                                  •••
                                </summary>
                                <div>
                                  <button
                                    className="text-button"
                                    disabled={!unitOptions?.value}
                                    onClick={() => setEdit({ assignment: row })}
                                  >
                                    Change
                                  </button>
                                  <button
                                    className="text-button"
                                    onClick={() =>
                                      setEdit({ assignment: row, end: true })
                                    }
                                  >
                                    End
                                  </button>
                                </div>
                              </details>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollTable>
              ) : (
                <p className="empty">
                  No{" "}
                  {state === "current"
                    ? "current assignments"
                    : "historical assignments"}{" "}
                  match.
                </p>
              )}
              <Pagination {...result.value} onPage={setPage} />
            </>
          )}
        </State>
      </section>
      {edit && (
        <Dialog
          title={
            edit.end
              ? "End assignment"
              : selected
                ? "Change assignment"
                : "Add assignment"
          }
          submitLabel={edit.end ? "Confirm end" : "Save assignment"}
          onClose={() => setEdit(undefined)}
          onSave={async (data) => {
            if (edit.end && selected)
              await api(base + `/assignments/${selected.id}/end`, {
                method: "POST",
              });
            else
              await api(
                base + "/assignments",
                send("POST", {
                  userId: selected?.userId ?? field(data, "userId"),
                  unitId: field(data, "unitId") || null,
                  managerId: field(data, "managerId") || null,
                  previousId: selected?.id,
                }),
              );
            setMessage(edit.end ? "Assignment ended." : "Assignment saved.");
            refresh((n) => n + 1);
          }}
        >
          {edit.end ? (
            <p className="wide">
              End the current assignment for{" "}
              <strong>{selected?.user.email}</strong>?
            </p>
          ) : (
            <>
              {selected ? (
                <p className="wide">
                  Update the assignment for{" "}
                  <strong>{selected.user.email}</strong>. The existing
                  assignment moves to history.
                </p>
              ) : (
                <PersonPicker
                  api={api}
                  base={base}
                  label="User"
                  name="userId"
                />
              )}
              <label>
                Unit
                <select name="unitId" defaultValue={selected?.unitId ?? ""}>
                  <option value="">Company level</option>
                  {unitOptions?.value?.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name} · {unit.code}
                    </option>
                  ))}
                </select>
              </label>
              <PersonPicker
                api={api}
                base={base}
                label="Manager"
                name="managerId"
                initial={
                  selected?.managerId && selected.manager
                    ? { id: selected.managerId, email: selected.manager.email }
                    : undefined
                }
              />
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

export function Administration({
  path,
  company,
  api,
  capabilities,
}: {
  path: string;
  company: string;
  api: Api;
  capabilities: Capability[];
}) {
  const base = `/v1/organizations/${company}`;
  const allowed = (code: string, unitId?: string) =>
    capabilities.some(
      (grant) =>
        grant.permissionCode === code &&
        (!grant.unitId || grant.unitId === unitId),
    );
  const canReadUnits = capabilities.some(
    (grant) => grant.permissionCode === "organization.units.read",
  );
  const noAccess = (
    <p className="notice" role="alert">
      Your account does not have access to this page. Select an available page
      in the navigation.
    </p>
  );
  if (path === "/")
    return allowed("organization.profile.read") ? (
      <ProfileView
        api={api}
        base={base}
        editable={allowed("organization.profile.write")}
      />
    ) : (
      noAccess
    );
  if (path === "/assignments")
    return allowed("organization.assignments.write") ? (
      <AssignmentsView api={api} base={base} />
    ) : (
      noAccess
    );
  if (!canReadUnits) return noAccess;
  if (path === "/hierarchy") return <HierarchyView api={api} base={base} />;
  if (path === "/branches" || path === "/units")
    return (
      <UnitView
        api={api}
        base={base}
        branches={path === "/branches"}
        canWrite={(id) => allowed("organization.units.write", id)}
      />
    );
  return noAccess;
}
