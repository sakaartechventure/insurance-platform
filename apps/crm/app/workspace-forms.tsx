"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  clearInvalidSelections,
  matchesFormCondition,
  selectionOptions,
  type FormValue,
  type GroupValues,
  type RuntimeField,
} from "@insurance/contracts";
import {
  request,
  type Customer,
  type Form,
  type Item,
  type Options,
  type Page,
  type Work,
} from "./crm-api";
import {
  ActionButton,
  Back,
  ErrorMessage,
  Heading,
  useAfterSave,
} from "./workspace";

type Values = Record<string, FormValue>;
type ResponseEdit = { values: Values; clear: string[]; groups?: GroupValues };

function Field({
  field,
  value,
  set,
  values,
  disabled,
}: {
  field: RuntimeField;
  value?: FormValue;
  set: (value?: FormValue) => void;
  values: Values;
  disabled: boolean;
}) {
  const options = selectionOptions(field, values);
  const caption = field.help ?? field.description;
  let input;
  switch (field.type) {
    case "boolean":
      input = (
        <select
          value={value === undefined ? "" : String(value)}
          disabled={disabled}
          onChange={(event) =>
            set(
              event.target.value === ""
                ? undefined
                : event.target.value === "true",
            )
          }
        >
          <option value="">Choose</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      );
      break;
    case "single":
      input = (
        <select
          value={String(value ?? "")}
          disabled={disabled}
          onChange={(event) => set(event.target.value || undefined)}
        >
          <option value="">Choose</option>
          {options.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      );
      break;
    case "multiple":
      input = (
        <select
          multiple
          disabled={disabled}
          value={Array.isArray(value) ? value : []}
          onChange={(event) =>
            set(Array.from(event.target.selectedOptions, ({ value }) => value))
          }
        >
          {options.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      );
      break;
    case "multiline":
      input = (
        <textarea
          disabled={disabled}
          value={String(value ?? "")}
          onChange={(event) => set(event.target.value || undefined)}
        />
      );
      break;
    case "integer":
    case "currency":
    case "decimal":
      input = (
        <input
          type="number"
          step={field.type === "decimal" ? "any" : 1}
          disabled={disabled}
          value={String(value ?? "")}
          onChange={(event) =>
            set(event.target.value ? Number(event.target.value) : undefined)
          }
        />
      );
      break;
    default:
      input = (
        <input
          type={field.type === "date" ? "date" : "text"}
          disabled={disabled}
          value={String(value ?? "")}
          onChange={(event) => set(event.target.value || undefined)}
        />
      );
  }
  return (
    <label>
      {field.label}
      {input}
      {caption && <small>{caption}</small>}
    </label>
  );
}

export function Answers({
  form,
  onChange,
}: {
  form: Form;
  onChange?: (edit: ResponseEdit) => void;
}) {
  const [values, setValues] = useState<Values>(form.values);
  const [groups, setGroups] = useState<GroupValues>(form.groups);
  const byKey = new Map(form.fields.map((field) => [field.key, field]));
  const writable = new Set(form.writable);
  const definition = {
    key: "crm",
    label: form.label,
    retired: false,
    steps: [
      {
        label: form.label,
        groups: [{ label: form.label, fields: form.steps }],
      },
    ],
    repeating: form.repeating,
  };
  const bundle = { fields: form.fields, forms: [definition] };
  const matches = (
    condition: Form["steps"][number]["visibleWhen"],
    top: Values,
  ) => !condition || matchesFormCondition(bundle, definition, top, condition);
  const activeSteps = (top: Values) =>
    form.steps.filter(({ visibleWhen }) => matches(visibleWhen, top));
  const activeFields = (
    group: Form["repeating"][number],
    top: Values,
    row: Values,
  ) =>
    group.fields.filter(({ visibleWhen }) =>
      matches(visibleWhen, { ...top, ...row }),
    );
  function notify(next: Values, rows: GroupValues) {
    const allowed = new Set(activeSteps(next).map(({ field }) => field));
    const set = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) =>
          allowed.has(key) &&
          writable.has(key) &&
          JSON.stringify(form.values[key]) !== JSON.stringify(value),
      ),
    );
    const clear = Object.keys(form.values).filter(
      (key) =>
        allowed.has(key) && writable.has(key) && !Object.hasOwn(next, key),
    );
    const updateGroups: GroupValues = {};
    for (const group of form.repeating) {
      if (!matches(group.visibleWhen, next)) continue;
      const current = rows[group.key] ?? [];
      if (
        JSON.stringify(current) === JSON.stringify(form.groups[group.key] ?? [])
      )
        continue;
      updateGroups[group.key] = current.map(({ rowId, values }) => {
        const keys = new Set(
          activeFields(group, next, values).map(({ field }) => field),
        );
        return {
          rowId,
          values: Object.fromEntries(
            Object.entries(values).filter(
              ([key]) => keys.has(key) && writable.has(key),
            ),
          ),
        };
      });
    }
    onChange?.({
      values: set,
      clear,
      ...(Object.keys(updateGroups).length ? { groups: updateGroups } : {}),
    });
  }
  function setTop(key: string, value?: FormValue) {
    const next = { ...values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    const selected = clearInvalidSelections(form.fields, next).values;
    setValues(selected);
    notify(selected, groups);
  }
  function setRows(group: string, rows: GroupValues[string]) {
    const next = { ...groups, [group]: rows };
    setGroups(next);
    notify(values, next);
  }
  return (
    <section className="crm-panel crm-stack">
      <div>
        <h2>{form.label}</h2>
        <p className="crm-sub">
          Pinned form {form.versionId.slice(0, 8)} ·{" "}
          {form.complete ? "Complete" : "Incomplete"}
        </p>
      </div>
      <div className="crm-form-grid">
        {activeSteps(values).map(({ field: key }) => {
          const field = byKey.get(key);
          return (
            field && (
              <Field
                key={key}
                field={field}
                value={values[key]}
                set={(next) => setTop(key, next)}
                values={values}
                disabled={!onChange || !writable.has(key)}
              />
            )
          );
        })}
      </div>
      {form.repeating
        .filter(({ visibleWhen }) => matches(visibleWhen, values))
        .map((group) => {
          const rows = groups[group.key] ?? [];
          const canEdit =
            !!onChange && group.fields.some(({ field }) => writable.has(field));
          return (
            <fieldset key={group.key} className="crm-stack crm-group">
              <legend>{group.label}</legend>
              {rows.map((row, index) => (
                <div key={row.rowId} className="crm-stack crm-panel">
                  <div className="crm-inline">
                    <strong>
                      {group.label} {index + 1}
                    </strong>
                    {canEdit && (
                      <button
                        type="button"
                        className="crm-link"
                        onClick={() =>
                          setRows(
                            group.key,
                            rows.filter(({ rowId }) => rowId !== row.rowId),
                          )
                        }
                      >
                        Remove row
                      </button>
                    )}
                  </div>
                  <div className="crm-form-grid">
                    {activeFields(group, values, row.values).map(
                      ({ field: key }) => {
                        const field = byKey.get(key);
                        return (
                          field && (
                            <Field
                              key={key}
                              field={field}
                              values={{ ...values, ...row.values }}
                              value={row.values[key]}
                              disabled={!canEdit || !writable.has(key)}
                              set={(value) => {
                                const next = { ...row.values };
                                if (value === undefined) delete next[key];
                                else next[key] = value;
                                const fields = group.fields.flatMap(
                                  ({ field }) => byKey.get(field) ?? [],
                                );
                                const updated = clearInvalidSelections(
                                  fields,
                                  next,
                                  values,
                                ).values;
                                setRows(
                                  group.key,
                                  rows.map((previous) =>
                                    previous.rowId === row.rowId
                                      ? { ...row, values: updated }
                                      : previous,
                                  ),
                                );
                              }}
                            />
                          )
                        );
                      },
                    )}
                  </div>
                </div>
              ))}
              {canEdit && rows.length < group.maxRows && (
                <button
                  type="button"
                  className="crm-secondary"
                  onClick={() =>
                    setRows(group.key, [
                      ...rows,
                      { rowId: crypto.randomUUID(), values: {} },
                    ])
                  }
                >
                  Add row
                </button>
              )}
            </fieldset>
          );
        })}
      {form.documents.length > 0 && (
        <div>
          <h3>Document requirements</h3>
          <ul className="crm-events">
            {form.documents.map(({ id, label, status }, index) => (
              <li key={id ?? index}>
                {label}
                <span>{status.toLowerCase()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function CustomerPicker({
  base,
  selected,
  onSelect,
}: {
  base: string;
  selected: Item | null;
  onSelect: (item: Item | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!search.trim()) return;
    let current = true;
    request<Page<Item>>(
      base + "/customers?selectable=1&q=" + encodeURIComponent(search),
    )
      .then(({ items }) => {
        if (current) {
          setItems(items);
          setError("");
        }
      })
      .catch((problem: Error) => {
        if (current) setError(problem.message);
      });
    return () => {
      current = false;
    };
  }, [base, search]);
  return (
    <div className="crm-stack">
      {selected ? (
        <div className="crm-inline">
          <span>{selected.name}</span>
          <button
            type="button"
            className="crm-link"
            onClick={() => {
              setItems([]);
              setSearch("");
              onSelect(null);
            }}
          >
            Clear selection
          </button>
        </div>
      ) : (
        <>
          <label>
            Find customer or prospect
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by synthetic name"
            />
          </label>
          <ErrorMessage message={error} />
          {!!search.trim() && (
            <div className="crm-picker">
              {items.length ? (
                items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="crm-secondary"
                    onClick={() => {
                      setSearch("");
                      onSelect(item);
                    }}
                  >
                    {item.name}
                  </button>
                ))
              ) : (
                <span>No matching customers.</span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const val = (data: FormData, key: string) => String(data.get(key) ?? "");
const optional = (data: FormData, key: string) => val(data, key) || null;
const lineItems = (data: FormData, key: string) =>
  val(data, key)
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);

export function CustomerEditor({
  base,
  options,
  customer,
}: {
  base: string;
  options: Options;
  customer?: Customer;
}) {
  const save = useAfterSave();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [responses, setResponses] = useState<ResponseEdit>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const form = options.forms.find(({ key }) => key === val(data, "form"));
    const contacts = [
      ...lineItems(data, "emails").map((value) => ({ kind: "EMAIL", value })),
      ...lineItems(data, "phones").map((value) => ({ kind: "PHONE", value })),
      ...lineItems(data, "references").map((value) => ({
        kind: "IDENTITY",
        value,
      })),
    ];
    const addresses = lineItems(data, "addresses");
    setBusy(true);
    setError("");
    try {
      const result = await request<{ id: string }>(
        base + "/customers" + (customer ? "/" + customer.id : ""),
        customer ? "PATCH" : "POST",
        {
          ...(customer
            ? { revision: customer.revision }
            : {
                type: val(data, "type"),
                unitId: optional(data, "unit"),
                ...(form
                  ? { form: { key: form.key, versionId: form.versionId } }
                  : {}),
              }),
          name: val(data, "name"),
          status: val(data, "status"),
          ...(customer?.canWriteContact || (!customer && contacts.length)
            ? { contacts }
            : {}),
          ...(customer?.canWriteContact || (!customer && addresses.length)
            ? { addresses }
            : {}),
          ...(responses ? { responses } : {}),
        },
      );
      save("/customers/" + result.id);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const get = (kind: string) =>
    customer?.contacts
      .filter((item) => item.kind === kind)
      .map(({ value }) => value)
      .join("\n") ?? "";
  return (
    <>
      <Back href={customer ? "/customers/" + customer.id : "/customers"}>
        Customers
      </Back>
      <Heading
        title={customer ? "Edit customer" : "New customer"}
        description="Use names and contact references reserved for synthetic testing."
      />
      <form onSubmit={submit} className="crm-stack">
        <section className="crm-panel crm-stack">
          <h2>Identity and ownership</h2>
          <div className="crm-form-grid">
            <label>
              Display name
              <input
                name="name"
                required
                placeholder="Synthetic Avery"
                defaultValue={customer?.name}
              />
            </label>
            {!customer && (
              <label>
                Customer type
                <select name="type">
                  <option value="INDIVIDUAL">Individual</option>
                  <option value="CORPORATE">Corporate</option>
                </select>
              </label>
            )}
            <label>
              Lifecycle
              <select
                name="status"
                defaultValue={customer?.status ?? "PROSPECT"}
              >
                <option value="PROSPECT">Prospect</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </label>
            {!customer && (
              <>
                <UnitSelect units={options.creationUnits} options={options} />
                <label>
                  Custom fields
                  <select name="form">
                    <option value="">No custom form</option>
                    {options.forms
                      .filter(({ channel }) => !channel)
                      .map(({ key, label }) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
          </div>
        </section>
        {customer?.canWriteContact && (
          <section className="crm-panel crm-stack">
            <h2>Protected contact information</h2>
            <div className="crm-form-grid">
              <label>
                Emails, one per line
                <textarea
                  name="emails"
                  defaultValue={get("EMAIL")}
                  placeholder="synthetic101@example.invalid"
                />
              </label>
              <label>
                Fictional phones, one per line
                <textarea
                  name="phones"
                  defaultValue={get("PHONE")}
                  placeholder="+1 202 555 0101"
                />
              </label>
              <label>
                Identity references, one per line
                <textarea
                  name="references"
                  defaultValue={get("IDENTITY")}
                  placeholder="SYNTHETIC-101"
                />
              </label>
              <label>
                Address tokens, one per line
                <textarea
                  name="addresses"
                  defaultValue={customer.addresses.join("\n")}
                  placeholder="SYNTHETIC-102"
                />
              </label>
            </div>
          </section>
        )}
        {customer?.form && (
          <Answers
            key={customer.revision}
            form={customer.form}
            onChange={setResponses}
          />
        )}
        <ErrorMessage message={error} />
        <div>
          <ActionButton disabled={busy}>Save customer</ActionButton>
        </div>
      </form>
    </>
  );
}

export function UnitSelect({
  units,
  options,
  current,
  onChange,
}: {
  units: (string | null)[];
  options: Options;
  current?: string | null;
  onChange?: (id: string | null) => void;
}) {
  return (
    <label>
      Unit
      <select
        name="unit"
        {...(onChange
          ? {
              value: current ?? "",
              onChange: (event) => onChange(event.target.value || null),
            }
          : { defaultValue: current ?? units[0] ?? "" })}
      >
        {units.map((id) => (
          <option key={id ?? "company"} value={id ?? ""}>
            {id
              ? (options.units.find((unit) => unit.id === id)?.name ?? "Unit")
              : "Company"}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EnquiryEditor({
  base,
  options,
  enquiry,
}: {
  base: string;
  options: Options;
  enquiry?: Work;
}) {
  const save = useAfterSave();
  const [customer, setCustomer] = useState<Item | null>(
    enquiry?.customer ?? null,
  );
  const [customerChanged, setCustomerChanged] = useState(false);
  const [responses, setResponses] = useState<ResponseEdit>();
  const [source, setSource] = useState(enquiry?.source ?? "EMPLOYEE");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const channel =
    source === "WEBSITE"
      ? "b2c"
      : source === "POSP"
        ? "posp"
        : "employeeAssisted";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const form = options.forms.find(({ key }) => key === val(data, "form"));
    const button = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ id: string }>(
        base + "/enquiries" + (enquiry ? "/" + enquiry.id : ""),
        enquiry ? "PATCH" : "POST",
        {
          ...(enquiry
            ? { revision: enquiry.revision }
            : { unitId: optional(data, "unit") }),
          ...(form
            ? { form: { key: form.key, versionId: form.versionId } }
            : {}),
          ...(!enquiry || customerChanged
            ? { customerId: customer?.id ?? null }
            : {}),
          categoryId: enquiry?.form
            ? enquiry.categoryId
            : optional(data, "category"),
          requirement: optional(data, "requirement"),
          source,
          channel: enquiry?.form ? enquiry.channel : val(data, "channel"),
          campaignRef: optional(data, "campaign"),
          referralRef: optional(data, "referral"),
          priority: val(data, "priority"),
          state: button?.value ?? "DRAFT",
          ...(responses ? { responses } : {}),
        },
      );
      save("/enquiries/" + result.id + (form && !enquiry ? "/edit" : ""));
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Back href={enquiry ? "/enquiries/" + enquiry.id : "/enquiries"}>
        Enquiries
      </Back>
      <Heading
        title={enquiry ? "Edit enquiry" : "New enquiry"}
        description="Save a draft while the requirement or form answers are incomplete."
      />
      <form onSubmit={submit} className="crm-stack" key={enquiry?.revision}>
        <section className="crm-panel crm-stack">
          <h2>Customer or prospect</h2>
          <CustomerPicker
            base={base}
            selected={customer}
            onSelect={(item) => {
              setCustomerChanged(true);
              setCustomer(item);
            }}
          />
        </section>
        <section className="crm-panel crm-stack">
          <h2>Insurance requirement</h2>
          <div className="crm-form-grid">
            <label>
              Product category
              <select
                name="category"
                disabled={!!enquiry?.form}
                defaultValue={enquiry?.categoryId ?? ""}
              >
                <option value="">Select a category</option>
                {options.categories.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Requirement
              <select
                name="requirement"
                defaultValue={enquiry?.requirement ?? ""}
              >
                <option value="">Select a requirement</option>
                {["New cover", "Renewal enquiry", "Coverage review"].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  ),
                )}
              </select>
            </label>
            <label>
              Priority
              <select
                name="priority"
                defaultValue={enquiry?.priority ?? "NORMAL"}
              >
                <option value="NORMAL">Normal</option>
                <option value="LOW">Low</option>
                <option value="HIGH">High</option>
              </select>
            </label>
            {!enquiry && (
              <UnitSelect units={options.creationUnits} options={options} />
            )}
            {!enquiry?.form && (
              <label>
                Pinned form
                <select name="form" key={channel}>
                  <option value="">No attached form</option>
                  {options.forms
                    .filter((item) => !item.channel || item.channel === channel)
                    .map(({ key, label }) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          {!enquiry?.form && (
            <p className="crm-sub">
              Save a draft to open and fill answers for a selected form.
            </p>
          )}
        </section>
        <section className="crm-panel crm-stack">
          <h2>Attribution</h2>
          <div className="crm-form-grid">
            <label>
              Source
              <select
                value={source}
                disabled={!!enquiry?.form}
                onChange={(event) => setSource(event.target.value)}
              >
                {Object.entries({
                  EMPLOYEE: "Employee-assisted",
                  WEBSITE: "Website",
                  POSP: "POSP",
                  REFERRAL: "Referral",
                  OFFLINE: "Offline",
                }).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Channel
              <select
                name="channel"
                disabled={!!enquiry?.form}
                defaultValue={enquiry?.channel ?? "IN_PERSON"}
              >
                {Object.entries({
                  IN_PERSON: "In person",
                  WEB: "Web",
                  PHONE: "Phone",
                  PARTNER: "Partner",
                  REFERRAL: "Referral",
                }).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Campaign reference
              <input
                name="campaign"
                placeholder="SYNTHETIC-101"
                defaultValue={enquiry?.campaignRef ?? ""}
              />
            </label>
            <label>
              Referral reference
              <input
                name="referral"
                placeholder="SYNTHETIC-201"
                defaultValue={enquiry?.referralRef ?? ""}
              />
            </label>
          </div>
        </section>
        {enquiry?.form && (
          <Answers
            key={enquiry.revision}
            form={enquiry.form}
            onChange={setResponses}
          />
        )}
        <ErrorMessage message={error} />
        <div className="crm-inline">
          <ActionButton value="DRAFT" disabled={busy}>
            Save draft
          </ActionButton>
          <button
            type="submit"
            value="OPEN"
            className="crm-secondary"
            disabled={busy}
          >
            Save as open
          </button>
          {enquiry && (
            <button
              type="submit"
              value="CLOSED"
              className="crm-secondary"
              disabled={busy}
            >
              Close enquiry
            </button>
          )}
        </div>
      </form>
    </>
  );
}
