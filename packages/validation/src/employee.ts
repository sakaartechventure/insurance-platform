import { z } from "zod";
import { idSchema, listInput } from "./organization";

const name = z.string().trim().min(1).max(80);
export const employeeProfile = z.strictObject({
  code: z
    .string()
    .trim()
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i)
    .transform((value) => value.toUpperCase()),
  firstName: name,
  lastName: name,
  email: z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase()),
  phone: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[+0-9 ()-]+$/)
    .nullable(),
  designation: z.string().trim().min(1).max(100),
  joinedOn: z.iso.date(),
  status: z.enum(["ACTIVE", "ON_LEAVE", "LEFT"]),
});
export const employeeAssignment = z.strictObject({
  unitId: idSchema.nullable(),
  managerId: idSchema.nullable(),
  previousId: idSchema.optional(),
});
export const employeeCreate = employeeProfile.extend({
  assignment: employeeAssignment.omit({ previousId: true }),
});
export const employeeList = listInput
  .pick({ search: true, page: true, size: true, direction: true })
  .extend({
    status: employeeProfile.shape.status.optional(),
    unit: z.union([idSchema, z.literal("company")]).optional(),
    sort: z
      .enum(["lastName", "code", "designation", "joinedOn"])
      .default("lastName"),
  });
export const employeeAccount = z.strictObject({
  action: z.enum(["invite", "suspend", "reactivate"]),
});
export const activateEmployee = z.strictObject({
  token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  password: z.string().min(16).max(128),
});
