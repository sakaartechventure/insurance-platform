"use client";

import { useState } from "react";
import Link from "next/link";
import { formatAdminDate, ScrollTable } from "./admin-presentation";
import {
  Dialog,
  Heading,
  Pagination,
  State,
  useResource,
} from "./organization-views";
import type { Api, Capability, Page } from "./workspace-api";

type Rule = {
  code: string;
  selectable: boolean;
  configured: boolean;
  requiresMfa: boolean;
  unitAware: boolean;
};
type Group = { name: string; permissions: Rule[] };
type Role = {
  id: string;
  name: string;
  code: string;
  active: boolean;
  protected: boolean;
  permissions: { permissionCode: string }[];
};
type Account = { id: string; email: string; status: string };
type Unit = { id: string; code: string; name: string };
type Options = { users: Account[]; units: Unit[] };
type Grant = {
  id: string;
  unitId: string | null;
  descendants: boolean;
  unit: Unit | null;
  user: Account;
  role: Pick<Role, "name" | "protected" | "active">;
  effectiveFrom: string;
  effectiveUntil: string | null;
};
type Inspection = {
  subject: Account;
  grants: {
    id: string;
    unitId: string | null;
    descendants: boolean;
    role: {
      name: string;
      permissions: { code: string; requiresMfa: boolean }[];
    };
  }[];
};
type Audit = {
  id: string;
  action: string;
  createdAt: string;
  actor: { email: string } | null;
  targetId: string | null;
  details?: Record<string, unknown>;
};

const body = (method: string, data?: object): RequestInit => ({
  method,
  ...(data ? { body: JSON.stringify(data) } : {}),
});
const scope = (grant: { unitId: string | null; descendants: boolean }) =>
  !grant.unitId
    ? "Company-wide"
    : grant.descendants
      ? "Unit and descendants"
      : "Exact unit";
const protectedRole = (role: Role) =>
  role.protected ||
  role.permissions.some((rule) =>
    rule.permissionCode.startsWith("organization.roles."),
  );

function RoleEditor({
  api,
  base,
  role,
  duplicate,
  close,
  saved,
}: {
  api: Api;
  base: string;
  role?: Role;
  duplicate: boolean;
  close: () => void;
  saved: () => void;
}) {
  const catalog = useResource<Group[]>(api, base + "/catalog");
  const [selected, setSelected] = useState(
    role?.permissions.map((row) => row.permissionCode) ?? [],
  );
  return (
    <Dialog
      title={duplicate ? "Duplicate role" : role ? "Edit role" : "Create role"}
      submitLabel="Save role"
      onClose={close}
      onSave={async (data) => {
        if (!catalog?.value)
          throw new Error("Wait for the permission catalog.");
        const blocked = selected.some(
          (code) =>
            !catalog.value?.some((group) =>
              group.permissions.some(
                (rule) => rule.code === code && rule.selectable,
              ),
            ),
        );
        if (blocked)
          throw new Error(
            "This role includes permissions outside your delegation authority.",
          );
        await api(
          base + "/roles" + (role && !duplicate ? "/" + role.id : ""),
          body(role && !duplicate ? "PATCH" : "POST", {
            name: data.get("name"),
            code: data.get("code"),
            permissions: selected,
          }),
        );
        saved();
      }}
    >
      <label>
        Role name
        <input
          name="name"
          required
          maxLength={160}
          defaultValue={role ? role.name + (duplicate ? " copy" : "") : ""}
        />
      </label>
      <label>
        Role code
        <input
          name="code"
          required
          maxLength={64}
          pattern={"[a-z0-9][a-z0-9_\\-]*"}
          defaultValue={role && !duplicate ? role.code : ""}
        />
      </label>
      <div className="wide">
        <State result={catalog}>
          {catalog?.value?.map((group) => (
            <fieldset className="permission-group" key={group.name}>
              <legend>{group.name}</legend>
              {group.permissions.map((rule) => (
                <label key={rule.code} className="permission-option">
                  <input
                    type="checkbox"
                    checked={selected.includes(rule.code)}
                    disabled={!rule.selectable}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, rule.code]
                          : selected.filter((code) => code !== rule.code),
                      )
                    }
                  />
                  <span>
                    {rule.code}
                    <small>
                      {rule.selectable
                        ? rule.unitAware
                          ? "Company or unit scope"
                          : "Company scope"
                        : rule.requiresMfa
                          ? "MFA or setup required"
                          : "Restricted delegation"}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </State>
      </div>
    </Dialog>
  );
}

function Directory({
  api,
  base,
  write,
}: {
  api: Api;
  base: string;
  write: boolean;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState(0);
  const [edit, setEdit] = useState<{ role?: Role; duplicate: boolean }>();
  const [change, setChange] = useState<Role>();
  const [message, setMessage] = useState("");
  const query = new URLSearchParams({ page: String(page), search });
  if (status) query.set("status", status);
  const result = useResource<Page<Role>>(
    api,
    base + "/roles?" + query,
    revision,
  );
  function saved(text: string) {
    setRevision((value) => value + 1);
    setMessage(text);
  }
  return (
    <>
      <Heading
        title="Roles"
        description="Manage organization roles and the permissions they carry."
        action={
          write && (
            <button
              className="button primary"
              onClick={() => setEdit({ duplicate: false })}
            >
              Create role
            </button>
          )
        }
      />
      {message && (
        <p role="status" className="notice success">
          {message}
        </p>
      )}
      <section className="panel">
        <div className="filters employee-filters">
          <input
            className="access-search"
            type="search"
            aria-label="Search roles"
            value={search}
            placeholder="Search name or code"
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          <select
            aria-label="Role status"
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
        </div>
        <State result={result}>
          {result?.value?.items.length ? (
            <ScrollTable label="Role directory">
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Permissions</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {result.value.items.map((role) => (
                    <tr key={role.id}>
                      <th scope="row">
                        {role.name}
                        <small className="access-secondary">{role.code}</small>
                      </th>
                      <td>{role.permissions.length}</td>
                      <td>
                        <span
                          className={"status " + (role.active ? "active" : "")}
                        >
                          {role.active ? "Active" : "Inactive"}
                        </span>
                        {protectedRole(role) && (
                          <small className="access-secondary">Protected</small>
                        )}
                      </td>
                      <td>
                        <details className="action-menu">
                          <summary aria-label={"Actions for " + role.name}>
                            •••
                          </summary>
                          <div>
                            <button
                              className="text-button"
                              onClick={() =>
                                setEdit({ role, duplicate: false })
                              }
                              disabled={!write || protectedRole(role)}
                            >
                              Edit
                            </button>
                            {write && !protectedRole(role) && (
                              <>
                                <button
                                  className="text-button"
                                  onClick={() =>
                                    setEdit({ role, duplicate: true })
                                  }
                                >
                                  Duplicate
                                </button>
                                <button
                                  className="text-button"
                                  onClick={() => setChange(role)}
                                >
                                  {role.active ? "Deactivate" : "Activate"}
                                </button>
                              </>
                            )}
                            <details>
                              <summary>View permissions</summary>
                              <ul>
                                {role.permissions.map((row) => (
                                  <li key={row.permissionCode}>
                                    {row.permissionCode}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          </div>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          ) : (
            <p className="empty">No roles match.</p>
          )}
          {result?.value && <Pagination {...result.value} onPage={setPage} />}
        </State>
      </section>
      {edit && (
        <RoleEditor
          api={api}
          base={base}
          {...edit}
          close={() => setEdit(undefined)}
          saved={() => saved("Role saved.")}
        />
      )}
      {change && (
        <Dialog
          title={change.active ? "Deactivate role" : "Activate role"}
          submitLabel="Confirm"
          onClose={() => setChange(undefined)}
          onSave={async () => {
            await api(
              base + "/roles/" + change.id + "/status",
              body("POST", { active: !change.active }),
            );
            saved("Role status updated.");
          }}
        >
          <p className="wide">
            {change.name}
            {change.active
              ? " will become inactive after its current grants are revoked."
              : " will be available for new assignments."}
          </p>
        </Dialog>
      )}
    </>
  );
}

function Catalog({ api, base }: { api: Api; base: string }) {
  const result = useResource<Group[]>(api, base + "/catalog");
  return (
    <>
      <Heading
        title="Permission catalog"
        description="Review available actions, scope, and authentication requirements."
      />
      <State result={result}>
        {result?.value?.map((group) => (
          <section className="panel employee-section" key={group.name}>
            <div className="panel-heading">
              <h2>{group.name}</h2>
            </div>
            <ul className="access-list">
              {group.permissions.map((rule) => (
                <li key={rule.code}>
                  <strong>{rule.code}</strong>
                  <span>
                    {!rule.configured
                      ? "Setup required"
                      : rule.requiresMfa
                        ? "MFA required"
                        : rule.unitAware
                          ? "Company or unit"
                          : "Company-wide"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </State>
    </>
  );
}

function UserSelect({
  api,
  base,
  userId,
  setUser,
}: {
  api: Api;
  base: string;
  userId: string;
  setUser: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [known, setKnown] = useState<Account>();
  const result = useResource<Options>(
    api,
    base + "/options?" + new URLSearchParams({ search }),
  );
  const users = result?.value?.users ?? [];
  return (
    <>
      <label>
        Find user
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search email"
        />
      </label>
      <label>
        User
        <select
          name="userId"
          required
          value={userId}
          onChange={(event) => {
            setUser(event.target.value);
            setKnown(users.find((user) => user.id === event.target.value));
          }}
        >
          <option value="">Choose a user</option>
          {known && !users.some((user) => user.id === known.id) && (
            <option value={known.id}>{known.email}</option>
          )}
          {users.map((user) => (
            <option key={user.id} value={user.id}>
              {user.email}
              {user.status === "ACTIVE" ? "" : " (inactive)"}
            </option>
          ))}
        </select>
      </label>
      {result?.error && (
        <p role="alert" className="notice error">
          {result.error}
        </p>
      )}
    </>
  );
}

function GrantForm({
  api,
  base,
  close,
  saved,
}: {
  api: Api;
  base: string;
  close: () => void;
  saved: () => void;
}) {
  const [userId, setUser] = useState("");
  const [scopeKind, setScope] = useState("company");
  const [search, setSearch] = useState("");
  const roles = useResource<Page<Role>>(
    api,
    base +
      "/roles?" +
      new URLSearchParams({ status: "active", size: "100", search }),
  );
  const options = useResource<Options>(api, base + "/options");
  return (
    <Dialog
      title="Assign role"
      submitLabel="Assign role"
      onClose={close}
      onSave={async (data) => {
        await api(
          base + "/grants",
          body("POST", {
            userId,
            roleId: data.get("roleId"),
            scope: scopeKind,
            unitId: scopeKind === "company" ? null : data.get("unitId"),
          }),
        );
        saved();
      }}
    >
      <UserSelect api={api} base={base} userId={userId} setUser={setUser} />
      <label>
        Find role
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search role name or code"
        />
      </label>
      <label>
        Role
        <select name="roleId" required>
          <option value="">Choose a role</option>
          {roles?.value?.items
            .filter((role) => !protectedRole(role))
            .map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        Scope
        <select
          value={scopeKind}
          onChange={(event) => setScope(event.target.value)}
        >
          <option value="company">Company-wide</option>
          <option value="exact">Exact unit</option>
          <option value="descendants">Unit and descendants</option>
        </select>
      </label>
      {scopeKind !== "company" && (
        <label>
          Organizational unit
          <select name="unitId" required>
            <option value="">Choose a unit</option>
            {options?.value?.units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name} · {unit.code}
              </option>
            ))}
          </select>
        </label>
      )}
      {scopeKind === "descendants" && (
        <p className="wide">
          Access follows this unit and its current descendant units as the
          hierarchy changes.
        </p>
      )}
      {(roles?.error || options?.error) && (
        <p className="notice error wide" role="alert">
          {roles?.error ?? options?.error}
        </p>
      )}
    </Dialog>
  );
}

export function GrantTable({
  api,
  base,
  canWrite,
  userId,
}: {
  api: Api;
  base: string;
  canWrite: boolean;
  userId?: string;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState("active");
  const [revision, refresh] = useState(0);
  const [create, setCreate] = useState(false);
  const [revoke, setRevoke] = useState<Grant>();
  const [message, setMessage] = useState("");
  const query = new URLSearchParams({
    page: String(page),
    search,
    state: history,
  });
  if (userId) query.set("userId", userId);
  const result = useResource<Page<Grant>>(
    api,
    base + "/grants?" + query,
    revision,
  );
  function saved(text: string) {
    refresh((n) => n + 1);
    setMessage(text);
  }
  return (
    <>
      {userId ? (
        <h2>Role assignments</h2>
      ) : (
        <Heading
          title="Role assignments"
          description="Grant access at a defined scope and review assignment history."
          action={
            canWrite && (
              <button
                className="button primary"
                onClick={() => setCreate(true)}
              >
                Assign role
              </button>
            )
          }
        />
      )}
      {message && (
        <p className="notice success" role="status">
          {message}
        </p>
      )}
      <section className="panel employee-section">
        <div className="filters employee-filters">
          {!userId && (
            <input
              className="access-search"
              type="search"
              aria-label="Search assignments"
              placeholder="Search user or role"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          )}
          <select
            aria-label="Role assignment history"
            value={history}
            onChange={(event) => {
              setHistory(event.target.value);
              setPage(1);
            }}
          >
            <option value="active">Current and scheduled</option>
            <option value="history">Revoked and expired</option>
          </select>
        </div>
        <State result={result}>
          {result?.value?.items.length ? (
            <ScrollTable label="Role assignments">
              <table>
                <thead>
                  <tr>
                    {!userId && <th>User</th>}
                    <th>Role</th>
                    <th>Scope</th>
                    <th>From</th>
                    <th>Until</th>
                    {canWrite && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {result.value.items.map((grant) => (
                    <tr key={grant.id}>
                      {!userId && <th scope="row">{grant.user.email}</th>}
                      <td>
                        {grant.role.name}
                        {grant.role.protected && (
                          <small className="access-secondary">Protected</small>
                        )}
                      </td>
                      <td>
                        {scope(grant)}
                        {grant.unit && (
                          <small className="access-secondary">
                            {grant.unit.name}
                          </small>
                        )}
                      </td>
                      <td>{formatAdminDate(grant.effectiveFrom)}</td>
                      <td>
                        {grant.effectiveUntil
                          ? formatAdminDate(grant.effectiveUntil)
                          : "—"}
                      </td>
                      {canWrite && (
                        <td>
                          {history === "active" && !grant.role.protected && (
                            <button
                              className="text-button"
                              onClick={() => setRevoke(grant)}
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          ) : (
            <p className="empty">No assignments match.</p>
          )}
          {result?.value && <Pagination {...result.value} onPage={setPage} />}
        </State>
      </section>
      {create && (
        <GrantForm
          api={api}
          base={base}
          close={() => setCreate(false)}
          saved={() => saved("Role assigned.")}
        />
      )}
      {revoke && (
        <Dialog
          title="Revoke role assignment"
          submitLabel="Confirm revocation"
          onClose={() => setRevoke(undefined)}
          onSave={async () => {
            await api(base + "/grants/" + revoke.id + "/revoke", body("POST"));
            saved("Role assignment revoked.");
          }}
        >
          <p className="wide">
            Revoke {revoke.role.name} for {revoke.user.email}? Access from this
            assignment ends immediately.
          </p>
        </Dialog>
      )}
    </>
  );
}

function InspectionView({ api, base }: { api: Api; base: string }) {
  const [userId, setUser] = useState("");
  const [unitId, setUnit] = useState("");
  const [query, setQuery] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const options = useResource<Options>(api, base + "/options");
  const inspection = useResource<Inspection>(api, query ? base + query : "");
  const audit = useResource<Page<Audit>>(
    api,
    base + "/audit?page=" + auditPage,
  );
  return (
    <>
      <Heading
        title="Effective access"
        description="Inspect the permissions available to a user at a specific scope."
      />
      <form
        className="panel access-form stack"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(
            "/effective/" + userId + (unitId ? "?unitId=" + unitId : ""),
          );
        }}
      >
        <UserSelect api={api} base={base} userId={userId} setUser={setUser} />
        <label>
          Inspect at
          <select
            value={unitId}
            onChange={(event) => setUnit(event.target.value)}
          >
            <option value="">Company level</option>
            {options?.value?.units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name} · {unit.code}
              </option>
            ))}
          </select>
        </label>
        <button className="button primary" disabled={!userId}>
          Inspect access
        </button>
      </form>
      {query && (
        <section className="panel employee-section">
          <State result={inspection}>
            {inspection?.value && (
              <>
                <div className="panel-heading">
                  <h2 className="effective-access-email">
                    {inspection.value.subject.email}
                  </h2>
                </div>
                {inspection.value.grants.some(
                  (grant) => grant.role.permissions.length,
                ) ? (
                  <ul className="access-list">
                    {inspection.value.grants.flatMap((grant) =>
                      grant.role.permissions.map((rule) => (
                        <li key={grant.id + rule.code}>
                          <strong>{rule.code}</strong>
                          <span>
                            {grant.role.name} · {scope(grant)} ·{" "}
                            {rule.requiresMfa ? "Blocked by MFA" : "Effective"}
                          </span>
                        </li>
                      )),
                    )}
                  </ul>
                ) : (
                  <p className="empty">No permissions apply at this scope.</p>
                )}
              </>
            )}
          </State>
        </section>
      )}
      <section className="panel employee-section">
        <div className="panel-heading">
          <h2>Authorization audit</h2>
        </div>
        <State result={audit}>
          {audit?.value?.items.length ? (
            <ul className="access-list">
              {audit.value.items.map((event) => (
                <li key={event.id}>
                  <strong>
                    {event.action.replace("roles.", "").replaceAll(".", " ")}
                  </strong>
                  <span>
                    {event.actor?.email ?? "System"} ·{" "}
                    {formatAdminDate(event.createdAt)}
                  </span>
                  {event.details && (
                    <details>
                      <summary>Change details</summary>
                      <pre>{JSON.stringify(event.details, null, 2)}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">No authorization changes recorded.</p>
          )}
          {audit?.value && (
            <Pagination {...audit.value} onPage={setAuditPage} />
          )}
        </State>
      </section>
    </>
  );
}

export function AccessWorkspace({
  api,
  company,
  path,
  capabilities,
}: {
  api: Api;
  company: string;
  path: string;
  capabilities: Capability[];
}) {
  const allowed = (name: string) =>
    capabilities.some(
      (grant) =>
        !grant.unitId && grant.permissionCode === "organization.roles." + name,
    );
  const base = "/v1/organizations/" + company + "/access";
  if (!allowed("read") || (path === "/effective-access" && !allowed("inspect")))
    return (
      <p role="alert" className="notice error">
        You do not have permission to view this access page.
      </p>
    );
  if (path === "/roles")
    return <Directory api={api} base={base} write={allowed("write")} />;
  if (path === "/permissions") return <Catalog api={api} base={base} />;
  if (path === "/effective-access")
    return <InspectionView api={api} base={base} />;
  return (
    <>
      <GrantTable api={api} base={base} canWrite={allowed("grants")} />
      {allowed("inspect") && (
        <Link href="/effective-access">Inspect effective access</Link>
      )}
    </>
  );
}
