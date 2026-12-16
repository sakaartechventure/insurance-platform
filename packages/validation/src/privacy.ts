import { z } from "zod";

const id = z.uuid().transform((value) => value.toLowerCase());
export const syntheticConsent = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("GRANTED"), noticeVersionId: id }),
  z.strictObject({ decision: z.literal("WITHDRAWN") }),
]);
export const syntheticUpload = z.strictObject({
  filename: z
    .string()
    .max(100)
    .regex(/^[a-z0-9][a-z0-9 ._-]*\.txt$/i, "Use a TXT file"),
  mime: z.literal("text/plain"),
  body: z.base64().min(4),
});
export const downloadProof = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export const foundationHold = z.discriminatedUnion("held", [
  z.strictObject({
    held: z.literal(true),
    reason: z.literal("PRESERVATION_REQUEST"),
  }),
  z.strictObject({
    held: z.literal(false),
    reason: z.literal("PRESERVATION_RELEASE"),
  }),
]);
