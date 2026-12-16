"use client";

import { useState } from "react";
import { type MasterDirectory, type MasterItem } from "@insurance/contracts";

type Sample = [string, string, string?];
export const masterSamples: Record<
  string,
  { label: string; values: Sample[] }
> = {
  geography: {
    label: "Geography",
    values: [
      ["region_a", "Sample region A"],
      ["district_a", "Sample district A", "region_a"],
    ],
  },
  vehicles: {
    label: "Vehicle categories, manufacturers, models and variants",
    values: [
      ["sample_car", "Sample car category"],
      ["make_amber", "Amber Motor Works", "sample_car"],
      ["model_a", "Amber A", "make_amber"],
      ["variant_a", "Amber A Touring", "model_a"],
      ["sample_cycle", "Sample two-wheeler category"],
      ["make_cobalt", "Cobalt Cycle Works", "sample_cycle"],
      ["model_b", "Cobalt B", "make_cobalt"],
      ["variant_b", "Cobalt B City", "model_b"],
    ],
  },
  relationships: {
    label: "Relationship types",
    values: [
      ["partner", "Partner"],
      ["child", "Child"],
      ["parent", "Parent"],
    ],
  },
  coverage_preferences: {
    label: "Coverage preferences",
    values: [
      ["fictional_basic", "Sample basic cover"],
      ["fictional_plus", "Sample extended cover"],
    ],
  },
  enquiry_sources: {
    label: "Enquiry sources",
    values: [
      ["synthetic_direct", "Sample direct enquiry"],
      ["synthetic_event", "Sample event"],
    ],
  },
  lead_priorities: {
    label: "Lead priorities",
    values: [
      ["sample_normal", "Sample standard priority"],
      ["sample_urgent", "Sample urgent priority"],
    ],
  },
  document_types: {
    label: "Document types",
    values: [
      ["fixture_identity", "Sample identity evidence"],
      ["fixture_transfer", "Sample transfer statement"],
    ],
  },
};

const emptyItem = (
  id: string,
  label: string,
  order: number,
  parentId: string | null = null,
): MasterItem => ({
  id,
  code: id.toUpperCase(),
  label,
  description: "",
  parentId,
  retired: false,
  effectiveFrom: null,
  expiresAt: null,
  order,
  references: [],
});
const localTime = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return new Date(+date - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
};
const instant = (value: string) =>
  value ? new Date(value).toISOString() : null;
export { localTime, instant };

export function MasterDataEditor({
  subject,
  directory,
  published,
  update,
}: {
  subject: string;
  directory: MasterDirectory;
  published: ReadonlySet<string>;
  update: (directory: MasterDirectory) => void;
}) {
  const [selected, setSelected] = useState("");
  const sample = masterSamples[subject];
  const item = directory.items.find(({ id }) => id === selected);
  function change(patch: Partial<MasterItem>) {
    if (!item) return;
    if (patch.id !== undefined) setSelected(patch.id);
    update({
      ...directory,
      items: directory.items.map((entry) =>
        entry === item
          ? { ...entry, ...patch }
          : patch.id !== undefined && entry.parentId === item.id
            ? { ...entry, parentId: patch.id }
            : entry,
      ),
    });
  }
  return (
    <section className="panel stack" aria-label="Master directory editor">
      <h2>Master directory editor</h2>
      <label>
        Directory label
        <input
          maxLength={100}
          value={directory.label}
          onChange={(event) =>
            update({ ...directory, label: event.target.value })
          }
        />
      </label>
      <label>
        Directory description
        <textarea
          maxLength={300}
          value={directory.description}
          onChange={(event) =>
            update({ ...directory, description: event.target.value })
          }
        />
      </label>
      <div className="actions">
        <button
          type="button"
          className="button"
          disabled={directory.items.length >= 150}
          onClick={() => {
            const id = "item_" + crypto.randomUUID().slice(0, 8);
            update({
              ...directory,
              items: [
                ...directory.items,
                emptyItem(id, "New item", directory.items.length + 1),
              ],
            });
            setSelected(id);
          }}
        >
          Add master item
        </button>
        {sample && !directory.items.length && (
          <button
            type="button"
            className="button"
            onClick={() => {
              update({
                ...directory,
                label: sample.label,
                items: sample.values.map(([id, label, parent], index) =>
                  emptyItem(id, label, index + 1, parent),
                ),
              });
              setSelected(sample.values[0]![0]);
            }}
          >
            Load synthetic master values
          </button>
        )}
      </div>
      {directory.items.length > 0 && (
        <label>
          Draft item
          <select
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">Choose an item</option>
            {directory.items.map(({ id, label, retired }) => (
              <option key={id} value={id}>
                {label} ({id}){retired ? " · retired" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {item && (
        <fieldset className="configuration-fieldset stack">
          <legend>Master item</legend>
          <div className="configuration-compare">
            <label>
              Stable item ID
              <input
                value={item.id}
                readOnly={published.has(item.id)}
                onChange={(event) => change({ id: event.target.value })}
              />
            </label>
            <label>
              Internal code
              <input
                value={item.code}
                readOnly={published.has(item.id)}
                onChange={(event) => change({ code: event.target.value })}
              />
            </label>
          </div>
          <label>
            Display label
            <input
              value={item.label}
              maxLength={100}
              onChange={(event) => change({ label: event.target.value })}
            />
          </label>
          <label>
            Item description
            <textarea
              value={item.description}
              maxLength={300}
              onChange={(event) => change({ description: event.target.value })}
            />
          </label>
          <div className="configuration-compare">
            <label>
              Parent item
              <select
                value={item.parentId ?? ""}
                onChange={(event) =>
                  change({ parentId: event.target.value || null })
                }
              >
                <option value="">Root item</option>
                {directory.items
                  .filter(({ id }) => id !== item.id)
                  .map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Display order
              <input
                type="number"
                min={0}
                max={9999}
                value={item.order}
                onChange={(event) =>
                  change({ order: Number(event.target.value) })
                }
              />
            </label>
          </div>
          <div className="configuration-compare">
            <label>
              Item effective from
              <input
                type="datetime-local"
                step="1"
                value={localTime(item.effectiveFrom)}
                onChange={(event) =>
                  change({ effectiveFrom: instant(event.target.value) })
                }
              />
            </label>
            <label>
              Item expires at
              <input
                type="datetime-local"
                step="1"
                value={localTime(item.expiresAt)}
                onChange={(event) =>
                  change({ expiresAt: instant(event.target.value) })
                }
              />
            </label>
          </div>
          <label className="configuration-checkbox">
            <input
              type="checkbox"
              checked={item.retired}
              onChange={(event) => change({ retired: event.target.checked })}
            />
            Retired
          </label>
          <fieldset className="configuration-fieldset stack">
            <legend>Provider references</legend>
            {item.references.map((ref, index) => (
              <div key={index} className="configuration-compare">
                <label>
                  Provider code
                  <input
                    value={ref.provider}
                    onChange={(event) =>
                      change({
                        references: item.references.map((entry, position) =>
                          position === index
                            ? { ...ref, provider: event.target.value }
                            : entry,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  External reference
                  <input
                    value={ref.reference}
                    onChange={(event) =>
                      change({
                        references: item.references.map((entry, position) =>
                          position === index
                            ? { ...ref, reference: event.target.value }
                            : entry,
                        ),
                      })
                    }
                  />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      change({
                        references: item.references.filter(
                          (_, position) => position !== index,
                        ),
                      })
                    }
                  >
                    Remove reference {index + 1}
                  </button>
                </div>
              </div>
            ))}
            <div className="actions">
              <button
                type="button"
                className="button"
                disabled={item.references.length >= 12}
                onClick={() =>
                  change({
                    references: [
                      ...item.references,
                      { provider: "", reference: "" },
                    ],
                  })
                }
              >
                Add provider reference
              </button>
            </div>
          </fieldset>
          {!published.has(item.id) && (
            <div className="actions">
              <button
                type="button"
                className="button"
                onClick={() => {
                  update({
                    ...directory,
                    items: directory.items.filter((entry) => entry !== item),
                  });
                  setSelected("");
                }}
              >
                Remove unpublished item
              </button>
            </div>
          )}
        </fieldset>
      )}
    </section>
  );
}
