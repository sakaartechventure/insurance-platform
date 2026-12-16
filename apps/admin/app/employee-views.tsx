"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Search } from "lucide-react";
import {
  Dialog,
  Heading,
  Pagination,
  State,
  useResource,
} from "./organization-views";
import type { Api, Capability, Page } from "./workspace-api";
import { formatAdminDate as date, ScrollTable } from "./admin-presentation";
import { GrantTable } from "./role-views";

type Profile = {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  designation: string;
  joinedOn: string;
  status: string;
  user: { id: string; email: string; status: string; activated?: boolean };
  invitation?: { consumedAt: string | null; expiresAt: string } | null;
};
type Assignment = {
  id: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  unitId: string | null;
  managerId: string | null;
  unit: { name: string; code: string; kind: string } | null;
  manager: { email: string; name: string | null } | null;
};
type Detail = Profile & {
  assignments: Assignment[];
  invitation: { consumedAt: string | null; expiresAt: string } | null;
};
type Options = {
  units: { id: string; name: string; code: string; kind: string }[];
  managers: { id: string; email: string; name: string | null }[];
};
const statuses = [
  ["ACTIVE", "Active"],
  ["ON_LEAVE", "On leave"],
  ["LEFT", "Left"],
] as const;
const label = (status: string) =>
  statuses.find(([code]) => code === status)?.[1] ?? status;
const person = (row: Profile) => row.firstName + " " + row.lastName;
function accountStatus(employee: Profile) {
  if (employee.user.activated)
    return employee.user.status === "ACTIVE" ? "Active" : "Suspended";
  if (
    employee.invitation &&
    !employee.invitation.consumedAt &&
    Date.parse(employee.invitation.expiresAt) > Date.now()
  )
    return "Invitation pending";
  return "Awaiting invitation";
}
const json = (method: string, data: object): RequestInit => ({
  method,
  body: JSON.stringify(data),
});
const value = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();
const fieldSpecs = [
  ["code", "Employee code", "text", 64],
  ["firstName", "First name", "text", 80],
  ["lastName", "Last name", "text", 80],
  ["email", "Work email", "email", 254],
  ["phone", "Contact number", "tel", 40],
  ["designation", "Designation", "text", 100],
  ["joinedOn", "Joining date", "date", 10],
] as const;

function AssignmentFields({
  api,
  base,
  current,
  employee,
}: {
  api: Api;
  base: string;
  current?: Assignment;
  employee?: Profile;
}) {
  const [search, setSearch] = useState("");
  const [manager, setManager] = useState(current?.managerId ?? "");
  const choices = useResource<Options>(
    api,
    base + "/options?" + new URLSearchParams({ search }),
  );
  const [known, setKnown] = useState(
    current?.manager
      ? {
          id: current.managerId,
          email: current.manager.email,
          name: current.manager.name,
        }
      : null,
  );
  const managers =
    choices?.value?.managers.filter(
      (candidate) => candidate.id !== employee?.user.id,
    ) ?? [];
  return (
    <>
      <label>
        Branch or department
        <select name="unitId" defaultValue={current?.unitId ?? ""}>
          <option value="">Company level</option>
          {current?.unit &&
            !choices?.value?.units.some(
              (unit) => unit.id === current.unitId,
            ) && (
              <option value={current.unitId ?? ""}>{current.unit.name}</option>
            )}
          {choices?.value?.units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.name} · {unit.kind} · {unit.code}
            </option>
          ))}
        </select>
      </label>
      <label>
        Find reporting manager
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <label>
        Reporting manager
        <select
          name="managerId"
          value={manager}
          onChange={(event) => {
            setManager(event.target.value);
            setKnown(
              managers.find((item) => item.id === event.target.value) ?? null,
            );
          }}
        >
          <option value="">No manager</option>
          {known?.id &&
            !managers.some((candidate) => candidate.id === known.id) && (
              <option value={known.id}>{known.name ?? known.email}</option>
            )}
          {managers.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name
                ? candidate.name + " · " + candidate.email
                : candidate.email}
            </option>
          ))}
        </select>
      </label>
      {choices?.error && (
        <p role="alert" className="notice error wide">
          {choices.error}
        </p>
      )}
    </>
  );
}

function EmployeeForm({
  api,
  base,
  employee,
  editEmail,
  onClose,
  onComplete,
}: {
  api: Api;
  base: string;
  employee?: Profile;
  editEmail: boolean;
  onClose: () => void;
  onComplete: (id: string) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const defaults = {
    ...employee,
    email: employee?.user.email,
    joinedOn: employee?.joinedOn.slice(0, 10),
  };
  return (
    <Dialog
      title={employee ? "Edit employee" : "Add employee"}
      submitLabel="Save employee"
      noValidate
      onClose={onClose}
      onSave={async (data) => {
        const fields = Object.fromEntries(
          fieldSpecs.map(([key]) => [key, value(data, key)]),
        );
        const invalid: Record<string, string> = {};
        for (const [key, title, , max] of fieldSpecs) {
          if (!fields[key] && key !== "phone")
            invalid[key] = title + " is required.";
          else if ((fields[key]?.length ?? 0) > max)
            invalid[key] = "Enter at most " + max + " characters.";
        }
        if (fields.code && !/^[a-z0-9][a-z0-9_-]*$/i.test(fields.code))
          invalid.code = "Use letters, digits, underscores or hyphens.";
        if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email))
          invalid.email = "Enter a valid work email.";
        if (fields.phone && !/^[+0-9 ()-]+$/.test(fields.phone))
          invalid.phone =
            "Use digits, spaces, parentheses, plus signs or hyphens.";
        setErrors(invalid);
        if (Object.keys(invalid).length)
          throw new Error("Check the highlighted fields.");
        const body = {
          ...fields,
          phone: fields.phone || null,
          status: value(data, "status"),
          ...(!employee && {
            assignment: {
              unitId: value(data, "unitId") || null,
              managerId: value(data, "managerId") || null,
            },
          }),
        };
        const result = await api<{ id: string }>(
          base + (employee ? "/" + employee.id : ""),
          json(employee ? "PATCH" : "POST", body),
        );
        onComplete(result.id);
      }}
    >
      {fieldSpecs.map(([key, title, type, max]) => (
        <label key={key}>
          {title}
          <input
            name={key}
            type={type}
            maxLength={max}
            defaultValue={defaults[key] ?? ""}
            readOnly={key === "email" && Boolean(employee) && !editEmail}
            aria-invalid={Boolean(errors[key])}
            aria-required={key !== "phone"}
            aria-describedby={errors[key] ? "employee-error-" + key : undefined}
          />
          {errors[key] && (
            <small id={"employee-error-" + key} className="employee-error">
              {errors[key]}
            </small>
          )}
        </label>
      ))}
      <label>
        Employment status
        <select name="status" defaultValue={employee?.status ?? "ACTIVE"}>
          {statuses.map(([code, title]) => (
            <option key={code} value={code}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {!employee && (
        <>
          <h3 className="wide">Initial assignment</h3>
          <AssignmentFields api={api} base={base} />
        </>
      )}
    </Dialog>
  );
}

function EmployeeDirectory({
  api,
  base,
  canWrite,
}: {
  api: Api;
  base: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [unit, setUnit] = useState("");
  const [sort, setSort] = useState("lastName");
  const [direction, setDirection] = useState("asc");
  const [create, setCreate] = useState(false);
  const params = new URLSearchParams({
    page: String(page),
    search,
    sort,
    direction,
  });
  if (status) params.set("status", status);
  if (unit) params.set("unit", unit);
  const result = useResource<Page<Profile>>(api, base + "?" + params);
  const options = useResource<Options>(api, base + "/options");
  return (
    <>
      <Heading
        title="Employees"
        description="Manage internal employee profiles, assignments, and account access."
        action={
          canWrite && (
            <button className="button primary" onClick={() => setCreate(true)}>
              Add employee
            </button>
          )
        }
      />
      <section className="panel">
        <div className="filters employee-filters">
          <label className="search">
            <Search aria-hidden="true" size={16} />
            <span className="sr-only">Search employees</span>
            <input
              type="search"
              placeholder="Name, code, email, or designation"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <select
            aria-label="Employment status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All employment statuses</option>
            {statuses.map(([code, title]) => (
              <option key={code} value={code}>
                {title}
              </option>
            ))}
          </select>
          <select
            aria-label="Assignment filter"
            value={unit}
            onChange={(event) => {
              setUnit(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All assignments</option>
            <option value="company">Company level</option>
            {options?.value?.units.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort employees"
            value={sort + ":" + direction}
            onChange={(event) => {
              const [field = "lastName", order = "asc"] =
                event.target.value.split(":");
              setSort(field);
              setDirection(order);
              setPage(1);
            }}
          >
            <option value="lastName:asc">Last name A–Z</option>
            <option value="lastName:desc">Last name Z–A</option>
            <option value="code:asc">Employee code</option>
            <option value="designation:asc">Designation</option>
            <option value="joinedOn:desc">Newest joining date</option>
          </select>
        </div>
        <State result={result}>
          {result?.value?.items.length ? (
            <ScrollTable label="Employee directory">
              <table className="employee-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Designation</th>
                    <th>Employment</th>
                    <th>Account</th>
                    <th>Joined</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {result.value.items.map((employee) => (
                    <tr key={employee.id}>
                      <th scope="row">
                        <Link
                          className="text-button"
                          href={"/employees/" + employee.id}
                        >
                          {person(employee)}
                        </Link>
                        <small>{employee.code}</small>
                        <details className="email-value">
                          <summary title={employee.user.email}>
                            {employee.user.email}
                          </summary>
                          <span>{employee.user.email}</span>
                        </details>
                      </th>
                      <td className="employee-designation">
                        {employee.designation}
                      </td>
                      <td>
                        <span
                          className={
                            "status " +
                            (employee.status === "ACTIVE" ? "active" : "")
                          }
                        >
                          {label(employee.status)}
                        </span>
                      </td>
                      <td>{accountStatus(employee)}</td>
                      <td>{date(employee.joinedOn)}</td>
                      <td>
                        <details className="action-menu">
                          <summary
                            aria-label={"Actions for " + person(employee)}
                          >
                            •••
                          </summary>
                          <div>
                            <Link href={"/employees/" + employee.id}>
                              View profile
                            </Link>
                          </div>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          ) : (
            <p className="empty">No employees match.</p>
          )}
          {result?.value && <Pagination {...result.value} onPage={setPage} />}
        </State>
      </section>
      {create && (
        <EmployeeForm
          api={api}
          base={base}
          editEmail
          onClose={() => setCreate(false)}
          onComplete={(id) => {
            setCreate(false);
            router.push("/employees/" + id);
          }}
        />
      )}
    </>
  );
}

function EmployeeDetail({
  api,
  base,
  id,
  canWrite,
  canAccount,
  accessBase,
}: {
  api: Api;
  base: string;
  id: string;
  canWrite: boolean;
  canAccount: boolean;
  accessBase?: string;
}) {
  const [revision, refresh] = useState(0);
  const [edit, setEdit] = useState(false);
  const [transfer, setTransfer] = useState<Assignment>();
  const [action, setAction] = useState<"invite" | "suspend" | "reactivate">();
  const [message, setMessage] = useState("");
  const result = useResource<Detail>(api, base + "/" + id, revision);
  const employee = result?.value;
  return (
    <>
      <Link className="text-button" href="/employees">
        Back to employees
      </Link>
      <Heading
        title={employee ? person(employee) : "Employee profile"}
        description={
          employee?.designation ?? "Employment, assignments and account access"
        }
        action={
          employee &&
          canWrite && (
            <button className="button primary" onClick={() => setEdit(true)}>
              Edit employee
            </button>
          )
        }
      />
      {message && (
        <p role="status" className="notice success">
          {message}
        </p>
      )}
      <State result={result}>
        {employee && (
          <>
            <section
              className="panel employee-section"
              aria-label="Employee information"
            >
              <dl className="details">
                <div>
                  <dt>Employee code</dt>
                  <dd>{employee.code}</dd>
                </div>
                <div>
                  <dt>Work email</dt>
                  <dd>{employee.user.email}</dd>
                </div>
                <div>
                  <dt>Contact number</dt>
                  <dd>{employee.phone ?? "—"}</dd>
                </div>
                <div>
                  <dt>Joining date</dt>
                  <dd>{date(employee.joinedOn)}</dd>
                </div>
                <div>
                  <dt>Employment status</dt>
                  <dd>{label(employee.status)}</dd>
                </div>
                <div>
                  <dt>Account status</dt>
                  <dd>{accountStatus(employee)}</dd>
                </div>
              </dl>
              {canAccount && (
                <div className="panel-footer">
                  <button
                    className={
                      "button " +
                      (employee.user.status === "ACTIVE" ? "danger" : "")
                    }
                    onClick={() =>
                      setAction(
                        !employee.user.activated
                          ? "invite"
                          : employee.user.status === "ACTIVE"
                            ? "suspend"
                            : "reactivate",
                      )
                    }
                  >
                    {!employee.user.activated
                      ? employee.invitation
                        ? "Send new invitation"
                        : "Send invitation"
                      : employee.user.status === "ACTIVE"
                        ? "Suspend account"
                        : "Reactivate account"}
                  </button>
                </div>
              )}
            </section>
            <section
              className="panel employee-section"
              aria-labelledby="employee-history"
            >
              <div className="panel-heading">
                <h2 id="employee-history">Assignment history</h2>
              </div>
              {employee.assignments.length ? (
                <ScrollTable label="Employee assignment history">
                  <table>
                    <thead>
                      <tr>
                        <th>Unit</th>
                        <th>Reporting manager</th>
                        <th>From</th>
                        <th>Until</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {employee.assignments.map((row) => (
                        <tr key={row.id}>
                          <th scope="row">
                            {row.unit?.name ?? "Company level"}
                            {row.unit && (
                              <small>
                                {row.unit.kind} · {row.unit.code}
                              </small>
                            )}
                          </th>
                          <td>
                            {row.manager?.name || row.manager?.email || "—"}
                            {row.manager?.name && (
                              <small>{row.manager.email}</small>
                            )}
                          </td>
                          <td>{date(row.effectiveFrom)}</td>
                          <td>
                            {row.effectiveUntil ? (
                              date(row.effectiveUntil)
                            ) : (
                              <span className="status active">Current</span>
                            )}
                          </td>
                          <td>
                            {canWrite && !row.effectiveUntil && (
                              <button
                                className="text-button"
                                onClick={() => setTransfer(row)}
                              >
                                Transfer
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollTable>
              ) : (
                <p className="empty">No assignments recorded.</p>
              )}
            </section>
            {accessBase && (
              <GrantTable
                api={api}
                base={accessBase}
                canWrite={false}
                userId={employee.user.id}
              />
            )}
            {edit && (
              <EmployeeForm
                api={api}
                base={base}
                employee={employee}
                editEmail={canAccount && !employee.user.activated}
                onClose={() => setEdit(false)}
                onComplete={() => {
                  setMessage("Employee profile updated.");
                  refresh((n) => n + 1);
                }}
              />
            )}
            {transfer && (
              <Dialog
                title="Transfer employee"
                submitLabel="Save transfer"
                onClose={() => setTransfer(undefined)}
                onSave={async (data) => {
                  await api(
                    base + "/" + id + "/transfer",
                    json("POST", {
                      previousId: transfer.id,
                      unitId: value(data, "unitId") || null,
                      managerId: value(data, "managerId") || null,
                    }),
                  );
                  setMessage("Employee transferred.");
                  refresh((n) => n + 1);
                }}
              >
                <p className="wide">
                  The existing assignment will move to history.
                </p>
                <AssignmentFields
                  api={api}
                  base={base}
                  current={transfer}
                  employee={employee}
                />
              </Dialog>
            )}
            {action && (
              <Dialog
                title={
                  action === "invite"
                    ? "Send account invitation"
                    : action === "suspend"
                      ? "Suspend account"
                      : "Reactivate account"
                }
                submitLabel="Confirm"
                onClose={() => setAction(undefined)}
                onSave={async () => {
                  await api(
                    base + "/" + id + "/account",
                    json("POST", { action }),
                  );
                  setMessage(
                    action === "invite"
                      ? "Invitation issued to the local development outbox."
                      : action === "suspend"
                        ? "Account suspended and sessions revoked."
                        : "Account reactivated.",
                  );
                  refresh((n) => n + 1);
                }}
              >
                <p className="wide">
                  {action === "invite"
                    ? "Issue a single-use invitation that expires in 30 minutes."
                    : action === "suspend"
                      ? "This ends active sessions and prevents sign-in. Employment status stays separate."
                      : "Allow this employee to sign in again."}
                </p>
              </Dialog>
            )}
          </>
        )}
      </State>
    </>
  );
}

export function EmployeeWorkspace({
  api,
  company,
  capabilities,
  id,
}: {
  api: Api;
  company: string;
  capabilities: Capability[];
  id?: string;
}) {
  const allowed = (action: string) =>
    capabilities.some(
      (grant) =>
        !grant.unitId &&
        grant.permissionCode === "organization.employees." + action,
    );
  if (!allowed("read"))
    return (
      <p role="alert" className="notice error">
        You do not have permission to view employees.
      </p>
    );
  const base = "/v1/organizations/" + company + "/employees";
  return id ? (
    <EmployeeDetail
      api={api}
      base={base}
      id={id}
      canWrite={allowed("write")}
      canAccount={allowed("accounts")}
      accessBase={
        capabilities.some(
          (grant) =>
            !grant.unitId && grant.permissionCode === "organization.roles.read",
        )
          ? "/v1/organizations/" + company + "/access"
          : undefined
      }
    />
  ) : (
    <EmployeeDirectory api={api} base={base} canWrite={allowed("write")} />
  );
}
