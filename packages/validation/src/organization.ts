import { z } from "zod";

export const idSchema = z.uuid();
const code = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
  .transform((value) => value.toUpperCase());
const contact = {
  email: z.email().max(254).nullable().optional(),
  phone: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[+0-9 ()-]+$/)
    .nullable()
    .optional(),
  address: z.string().trim().min(1).max(500).nullable().optional(),
};

export const profileInput = z.strictObject({
  name: z.string().trim().min(1).max(160),
  active: z.boolean().optional(),
  ...contact,
});
export const unitInput = profileInput.extend({
  code,
  kind: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/)
    .transform((value) => value.toLowerCase()),
  parentId: idSchema.nullable().optional(),
});
export const assignmentInput = z.strictObject({
  userId: idSchema,
  unitId: idSchema.nullable(),
  managerId: idSchema.nullable(),
  previousId: idSchema.optional(),
});
export const listInput = z.strictObject({
  search: z.string().trim().max(160).optional(),
  kind: z.string().trim().min(1).max(64).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  sort: z.enum(["code", "name", "kind"]).default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

export const assignmentListInput = listInput
  .pick({ search: true, page: true, size: true })
  .extend({
    state: z.enum(["current", "history"]).default("current"),
  });
