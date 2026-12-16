import { z } from "zod";
import { idSchema, listInput } from "./organization";

const code = z
  .string()
  .trim()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
export const roleInput = z.strictObject({
  code,
  name: z.string().trim().min(1).max(160),
  permissions: z
    .array(z.string().min(1).max(96))
    .max(100)
    .refine(
      (items) => new Set(items).size === items.length,
      "Choose each permission once",
    ),
});
export const roleStatus = z.strictObject({ active: z.boolean() });
export const roleList = listInput.pick({
  page: true,
  size: true,
  search: true,
  status: true,
});
export const grantList = roleList.omit({ status: true }).extend({
  state: z.enum(["active", "history"]).default("active"),
  userId: idSchema.optional(),
});
export const grantInput = z
  .strictObject({
    userId: idSchema,
    roleId: idSchema,
    scope: z.enum(["company", "exact", "descendants"]),
    unitId: idSchema.nullable(),
  })
  .refine(
    (value) => (value.scope === "company") === (value.unitId === null),
    "Choose a unit for unit-level scopes",
  );
export const accessInput = z.strictObject({ unitId: idSchema.optional() });
