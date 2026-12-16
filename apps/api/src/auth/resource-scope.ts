export type ResourceScope =
  | { kind: "tenant"; tenantId: string }
  | { kind: "organization"; organizationId: string }
  | { kind: "unit"; organizationId: string; unitId: string }
  | {
      kind: "assignment" | "customer" | "representative";
      tenantId: string;
      resourceId: string;
    };

export type FieldAccess = "read" | "write" | "mask" | "export";
export type FieldPolicy<Field extends string> = Readonly<
  Partial<Record<Field, Readonly<Partial<Record<FieldAccess, string>>>>>
>;
