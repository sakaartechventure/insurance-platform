import { z } from "zod";
import { formKey } from "./dynamic-forms";
import type { MotorQuotationRequest } from "./motor";
import type { HealthQuotationRequest } from "./health";

export type QuotationRequest =
  | { product: "motor"; request: MotorQuotationRequest }
  | { product: "health"; request: HealthQuotationRequest };

const id = z.uuid();
export const quotationConfiguration = z.strictObject({
  categoryId: id,
  productId: id,
  productVersion: z.number().int().positive(),
  planId: id,
  formKey,
  formVersion: id,
  requirements: z.array(id).min(1),
  masterVersions: z.array(id).min(1),
  noticeVersion: id,
  pinnedAt: z.iso.datetime(),
});
