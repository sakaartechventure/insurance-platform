import { z } from "zod";
import { insuranceModes, insurerClassifications } from "@insurance/contracts";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => text(max).nullable().default(null);
const code = (max: number) =>
  text(max)
    .regex(/^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/)
    .toUpperCase();

const classification = z.enum(
  Object.keys(insurerClassifications) as [
    keyof typeof insurerClassifications,
    ...(keyof typeof insurerClassifications)[],
  ],
);
const insurerStatus = z.enum(["ACTIVE", "INACTIVE"]);
export const editRevision = z.number().int().min(0).max(2147483647).optional();
export const insurerInput = z.strictObject({
  expectedRevision: editRevision,
  identifier: code(64),
  shortCode: code(24),
  name: text(160),
  legalName: text(200),
  classification,
  registrationReference: optionalText(100),
  website: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .nullable()
    .default(null),
  logoReference: optionalText(500),
  status: insurerStatus,
});

const mode = <const T extends readonly string[]>(values: T) =>
  z
    .strictObject({
      primary: z.enum(values),
      alternatives: z.array(z.enum(values)).max(values.length - 1),
    })
    .refine(
      ({ primary, alternatives }) =>
        new Set(alternatives).size === alternatives.length &&
        !alternatives.includes(primary) &&
        !alternatives.includes("UNAVAILABLE") &&
        (primary !== "UNAVAILABLE" || !alternatives.length),
      "Choose distinct available alternatives alongside an available primary mode",
    );

const contact = z.strictObject({
  name: optionalText(120),
  email: z.email().max(254).nullable().default(null),
  phone: optionalText(40),
});

export const insurerPartnershipInput = z
  .strictObject({
    expectedRevision: editRevision,
    status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]),
    effectiveDate: z.iso.date(),
    expiryDate: z.iso.date().nullable(),
    internalReference: optionalText(100),
    agreementReference: optionalText(100),
    contacts: z.strictObject({
      business: contact,
      technical: contact,
      claims: contact,
      support: contact,
    }),
    channels: z.strictObject({
      b2c: z.boolean(),
      posp: z.boolean(),
      employeeAssisted: z.boolean(),
    }),
    capabilities: z.strictObject({
      quotation: mode(insuranceModes.quotation),
      proposal: mode(insuranceModes.proposal),
      payment: mode(insuranceModes.payment),
      issuance: mode(insuranceModes.issuance),
      servicing: mode(insuranceModes.servicing),
    }),
    newSalesEnabled: z.boolean(),
  })
  .refine(
    ({ expiryDate, effectiveDate }) =>
      !expiryDate || expiryDate >= effectiveDate,
    {
      path: ["expiryDate"],
      message: "Expiry must be on or after the effective date",
    },
  );

export const insurerPage = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

export const insurerList = insurerPage.extend({
  search: z.string().trim().max(120).default(""),
  status: insurerStatus.optional(),
  classification: classification.optional(),
  sort: z
    .enum(["name", "identifier", "classification", "status"])
    .default("name"),
  direction: z.enum(["asc", "desc"]).default("asc"),
});
