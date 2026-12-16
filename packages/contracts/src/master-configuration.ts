import { z } from "zod";
import { formKey } from "./dynamic-forms";

export const masterFamily = "master-data";
export const productRulesFamily = "product-requirements";

const label = z.string().trim().min(1).max(100);
const description = z.string().trim().max(300);
const instant = z.iso.datetime({ precision: 3 });

export const masterDirectory = z
  .strictObject({
    label,
    description,
    items: z
      .array(
        z.strictObject({
          id: formKey,
          code: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[A-Z][A-Z0-9_-]{0,39}$/),
          label,
          description,
          parentId: formKey.nullable(),
          retired: z.boolean(),
          effectiveFrom: instant.nullable(),
          expiresAt: instant.nullable(),
          order: z.number().int().min(0).max(9999),
          references: z
            .array(
              z.strictObject({
                provider: formKey,
                reference: z.string().trim().min(1).max(100),
              }),
            )
            .max(12),
        }),
      )
      .max(150),
  })
  .superRefine(({ items }, ctx) => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const codes = new Set<string>();
    const references = new Set<string>();
    const issue = (index: number, field: string, message: string) =>
      ctx.addIssue({ code: "custom", path: ["items", index, field], message });
    for (const [index, item] of items.entries()) {
      if (byId.get(item.id) !== item) issue(index, "id", "Duplicate item ID");
      if (codes.has(item.code)) issue(index, "code", "Duplicate master code");
      codes.add(item.code);
      if (
        item.effectiveFrom &&
        item.expiresAt &&
        item.effectiveFrom >= item.expiresAt
      )
        issue(index, "expiresAt", "Expiry must follow the effective time");
      for (const { provider, reference } of item.references) {
        const key = JSON.stringify([provider, reference]);
        if (references.has(key))
          issue(index, "references", "Duplicate provider mapping");
        references.add(key);
      }
      const visited = new Set([item.id]);
      let parent = item.parentId;
      while (parent !== null) {
        if (visited.has(parent)) {
          issue(index, "parentId", "Circular master relationship");
          break;
        }
        const match = byId.get(parent);
        if (!match) {
          issue(index, "parentId", "Unknown parent item");
          break;
        }
        visited.add(parent);
        parent = match.parentId;
      }
    }
  });

export type MasterDirectory = z.infer<typeof masterDirectory>;
export type MasterItem = MasterDirectory["items"][number];
export type MasterOption = {
  key: string;
  label: string;
  parentId?: string | null;
  available?: boolean;
};

export function effectiveMasterItems(items: MasterItem[], at: Date) {
  const instant = at.toISOString();
  const active = new Map(
    items
      .filter(
        (item) =>
          !item.retired &&
          (!item.effectiveFrom || item.effectiveFrom <= instant) &&
          (!item.expiresAt || instant < item.expiresAt),
      )
      .map((item) => [item.id, item]),
  );
  return items.filter((item) => {
    let current = active.get(item.id);
    while (current?.parentId) current = active.get(current.parentId);
    return current !== undefined;
  });
}
