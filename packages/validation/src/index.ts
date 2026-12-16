import { z } from "zod";
export * from "./organization";
export * from "./employee";
export * from "./roles";
export * from "./insurance";

export const loginInput = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(1).max(128),
});
export const resourceId = z.uuid();
export const developmentPassword = z.string().min(16).max(128);
export const passwordConfirmation = z.strictObject({
  password: loginInput.shape.password,
});
export const totpConfirmation = z.strictObject({
  challengeId: resourceId,
  code: z.string().regex(/^\d{6}$/),
});
export const recoveryInput = z.strictObject({
  code: z.string().regex(/^[a-f0-9]{32}$/i),
});
export * from "./catalog";
export * from "./business-configuration";
export * from "./privacy";
export * from "./dynamic-forms";
export * from "./crm";
export * from "./crm-operations";
export * from "./customer";
export * from "./simulator";
