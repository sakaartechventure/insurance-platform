import { z } from "zod";
import { editRevision, insurerPage } from "./insurance";

const label = (max: number) => z.string().trim().min(1).max(max);
const code = label(64)
  .regex(/^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/)
  .toUpperCase();
const description = label(500).nullable().default(null);
const status = z.enum(["DRAFT", "PUBLISHED", "INACTIVE", "DISCONTINUED"]);

export const categoryInput = z.strictObject({
  expectedRevision: editRevision,
  code,
  name: label(160),
  description,
  parentId: z.uuid().nullable(),
});
export const productInput = z
  .strictObject({
    expectedRevision: editRevision,
    insurerId: z.uuid(),
    categoryId: z.uuid(),
    code,
    externalCode: code
      .or(
        label(100)
          .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
          .toUpperCase(),
      )
      .nullable(),
    name: label(160),
    description,
    classification: label(100).nullable(),
    status,
    effectiveDate: z.iso.date(),
    expiryDate: z.iso.date().nullable(),
  })
  .refine(
    ({ effectiveDate, expiryDate }) =>
      !expiryDate || expiryDate >= effectiveDate,
    {
      path: ["expiryDate"],
      message: "Expiry must be on or after the effective date",
    },
  );
export const planInput = z.strictObject({
  expectedRevision: editRevision,
  code,
  name: label(160),
  description,
  parentId: z.uuid().nullable(),
  active: z.boolean(),
});
export const productAvailabilityInput = z.strictObject({
  expectedRevision: editRevision,
  newSalesEnabled: z.boolean(),
  channels: z.strictObject({
    b2c: z.boolean(),
    posp: z.boolean(),
    employeeAssisted: z.boolean(),
  }),
});
export const categoryList = insurerPage.extend({
  search: z.string().trim().max(120).default(""),
  parentId: z.uuid().optional(),
  level: z.enum(["root", "child"]).optional(),
  sort: z.enum(["name", "code"]).default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});
export const productList = insurerPage.extend({
  search: z.string().trim().max(120).default(""),
  insurerId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
  status: status.optional(),
  sort: z.enum(["name", "code", "status", "effectiveDate"]).default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});
