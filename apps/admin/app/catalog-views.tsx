"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  insurerChannels,
  insurerPermissions,
  platformMasterWrite,
} from "@insurance/contracts";
import { ScrollTable, formatAdminDate } from "./admin-presentation";
import type { Api, Capability, Page } from "./workspace-api";

const products = "/insurance-products";
const categories = "/insurance-categories";
const statuses = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  INACTIVE: "Inactive",
  DISCONTINUED: "Discontinued",
};
const channels = {
  b2c: "B2C",
  posp: "POSP",
  employeeAssisted: "Employee-assisted",
};
type Channel = keyof typeof channels;
type Item = { id: string; code: string; name: string };
type Category = Item & {
  revision: number;
  description: string | null;
  parentId: string | null;
  parent: Item | null;
};
type Plan = Item & {
  description: string | null;
  parentId: string | null;
  active: boolean;
};
type Product = Item & {
  insurerId: string;
  insurer: { name: string };
  categoryId: string;
  category: Category;
  externalCode: string | null;
  description: string | null;
  classification: string | null;
  status: keyof typeof statuses;
  effectiveDate: string;
  expiryDate: string | null;
  version: number;
  plans: Plan[];
};
type Availability = {
  revision: number;
  channels: Record<Channel, boolean>;
  newSalesEnabled: boolean;
};
type Detail = {
  product: Product;
  configuration: Availability | null;
  partnershipStatus: string | null;
  sales: {
    available: boolean;
    blockers: string[];
    configuredChannels: Channel[];
  };
};
type Version = { version: number; createdAt: string; snapshot: Product };
type Event = {
  id: string;
  action: string;
  createdAt: string;
  actor: { email: string } | null;
  details: unknown;
};
const eventNames: Record<string, string> = {
  "catalog.product.created": "Product added",
  "catalog.product.updated": "Product updated",
  "catalog.plan.created": "Plan or variant added",
  "catalog.plan.updated": "Plan or variant updated",
  "catalog.availability.saved": "Organization availability saved",
};

function useData<T>(api: Api, url: string, revision = 0, all = false) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (!all) {
          const data = await api<T>(url, { signal: controller.signal });
          if (!controller.signal.aborted) setState({ data });
          return;
        }
        const items: unknown[] = [];
        let page = 1;
        for (;;) {
          const result = await api<Page<unknown>>(
            url + (url.includes("?") ? "&" : "?") + "size=100&page=" + page++,
            { signal: controller.signal },
          );
          items.push(...result.items);
          if (items.length >= result.total || !result.items.length) break;
        }
        if (!controller.signal.aborted) setState({ data: items as T });
      } catch (error) {
        if (!controller.signal.aborted)
          setState({ error: (error as Error).message });
      }
    }
    void load();
    return () => controller.abort();
  }, [api, url, revision, all]);
  return state;
}

function Pending({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="notice error">
      {error}
    </p>
  ) : (
    <p role="status">Loading catalog…</p>
  );
}

function useSave(api: Api, url: string, edit: boolean) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(data: object, done: (result: Item) => void) {
    setError("");
    setBusy(true);
    try {
      done(
        await api<Item>(url, {
          method: edit ? "PATCH" : "POST",
          body: JSON.stringify(data),
        }),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

function SaveButtons({
  busy,
  error,
  label,
  cancel,
}: {
  busy: boolean;
  error: string;
  label: string;
  cancel?: ReactNode;
}) {
  return (
    <>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="insurance-actions">
        <button className="button primary" disabled={busy}>
          {busy ? "Saving…" : label}
        </button>
        {cancel}
      </div>
    </>
  );
}

function value(form: FormData, key: string) {
  return form.get(key)?.toString().trim() || null;
}

function IdentityFields({
  item,
}: {
  item?: Item & { description: string | null };
}) {
  return (
    <>
      <label>
        Name
        <input name="name" required maxLength={160} defaultValue={item?.name} />
      </label>
      <label>
        Internal code
        <input name="code" required maxLength={64} defaultValue={item?.code} />
      </label>
      <label>
        Description
        <textarea
          name="description"
          maxLength={500}
          defaultValue={item?.description ?? ""}
        />
      </label>
    </>
  );
}

function identity(form: FormData) {
  return {
    name: value(form, "name"),
    code: value(form, "code"),
    description: value(form, "description"),
  };
}

function Pager({
  data,
  onPage,
}: {
  data: Page<unknown>;
  onPage: (page: number) => void;
}) {
  const { page, size, total } = data;
  return (
    <div className="insurance-actions">
      <span>
        {total} records · Page {page} of {Math.max(1, Math.ceil(total / size))}
      </span>
      <button
        className="button"
        disabled={page === 1}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      <button
        className="button"
        disabled={page * size >= total}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}

const categoryName = (item: Category) =>
  item.parent ? item.parent.name + " / " + item.name : item.name;

function CategoryForm({
  api,
  url,
  item,
  options,
  onSaved,
  onCancel,
}: {
  api: Api;
  url: string;
  item?: Category;
  options: Category[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const save = useSave(api, url + (item ? "/" + item.id : ""), !!item);
  return (
    <section className="panel stack">
      <h2>{item ? "Edit category" : "Add category"}</h2>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void save.save(
            {
              ...identity(form),
              parentId: value(form, "parentId"),
              expectedRevision: item?.revision,
            },
            onSaved,
          );
        }}
      >
        <div className="insurance-grid">
          <IdentityFields item={item} />
          <label>
            Parent category
            <select name="parentId" defaultValue={item?.parentId ?? ""}>
              <option value="">Top-level category</option>
              {options
                .filter((option) => option.id !== item?.id)
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <SaveButtons
          {...save}
          label="Save category"
          cancel={
            <button type="button" className="button" onClick={onCancel}>
              Cancel
            </button>
          }
        />
      </form>
    </section>
  );
}

function Directory({
  api,
  base,
  insurerUrl,
  category,
  canWrite,
}: {
  api: Api;
  base: string;
  insurerUrl: string;
  category: boolean;
  canWrite: boolean;
}) {
  const url = base + (category ? "/categories" : "/products");
  const [query, setQuery] = useState("page=1");
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Category | "new">();
  const [saved, setSaved] = useState(false);
  const { data, error } = useData<Page<Category | Product>>(
    api,
    url + "?" + query,
    revision,
  );
  const choices = useData<Category[]>(
    api,
    base + "/categories" + (category ? "?level=root" : ""),
    revision,
    true,
  );
  const insurers = useData<Item[]>(api, insurerUrl, 0, true);
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams({ page: "1" });
    for (const [key, val] of new FormData(event.currentTarget))
      if (val) next.set(key, String(val));
    setQuery(next.toString());
  }
  return (
    <>
      <div className="panel-heading catalog-heading">
        <h1>{category ? "Insurance categories" : "Insurance products"}</h1>
        {canWrite &&
          (category ? (
            <button
              className="button primary"
              onClick={() => {
                setEditor("new");
                setSaved(false);
              }}
            >
              Add category
            </button>
          ) : (
            <Link className="button primary" href={products + "/new"}>
              Add product
            </Link>
          ))}
      </div>
      {saved && (
        <p className="notice success" role="status">
          Category saved.
        </p>
      )}
      {editor &&
        (choices.data ? (
          <CategoryForm
            key={editor === "new" ? editor : editor.id}
            api={api}
            url={url}
            item={editor === "new" ? undefined : editor}
            options={choices.data}
            onCancel={() => setEditor(undefined)}
            onSaved={() => {
              setEditor(undefined);
              setSaved(true);
              setRevision(revision + 1);
            }}
          />
        ) : (
          <Pending error={choices.error} />
        ))}
      <section className="panel stack">
        <form className="insurance-grid insurance-filters" onSubmit={filter}>
          <label>
            Search
            <input name="search" maxLength={120} placeholder="Name or code" />
          </label>
          {category ? (
            <label>
              Level
              <select name="level">
                <option value="">All levels</option>
                <option value="root">Top-level</option>
                <option value="child">Subcategory</option>
              </select>
            </label>
          ) : (
            <>
              <label>
                Insurer
                <select name="insurerId">
                  <option value="">All insurers</option>
                  {insurers.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select name="categoryId">
                  <option value="">All categories</option>
                  {choices.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {categoryName(item)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Status
                <select name="status">
                  <option value="">All statuses</option>
                  {Object.entries(statuses).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label>
            Sort by
            <select name="sort">
              <option value="name">Name</option>
              <option value="code">Code</option>
              {!category && (
                <>
                  <option value="status">Status</option>
                  <option value="effectiveDate">Effective date</option>
                </>
              )}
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
        {!category && (insurers.error || choices.error) && (
          <Pending error={insurers.error ?? choices.error} />
        )}
        {!data || error ? (
          <Pending error={error} />
        ) : (
          <>
            {data.items.length ? (
              <ScrollTable
                label={category ? "Category directory" : "Product directory"}
              >
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Code</th>
                      {category ? (
                        <>
                          <th>Parent category</th>
                          {canWrite && <th>Actions</th>}
                        </>
                      ) : (
                        <>
                          <th>Insurer</th>
                          <th>Category</th>
                          <th>Status</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) =>
                      "insurer" in item ? (
                        <tr key={item.id}>
                          <th scope="row">
                            <Link
                              className="insurance-link"
                              href={products + "/" + item.id}
                            >
                              {item.name}
                            </Link>
                          </th>
                          <td>{item.code}</td>
                          <td>{item.insurer.name}</td>
                          <td>{categoryName(item.category)}</td>
                          <td>{statuses[item.status]}</td>
                        </tr>
                      ) : (
                        <tr key={item.id}>
                          <th scope="row">{item.name}</th>
                          <td>{item.code}</td>
                          <td>{item.parent?.name ?? "Top-level"}</td>
                          {canWrite && (
                            <td>
                              <button
                                className="button"
                                aria-label={"Edit " + item.name}
                                onClick={() => {
                                  setEditor(item);
                                  setSaved(false);
                                }}
                              >
                                Edit
                              </button>
                            </td>
                          )}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </ScrollTable>
            ) : (
              <p className="notice">
                No {category ? "categories" : "products"} match your filters.
              </p>
            )}
            <Pager
              data={data}
              onPage={(page) => {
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

function ProductForm({
  api,
  base,
  insurerUrl,
  product,
}: {
  api: Api;
  base: string;
  insurerUrl: string;
  product?: Product;
}) {
  const router = useRouter();
  const options = useData<Category[]>(api, base + "/categories", 0, true);
  const insurers = useData<Item[]>(api, insurerUrl, 0, true);
  const save = useSave(
    api,
    base + "/products" + (product ? "/" + product.id : ""),
    !!product,
  );
  const back = products + (product ? "/" + product.id : "");
  return (
    <>
      <Link className="insurance-link" href={back}>
        {product ? "Back to product" : "Back to products"}
      </Link>
      <h1>{product ? "Edit insurance product" : "Add insurance product"}</h1>
      <section className="panel stack">
        <p className="subtitle">
          Platform stewards manage product identity and publication.
          Distribution is configured on the product detail page.
        </p>
        {!options.data || !insurers.data ? (
          <Pending error={options.error ?? insurers.error} />
        ) : (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void save.save(
                {
                  ...identity(form),
                  expectedRevision: product?.version,
                  insurerId: product?.insurerId ?? value(form, "insurerId"),
                  categoryId: value(form, "categoryId"),
                  externalCode: value(form, "externalCode"),
                  classification: value(form, "classification"),
                  status: value(form, "status"),
                  effectiveDate: value(form, "effectiveDate"),
                  expiryDate: value(form, "expiryDate"),
                },
                (result) => router.push(products + "/" + result.id),
              );
            }}
          >
            <div className="insurance-grid">
              <IdentityFields item={product} />
              <label>
                Insurer
                <select
                  name="insurerId"
                  required
                  disabled={!!product}
                  defaultValue={product?.insurerId ?? ""}
                >
                  <option value="" disabled>
                    Select insurer
                  </option>
                  {insurers.data.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category or subcategory
                <select
                  name="categoryId"
                  required
                  defaultValue={product?.categoryId ?? ""}
                >
                  <option value="" disabled>
                    Select category
                  </option>
                  {options.data.map((item) => (
                    <option key={item.id} value={item.id}>
                      {categoryName(item)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                External insurer code
                <input
                  name="externalCode"
                  maxLength={100}
                  defaultValue={product?.externalCode ?? ""}
                />
              </label>
              <label>
                Classification
                <input
                  name="classification"
                  maxLength={100}
                  defaultValue={product?.classification ?? ""}
                />
              </label>
              <label>
                Lifecycle status
                <select name="status" defaultValue={product?.status ?? "DRAFT"}>
                  {Object.entries(statuses).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Effective date
                <input
                  type="date"
                  name="effectiveDate"
                  required
                  defaultValue={product?.effectiveDate.slice(0, 10)}
                />
              </label>
              <label>
                Expiry date
                <input
                  type="date"
                  name="expiryDate"
                  defaultValue={product?.expiryDate?.slice(0, 10)}
                />
              </label>
            </div>
            <SaveButtons
              {...save}
              label="Save product"
              cancel={
                <Link className="button" href={back}>
                  Cancel
                </Link>
              }
            />
          </form>
        )}
      </section>
    </>
  );
}

function PlanForm({
  api,
  url,
  item,
  plans,
  version,
  onSaved,
  onCancel,
}: {
  api: Api;
  url: string;
  item?: Plan;
  plans: Plan[];
  version: number;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const save = useSave(api, url + (item ? "/" + item.id : ""), !!item);
  const [editRevision] = useState(version);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void save.save(
          {
            ...identity(form),
            expectedRevision: editRevision,
            parentId: value(form, "parentId"),
            active: form.has("active"),
          },
          onSaved,
        );
      }}
    >
      <h3>{item ? "Edit plan or variant" : "Add plan or variant"}</h3>
      <div className="insurance-grid">
        <IdentityFields item={item} />
        <label>
          Base plan
          <select name="parentId" defaultValue={item?.parentId ?? ""}>
            <option value="">Create or keep as base plan</option>
            {plans
              .filter((plan) => !plan.parentId && plan.id !== item?.id)
              .map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
          </select>
        </label>
        <label className="insurance-check">
          <input
            type="checkbox"
            name="active"
            defaultChecked={item?.active ?? true}
          />{" "}
          Active plan
        </label>
      </div>
      <SaveButtons
        {...save}
        label="Save plan"
        cancel={
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        }
      />
    </form>
  );
}

function AvailabilityEditor({
  api,
  url,
  config,
  onSaved,
}: {
  api: Api;
  url: string;
  config: Availability | null;
  onSaved: () => void;
}) {
  const save = useSave(api, url, true);
  const [editRevision, setEditRevision] = useState(config?.revision ?? 0);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void save.save(
          {
            expectedRevision: editRevision,
            newSalesEnabled: form.has("newSalesEnabled"),
            channels: Object.fromEntries(
              insurerChannels.map((channel) => [channel, form.has(channel)]),
            ),
          },
          () => {
            setEditRevision(editRevision + 1);
            onSaved();
          },
        );
      }}
    >
      <fieldset className="insurance-fieldset insurance-options">
        <legend>Requested sales channels</legend>
        {insurerChannels.map((channel) => (
          <label key={channel}>
            <input
              type="checkbox"
              name={channel}
              defaultChecked={config?.channels[channel]}
            />
            {channels[channel]}
          </label>
        ))}
      </fieldset>
      <label className="insurance-check">
        <input
          type="checkbox"
          name="newSalesEnabled"
          defaultChecked={config?.newSalesEnabled}
        />{" "}
        Enable new sales in configuration
      </label>
      <SaveButtons {...save} label="Save availability" />
    </form>
  );
}

function History({
  api,
  url,
  revision,
}: {
  api: Api;
  url: string;
  revision: number;
}) {
  const [versionPage, setVersionPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const versions = useData<Page<Version>>(
    api,
    url + "/versions?size=5&page=" + versionPage,
    revision,
  );
  const audit = useData<Page<Event>>(
    api,
    url + "/audit?size=5&page=" + auditPage,
    revision,
  );
  return (
    <>
      <section className="panel stack">
        <h2>Product version history</h2>
        {!versions.data || versions.error ? (
          <Pending error={versions.error} />
        ) : (
          <>
            <ul className="insurance-audit">
              {versions.data.items.map((item) => (
                <li key={item.version}>
                  <details>
                    <summary>
                      Version {item.version} · {formatAdminDate(item.createdAt)}
                    </summary>
                    <dl className="insurance-grid insurance-facts">
                      <div>
                        <dt>Name</dt>
                        <dd>{item.snapshot.name}</dd>
                      </div>
                      <div>
                        <dt>Code</dt>
                        <dd>{item.snapshot.code}</dd>
                      </div>
                      <div>
                        <dt>Category</dt>
                        <dd>{categoryName(item.snapshot.category)}</dd>
                      </div>
                      <div>
                        <dt>Status</dt>
                        <dd>{statuses[item.snapshot.status]}</dd>
                      </div>
                      <div>
                        <dt>Dates</dt>
                        <dd>
                          {item.snapshot.effectiveDate} to{" "}
                          {item.snapshot.expiryDate ?? "open"}
                        </dd>
                      </div>
                      <div>
                        <dt>Plans and variants</dt>
                        <dd>
                          {item.snapshot.plans
                            .map((plan) => plan.name + " (" + plan.code + ")")
                            .join(", ") || "None"}
                        </dd>
                      </div>
                    </dl>
                    <details>
                      <summary>Complete version record</summary>
                      <pre>{JSON.stringify(item.snapshot, null, 2)}</pre>
                    </details>
                  </details>
                </li>
              ))}
            </ul>
            <Pager data={versions.data} onPage={setVersionPage} />
          </>
        )}
      </section>
      <section className="panel stack">
        <h2>Configuration audit history</h2>
        <p className="subtitle">Events for the selected organization.</p>
        {!audit.data || audit.error ? (
          <Pending error={audit.error} />
        ) : !audit.data.total ? (
          <p>No audit events for this organization.</p>
        ) : (
          <>
            <ul className="insurance-audit">
              {audit.data.items.map((item) => (
                <li key={item.id}>
                  <details>
                    <summary>
                      {eventNames[item.action] ?? item.action}
                      <span>
                        {formatAdminDate(item.createdAt)} ·{" "}
                        {item.actor?.email ?? "System"}
                      </span>
                    </summary>
                    <pre>{JSON.stringify(item.details, null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ul>
            <Pager data={audit.data} onPage={setAuditPage} />
          </>
        )}
      </section>
    </>
  );
}

function ProductDetail({
  api,
  base,
  insurerUrl,
  id,
  edit,
  canWrite,
  canDistribute,
}: {
  api: Api;
  base: string;
  insurerUrl: string;
  id: string;
  edit: boolean;
  canWrite: boolean;
  canDistribute: boolean;
}) {
  const url = base + "/products/" + id;
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Plan | "new">();
  const { data, error } = useData<Detail>(api, url, revision);
  if (!data || error) return <Pending error={error} />;
  const { product, configuration, partnershipStatus, sales } = data;
  if (edit)
    return canWrite ? (
      <ProductForm
        api={api}
        base={base}
        insurerUrl={insurerUrl}
        product={product}
      />
    ) : (
      <p className="notice">Product editing requires platform stewardship.</p>
    );
  function refresh(message: string) {
    setNotice(message);
    setRevision(revision + 1);
  }
  return (
    <>
      <Link className="insurance-link" href={products}>
        Back to products
      </Link>
      <div className="panel-heading catalog-heading">
        <div>
          <h1>{product.name}</h1>
          <p className="subtitle">
            {product.insurer.name} · {product.code} · Version {product.version}
          </p>
        </div>
        {canWrite && (
          <Link className="button" href={products + "/" + id + "/edit"}>
            Edit product
          </Link>
        )}
      </div>
      {notice && (
        <p role="status" className="notice success">
          {notice}
        </p>
      )}
      <section className="panel stack">
        <h2>Product overview</h2>
        {product.description && <p>{product.description}</p>}
        <dl className="insurance-grid insurance-facts">
          <div>
            <dt>Category</dt>
            <dd>{categoryName(product.category)}</dd>
          </div>
          <div>
            <dt>Classification</dt>
            <dd>{product.classification ?? "—"}</dd>
          </div>
          <div>
            <dt>External insurer code</dt>
            <dd>{product.externalCode ?? "—"}</dd>
          </div>
          <div>
            <dt>Lifecycle status</dt>
            <dd>{statuses[product.status]}</dd>
          </div>
          <div>
            <dt>Effective date</dt>
            <dd>{formatAdminDate(product.effectiveDate)}</dd>
          </div>
          <div>
            <dt>Expiry date</dt>
            <dd>
              {product.expiryDate ? formatAdminDate(product.expiryDate) : "—"}
            </dd>
          </div>
        </dl>
      </section>
      <section className="panel stack" id="plans">
        <h2>Plans and variants</h2>
        {canWrite && (
          <button className="button" onClick={() => setEditor("new")}>
            Add plan or variant
          </button>
        )}
        {editor && (
          <PlanForm
            key={editor === "new" ? editor : editor.id}
            api={api}
            url={url + "/plans"}
            item={editor === "new" ? undefined : editor}
            plans={product.plans}
            version={product.version}
            onCancel={() => setEditor(undefined)}
            onSaved={() => {
              setEditor(undefined);
              refresh("Plan saved.");
            }}
          />
        )}
        {product.plans.length ? (
          <ScrollTable label="Product plans">
            <table>
              <thead>
                <tr>
                  <th>Plan or variant</th>
                  <th>Code</th>
                  <th>Base plan</th>
                  <th>Status</th>
                  {canWrite && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {product.plans.map((plan) => (
                  <tr key={plan.id}>
                    <th scope="row">{plan.name}</th>
                    <td>{plan.code}</td>
                    <td>
                      {product.plans.find(
                        (parent) => parent.id === plan.parentId,
                      )?.name ?? "—"}
                    </td>
                    <td>{plan.active ? "Active" : "Inactive"}</td>
                    {canWrite && (
                      <td>
                        <button
                          className="button"
                          aria-label={"Edit " + plan.name}
                          onClick={() => setEditor(plan)}
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        ) : (
          <p>No plans configured.</p>
        )}
      </section>
      <section className="panel stack" id="availability">
        <h2>Organization availability</h2>
        <p>
          Partnership status:{" "}
          {partnershipStatus
            ? partnershipStatus.toLowerCase()
            : "Not configured"}
        </p>
        <strong>New sales blocked</strong>
        <p>
          Channels configured at both levels:{" "}
          {sales.configuredChannels
            .map((channel) => channels[channel])
            .join(", ") || "None"}
        </p>
        <ul className="insurance-reasons">
          {sales.blockers.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        {canDistribute && partnershipStatus ? (
          <AvailabilityEditor
            api={api}
            url={url + "/availability"}
            config={configuration}
            onSaved={() => refresh("Availability saved.")}
          />
        ) : (
          configuration && (
            <p>
              Requested channels:{" "}
              {insurerChannels
                .filter((c) => configuration.channels[c])
                .map((c) => channels[c])
                .join(", ") || "None"}
              . Sales intent:{" "}
              {configuration.newSalesEnabled ? "enabled" : "disabled"}.
            </p>
          )
        )}
      </section>
      <History api={api} url={url} revision={revision} />
    </>
  );
}

export function CatalogWorkspace({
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
  const allowed = (code: string) =>
    capabilities.some(
      (grant) => !grant.unitId && grant.permissionCode === code,
    );
  const root = "/v1/organizations/" + company;
  const base = root + "/insurance-catalog";
  const insurerUrl = root + "/insurance-companies";
  if (!allowed(insurerPermissions.read))
    return (
      <p className="notice">
        The insurance catalog requires company-wide read access.
      </p>
    );
  const canWrite = allowed(platformMasterWrite);
  const id = path.split("/")[2];
  if (path === categories || !id)
    return (
      <Directory
        api={api}
        base={base}
        insurerUrl={insurerUrl}
        category={path === categories}
        canWrite={canWrite}
      />
    );
  if (id === "new")
    return canWrite ? (
      <ProductForm api={api} base={base} insurerUrl={insurerUrl} />
    ) : (
      <p className="notice">Product creation requires platform stewardship.</p>
    );
  return (
    <ProductDetail
      api={api}
      base={base}
      insurerUrl={insurerUrl}
      id={id}
      edit={path.endsWith("/edit")}
      canWrite={canWrite}
      canDistribute={allowed(insurerPermissions.partnershipWrite)}
    />
  );
}
