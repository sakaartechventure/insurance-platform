"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  insuranceModes,
  insurerChannels,
  insurerClassifications,
  insurerContactTypes,
  insurerPermissions,
  platformMasterWrite,
  type CapabilityModes,
} from "@insurance/contracts";
import { formatAdminDate } from "./admin-presentation";
import type { Api, Capability, Page } from "./workspace-api";

const directory = "/insurance-companies";
const modeLabels: Record<string, string> = {
  API: "Insurer API",
  RATE_SHEET: "Approved rate sheet",
  ASSISTED: "Assisted / manual",
  UNAVAILABLE: "Unavailable",
  INSURER_PAYMENT: "Insurer payment",
  AUTHORIZED_PROVIDER: "Authorized payment provider",
  VERIFIED_MANUAL: "Verified manual processing",
};
const actionLabels = {
  quotation: "Quotation",
  proposal: "Proposal",
  payment: "Payment",
  issuance: "Policy issuance",
  servicing: "Policy servicing",
};
const channelLabels = {
  b2c: "B2C",
  posp: "POSP",
  employeeAssisted: "Employee-assisted",
};

type Insurer = {
  revision: number;
  id: string;
  identifier: string;
  shortCode: string;
  name: string;
  legalName: string;
  classification: keyof typeof insurerClassifications;
  registrationReference: string | null;
  website: string | null;
  logoReference: string | null;
  status: "ACTIVE" | "INACTIVE";
};
type Contact = {
  name: string | null;
  email: string | null;
  phone: string | null;
};
type Partnership = {
  revision: number;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  effectiveDate: string;
  expiryDate: string | null;
  internalReference: string | null;
  agreementReference: string | null;
  contacts: Record<(typeof insurerContactTypes)[number], Contact>;
  channels: Record<(typeof insurerChannels)[number], boolean>;
  capabilities: CapabilityModes;
  newSalesEnabled: boolean;
};
type Details = {
  insurer: Insurer;
  partnership: Partnership | null;
  availability: {
    available: boolean;
    blockers: string[];
    integrationStatus: "NOT_VERIFIED";
  };
};
type Audit = {
  id: string;
  createdAt: string;
  action: keyof typeof auditLabels;
  actor: { email: string } | null;
  details: { before: unknown; after: unknown };
};
const auditLabels = {
  "insurance.company.created": "Insurance company added",
  "insurance.company.updated": "Insurance company updated",
  "insurance.partnership.created": "Partnership added",
  "insurance.partnership.updated": "Partnership updated",
};

function useInsuranceData<T>(api: Api, url: string, keepData = false) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    setState((current) => (keepData ? { data: current.data } : {}));
    api<T>(url, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data });
      },
      (error: Error) => {
        if (!controller.signal.aborted) setState({ error: error.message });
      },
    );
    return () => controller.abort();
  }, [api, url, keepData]);
  return state;
}

function Loading({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="notice error">
      {error}
    </p>
  ) : (
    <p role="status">Loading insurance configuration…</p>
  );
}

function Pager({
  page,
  size,
  total,
  onChange,
}: Page<unknown> & { onChange: (page: number) => void }) {
  return (
    <div className="panel-footer">
      <span>
        {total ? (page - 1) * size + 1 : 0}–{Math.min(page * size, total)} of{" "}
        {total}
      </span>
      <div className="insurance-actions">
        <button
          className="button"
          disabled={page === 1}
          onClick={() => onChange(page - 1)}
        >
          Previous
        </button>
        <button
          className="button"
          disabled={page * size >= total}
          onClick={() => onChange(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

function Status({ status }: { status: string }) {
  return (
    <span className={status === "ACTIVE" ? "status active" : "status"}>
      {status === "NONE"
        ? "No partnership"
        : status[0] + status.slice(1).toLowerCase()}
    </span>
  );
}

function Directory({
  api,
  base,
  canWrite,
}: {
  api: Api;
  base: string;
  canWrite: boolean;
}) {
  const [query, setQuery] = useState("page=1");
  const { data, error } = useInsuranceData<
    Page<Insurer & { partnershipStatus: string | null }>
  >(api, base + "?" + query);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams({ page: "1" });
    for (const key of [
      "search",
      "status",
      "classification",
      "sort",
      "direction",
    ]) {
      const value = form.get(key)?.toString();
      if (value) next.set(key, value);
    }
    setQuery(next.toString());
  }
  return (
    <>
      <div className="panel-heading">
        <div>
          <h1>Insurance companies</h1>
          <p className="subtitle">
            Manage insurer identities and the selected organization’s
            distribution partnerships.
          </p>
        </div>
        {canWrite && (
          <Link className="button primary" href={directory + "/new"}>
            Add insurance company
          </Link>
        )}
      </div>
      <section className="panel stack">
        <form className="insurance-grid insurance-filters" onSubmit={apply}>
          <label>
            Search
            <input
              name="search"
              maxLength={120}
              placeholder="Name, identifier or short code"
            />
          </label>
          <label>
            Classification
            <select name="classification">
              <option value="">All classifications</option>
              {Object.entries(insurerClassifications).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Insurer status
            <select name="status">
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </label>
          <label>
            Sort by
            <select name="sort">
              <option value="name">Name</option>
              <option value="identifier">Identifier</option>
              <option value="classification">Classification</option>
              <option value="status">Insurer status</option>
            </select>
          </label>
          <label>
            Direction
            <select name="direction">
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          </label>
          <button className="button">Apply filters</button>
        </form>
        {!data ? (
          <Loading error={error} />
        ) : (
          <>
            {data.items.length === 0 ? (
              <p className="notice">
                No insurance companies match your filters.
              </p>
            ) : (
              <ul className="insurance-directory">
                {data.items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <Link
                        className="insurance-link"
                        href={directory + "/" + item.id}
                      >
                        {item.name}
                      </Link>
                      <p>
                        {item.identifier} · {item.shortCode}
                      </p>
                    </div>
                    <div>
                      <small>Classification</small>
                      <p>{insurerClassifications[item.classification]}</p>
                    </div>
                    <div>
                      <small>Insurer</small>
                      <div>
                        <Status status={item.status} />
                      </div>
                    </div>
                    <div>
                      <small>Partnership</small>
                      <div>
                        <Status status={item.partnershipStatus ?? "NONE"} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Pager
              {...data}
              onChange={(page) => {
                const next = new URLSearchParams(query);
                next.set("page", String(page));
                setQuery(next.toString());
              }}
            />
          </>
        )}
      </section>
    </>
  );
}

function useSave(api: Api) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save<T>(
    url: string,
    method: string,
    body: unknown,
    onSaved: (data: T) => void,
  ) {
    setBusy(true);
    setError("");
    try {
      onSaved(await api<T>(url, { method, body: JSON.stringify(body) }));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, save };
}

function MasterForm({
  api,
  base,
  insurer,
}: {
  api: Api;
  base: string;
  insurer?: Insurer;
}) {
  const router = useRouter();
  const { error, busy, save } = useSave(api);
  const cancel = insurer ? directory + "/" + insurer.id : directory;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = Object.fromEntries(
      Array.from(form, ([key, value]) => [
        key,
        value.toString().trim() || null,
      ]),
    );
    void save<Insurer>(
      insurer ? base + "/" + insurer.id : base,
      insurer ? "PATCH" : "POST",
      { ...data, expectedRevision: insurer?.revision },
      ({ id }) => router.push(directory + "/" + id),
    );
  }
  return (
    <>
      <Link className="insurance-link" href={cancel}>
        {insurer ? "Back to insurer" : "Back to directory"}
      </Link>
      <h1>{insurer ? "Edit insurance company" : "Add insurance company"}</h1>
      <section className="panel stack">
        <h2>Insurer identity</h2>
        <p className="subtitle">
          Platform stewards manage this shared insurer identity.
        </p>
        <form className="stack" onSubmit={submit}>
          <div className="insurance-grid">
            <label>
              Company name
              <input
                name="name"
                required
                maxLength={160}
                defaultValue={insurer?.name}
              />
            </label>
            <label>
              Legal name
              <input
                name="legalName"
                required
                maxLength={200}
                defaultValue={insurer?.legalName}
              />
            </label>
            <label>
              Unique identifier
              <input
                name="identifier"
                required
                maxLength={64}
                defaultValue={insurer?.identifier}
              />
            </label>
            <label>
              Short code
              <input
                name="shortCode"
                required
                maxLength={24}
                defaultValue={insurer?.shortCode}
              />
            </label>
            <label>
              Classification
              <select
                name="classification"
                defaultValue={insurer?.classification ?? ""}
                required
              >
                <option value="" disabled>
                  Select classification
                </option>
                {Object.entries(insurerClassifications).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Operational status
              <select
                name="status"
                defaultValue={insurer?.status ?? "INACTIVE"}
              >
                <option value="INACTIVE">Inactive</option>
                <option value="ACTIVE">Active</option>
              </select>
            </label>
            <label>
              Regulatory registration reference
              <input
                name="registrationReference"
                maxLength={100}
                defaultValue={insurer?.registrationReference ?? ""}
              />
            </label>
            <label>
              Official website
              <input
                type="url"
                name="website"
                maxLength={500}
                defaultValue={insurer?.website ?? ""}
              />
            </label>
            <label>
              Logo reference
              <input
                name="logoReference"
                maxLength={500}
                defaultValue={insurer?.logoReference ?? ""}
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <div className="insurance-actions">
            <button className="button primary" disabled={busy}>
              {busy ? "Saving…" : "Save insurance company"}
            </button>
            <Link className="button" href={cancel}>
              Cancel
            </Link>
          </div>
        </form>
      </section>
    </>
  );
}

function PartnershipForm({
  api,
  url,
  partnership,
  onSaved,
}: {
  api: Api;
  url: string;
  partnership: Partnership | null;
  onSaved: () => void;
}) {
  const { error, busy, save } = useSave(api);
  const [editRevision, setEditRevision] = useState(partnership?.revision ?? 0);
  const [primary, setPrimary] = useState<Record<string, string>>(
    Object.fromEntries(
      Object.entries(partnership?.capabilities ?? {}).map(([action, value]) => [
        action,
        value.primary,
      ]),
    ),
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => form.get(key)?.toString().trim() || null;
    const contacts = Object.fromEntries(
      insurerContactTypes.map((type) => [
        type,
        {
          name: value(type + "-name"),
          email: value(type + "-email"),
          phone: value(type + "-phone"),
        },
      ]),
    );
    const channels = Object.fromEntries(
      insurerChannels.map((key) => [key, form.has(key)]),
    );
    const capabilities = Object.fromEntries(
      Object.keys(insuranceModes).map((action) => [
        action,
        {
          primary: primary[action] ?? "UNAVAILABLE",
          alternatives: form.getAll(action + "-alternative"),
        },
      ]),
    );
    void save(
      url,
      "PUT",
      {
        expectedRevision: editRevision,
        status: value("status"),
        effectiveDate: value("effectiveDate"),
        expiryDate: value("expiryDate"),
        internalReference: value("internalReference"),
        agreementReference: value("agreementReference"),
        contacts,
        channels,
        capabilities,
        newSalesEnabled: form.has("newSalesEnabled"),
      },
      () => {
        setEditRevision(editRevision + 1);
        onSaved();
      },
    );
  }
  return (
    <form className="stack" onSubmit={submit}>
      <section className="panel stack" id="partnership">
        <h2>Organization partnership</h2>
        <div className="insurance-grid">
          <label>
            Partnership status
            <select name="status" defaultValue={partnership?.status ?? "DRAFT"}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </label>
          <label>
            Effective date
            <input
              type="date"
              name="effectiveDate"
              required
              defaultValue={partnership?.effectiveDate}
            />
          </label>
          <label>
            Expiry date
            <input
              type="date"
              name="expiryDate"
              defaultValue={partnership?.expiryDate ?? ""}
            />
          </label>
          <label>
            Internal insurer reference
            <input
              name="internalReference"
              maxLength={100}
              defaultValue={partnership?.internalReference ?? ""}
            />
          </label>
          <label>
            Agreement reference
            <input
              name="agreementReference"
              maxLength={100}
              defaultValue={partnership?.agreementReference ?? ""}
            />
          </label>
        </div>
      </section>
      <section className="panel stack" id="capabilities">
        <h2>Operational capabilities</h2>
        <p className="subtitle">
          Configure an insurer-level default and optional alternatives for each
          action. API uses an insurer connection, approved rate sheets use
          reviewed rates, and assisted modes require staff processing.
        </p>
        <p className="notice">
          Integration status is unverified. Operational verification is pending
          for all modes.
        </p>
        <div className="insurance-grid">
          {Object.entries(insuranceModes).map(([key, modes]) => {
            const action = key as keyof CapabilityModes;
            const chosen = primary[action] ?? "UNAVAILABLE";
            const initial = partnership?.capabilities[action];
            return (
              <fieldset className="insurance-fieldset" key={action}>
                <legend>{actionLabels[action]}</legend>
                <label>
                  Primary mode
                  <select
                    value={chosen}
                    onChange={(event) =>
                      setPrimary({ ...primary, [action]: event.target.value })
                    }
                  >
                    {modes.map((mode) => (
                      <option key={mode} value={mode}>
                        {modeLabels[mode]}
                      </option>
                    ))}
                  </select>
                </label>
                {chosen !== "UNAVAILABLE" && (
                  <div className="insurance-options" key={chosen}>
                    <small>Alternatives</small>
                    {modes
                      .filter(
                        (mode) => mode !== chosen && mode !== "UNAVAILABLE",
                      )
                      .map((mode) => (
                        <label key={mode}>
                          <input
                            type="checkbox"
                            name={action + "-alternative"}
                            value={mode}
                            defaultChecked={
                              initial?.primary === chosen &&
                              initial.alternatives.some((item) => item === mode)
                            }
                          />
                          {modeLabels[mode]}
                        </label>
                      ))}
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
      </section>
      <section className="panel stack">
        <h2>Contacts</h2>
        <div className="insurance-grid">
          {insurerContactTypes.map((type) => (
            <fieldset className="insurance-fieldset" key={type}>
              <legend className="insurance-capitalize">{type} contact</legend>
              <label>
                Name
                <input
                  name={type + "-name"}
                  maxLength={120}
                  defaultValue={partnership?.contacts[type].name ?? ""}
                />
              </label>
              <label>
                Email
                <input
                  type="email"
                  name={type + "-email"}
                  maxLength={254}
                  defaultValue={partnership?.contacts[type].email ?? ""}
                />
              </label>
              <label>
                Phone
                <input
                  type="tel"
                  name={type + "-phone"}
                  maxLength={40}
                  defaultValue={partnership?.contacts[type].phone ?? ""}
                />
              </label>
            </fieldset>
          ))}
        </div>
      </section>
      <section className="panel stack">
        <h2>Sales availability</h2>
        <fieldset className="insurance-fieldset insurance-options">
          <legend>Sales channels</legend>
          {insurerChannels.map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                name={key}
                defaultChecked={partnership?.channels[key]}
              />
              {channelLabels[key]}
            </label>
          ))}
        </fieldset>
        <label className="insurance-check">
          <input
            type="checkbox"
            name="newSalesEnabled"
            defaultChecked={partnership?.newSalesEnabled}
          />{" "}
          Enable new sales in configuration
        </label>
        <p className="subtitle">
          This records sales intent. New sales stay blocked pending operational
          verification.
        </p>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <div className="insurance-actions">
          <button className="button primary" disabled={busy}>
            {busy ? "Saving…" : "Save partnership"}
          </button>
        </div>
      </section>
    </form>
  );
}

function History({ api, url }: { api: Api; url: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useInsuranceData<Page<Audit>>(
    api,
    url + "/audit?page=" + page + "&size=10",
  );
  return (
    <section className="panel stack">
      <h2>Configuration audit history</h2>
      <p className="subtitle">
        Changes recorded for the selected organization.
      </p>
      {!data ? (
        <Loading error={error} />
      ) : data.items.length === 0 ? (
        <p>No changes recorded for this organization.</p>
      ) : (
        <>
          <ul className="insurance-audit">
            {data.items.map((event) => (
              <li key={event.id}>
                <details>
                  <summary>
                    <strong>{auditLabels[event.action]}</strong>
                    <span>
                      {formatAdminDate(event.createdAt)} ·{" "}
                      {event.actor?.email ?? "System"}
                    </span>
                  </summary>
                  <div className="insurance-grid">
                    <div>
                      <strong>Before</strong>
                      <pre>
                        {JSON.stringify(event.details.before, null, 2) ?? "—"}
                      </pre>
                    </div>
                    <div>
                      <strong>After</strong>
                      <pre>{JSON.stringify(event.details.after, null, 2)}</pre>
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
          <Pager {...data} onChange={setPage} />
        </>
      )}
    </section>
  );
}

function DetailsView({
  api,
  url,
  id,
  canEdit,
  canPartner,
  path,
}: {
  api: Api;
  url: string;
  id: string;
  canEdit: boolean;
  canPartner: boolean;
  path: string;
}) {
  const [revision, setRevision] = useState(0);
  const { data, error } = useInsuranceData<Details>(
    api,
    url + "?revision=" + revision,
    true,
  );
  if (!data) return <Loading error={error} />;
  const { insurer, partnership, availability } = data;
  if (path.endsWith("/edit"))
    return canEdit ? (
      <MasterForm
        api={api}
        base={url.slice(0, -(id.length + 1))}
        insurer={insurer}
      />
    ) : (
      <p className="notice">
        Insurer identity editing requires platform stewardship.
      </p>
    );
  return (
    <>
      <Link className="insurance-link" href={directory}>
        Back to directory
      </Link>
      <div className="panel-heading">
        <div>
          <h1>{insurer.name}</h1>
          <p className="subtitle">
            {insurer.legalName} · {insurer.identifier} · {insurer.shortCode}
          </p>
        </div>
        {canEdit && (
          <Link className="button" href={directory + "/" + id + "/edit"}>
            Edit insurance company
          </Link>
        )}
      </div>
      {revision > 0 && (
        <p role="status" className="notice success">
          Partnership saved.
        </p>
      )}
      <section className="panel stack">
        <h2>Insurer overview</h2>
        <dl className="insurance-grid insurance-facts">
          <div>
            <dt>Classification</dt>
            <dd>{insurerClassifications[insurer.classification]}</dd>
          </div>
          <div>
            <dt>Insurer status</dt>
            <dd>
              <Status status={insurer.status} />
            </dd>
          </div>
          <div>
            <dt>Partnership status</dt>
            <dd>
              <Status status={partnership?.status ?? "NONE"} />
            </dd>
          </div>
          <div>
            <dt>Regulatory reference</dt>
            <dd>{insurer.registrationReference ?? "—"}</dd>
          </div>
          <div>
            <dt>Website</dt>
            <dd>
              {insurer.website ? (
                <a className="insurance-link" href={insurer.website}>
                  Official website
                </a>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Logo reference</dt>
            <dd>{insurer.logoReference ?? "—"}</dd>
          </div>
        </dl>
        <strong>New sales blocked · Integrations unverified</strong>
        <ul className="insurance-reasons">
          {availability.blockers.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        {canPartner && (
          <div className="insurance-actions">
            <a className="button" href="#partnership">
              Partnership configuration
            </a>
            <a className="button" href="#capabilities">
              Operational capabilities
            </a>
          </div>
        )}
      </section>
      {canPartner ? (
        <PartnershipForm
          api={api}
          url={url + "/partnership"}
          partnership={partnership}
          onSaved={() => setRevision(revision + 1)}
        />
      ) : (
        partnership && (
          <section className="panel stack">
            <h2>Partnership configuration</h2>
            <dl className="insurance-grid insurance-facts">
              <div>
                <dt>Effective date</dt>
                <dd>{formatAdminDate(partnership.effectiveDate)}</dd>
              </div>
              <div>
                <dt>Expiry date</dt>
                <dd>
                  {partnership.expiryDate
                    ? formatAdminDate(partnership.expiryDate)
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Internal reference</dt>
                <dd>{partnership.internalReference ?? "—"}</dd>
              </div>
              <div>
                <dt>Agreement reference</dt>
                <dd>{partnership.agreementReference ?? "—"}</dd>
              </div>
              <div>
                <dt>Channels</dt>
                <dd>
                  {insurerChannels
                    .filter((key) => partnership.channels[key])
                    .map((key) => channelLabels[key])
                    .join(", ") || "None"}
                </dd>
              </div>
              <div>
                <dt>New sales configured</dt>
                <dd>{partnership.newSalesEnabled ? "Enabled" : "Disabled"}</dd>
              </div>
              {insurerContactTypes.map((type) => (
                <div key={type}>
                  <dt className="insurance-capitalize">{type} contact</dt>
                  <dd>
                    {Object.values(partnership.contacts[type])
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </dd>
                </div>
              ))}
              {Object.entries(partnership.capabilities).map(([key, value]) => (
                <div key={key}>
                  <dt>{actionLabels[key as keyof CapabilityModes]}</dt>
                  <dd>
                    {modeLabels[value.primary]}
                    {value.alternatives.length
                      ? " · Alternatives: " +
                        value.alternatives
                          .map((mode) => modeLabels[mode])
                          .join(", ")
                      : ""}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )
      )}
      <History key={revision} api={api} url={url} />
    </>
  );
}

export function InsuranceWorkspace({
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
  const has = (code: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === code,
    );
  const base = "/v1/organizations/" + company + "/insurance-companies";
  const id = path.split("/")[2];
  if (!has(insurerPermissions.read))
    return (
      <p className="notice">
        Insurance companies require company-wide read access.
      </p>
    );
  const canEdit = has(platformMasterWrite);
  if (!id) return <Directory api={api} base={base} canWrite={canEdit} />;
  if (id === "new")
    return canEdit ? (
      <MasterForm api={api} base={base} />
    ) : (
      <p className="notice">Adding an insurer requires platform stewardship.</p>
    );
  return (
    <DetailsView
      api={api}
      url={base + "/" + id}
      id={id}
      path={path}
      canEdit={canEdit}
      canPartner={has(insurerPermissions.partnershipWrite)}
    />
  );
}
