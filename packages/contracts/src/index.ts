export * from "./privacy";
export * from "./marketplace";

export const providerEnvironments = ["MOCK", "SANDBOX", "LIVE"] as const;
export type ProviderEnvironment = (typeof providerEnvironments)[number];

export type Health = { status: "ok" | "ready" | "unavailable" };
export type SessionIdentity = { userId: string };
export type SessionCredentials = { accessToken: string; expiresAt: string };
export const organizationReadPermission = "organization.read";
export const organizationPermissions = {
  profileRead: "organization.profile.read",
  profileWrite: "organization.profile.write",
  unitsRead: "organization.units.read",
  unitsWrite: "organization.units.write",
  assignmentsWrite: "organization.assignments.write",
} as const;
export const employeePermissions = {
  read: "organization.employees.read",
  write: "organization.employees.write",
  accounts: "organization.employees.accounts",
} as const;
export const rolePermissions = {
  read: "organization.roles.read",
  write: "organization.roles.write",
  grants: "organization.roles.grants",
  inspect: "organization.roles.inspect",
} as const;

export const insurerPermissions = {
  read: "insurance.companies.read",
  masterWrite: "insurance.companies.write",
  partnershipWrite: "insurance.partnerships.write",
} as const;
export const platformMasterWrite = "platform.insurance.master.write";
export const configurationPermissions = {
  read: "configuration.read",
  draft: "configuration.draft",
  govern: "configuration.govern",
} as const;
export const configurationDecisionReasons = {
  POLICY_REVIEW: "Policy review",
  CORRECTION_REQUIRED: "Correction required",
  SCHEDULE_CHANGE: "Schedule change",
  RISK_CONTROL: "Risk control",
  SYNTHETIC_VERIFICATION: "Synthetic verification",
} as const;

export const presentationFamily = "organization-presentation";
export const presentationSubject = "workspace";
export const presentationAccents = ["slate", "indigo", "teal"] as const;
export type PresentationSettings = {
  displayLabel: string | null;
  accent: (typeof presentationAccents)[number];
  showOrganizationCode: boolean;
};
export const defaultPresentation: PresentationSettings = {
  displayLabel: null,
  accent: "slate",
  showOrganizationCode: false,
};

export const insurerClassifications = {
  GENERAL: "General insurance",
  LIFE: "Life insurance",
  STANDALONE_HEALTH: "Standalone health",
  REINSURANCE: "Reinsurance",
  OTHER: "Other",
} as const;

export const insuranceModes = {
  quotation: ["API", "RATE_SHEET", "ASSISTED", "UNAVAILABLE"],
  proposal: ["API", "ASSISTED", "UNAVAILABLE"],
  payment: [
    "INSURER_PAYMENT",
    "AUTHORIZED_PROVIDER",
    "ASSISTED",
    "UNAVAILABLE",
  ],
  issuance: ["API", "VERIFIED_MANUAL", "UNAVAILABLE"],
  servicing: ["API", "ASSISTED", "UNAVAILABLE"],
} as const;

export type InsuranceAction = keyof typeof insuranceModes;
export type CapabilityModes = {
  [Action in InsuranceAction]: {
    primary: (typeof insuranceModes)[Action][number];
    alternatives: (typeof insuranceModes)[Action][number][];
  };
};
export const insurerContactTypes = [
  "business",
  "technical",
  "claims",
  "support",
] as const;
export const insurerChannels = ["b2c", "posp", "employeeAssisted"] as const;
export * from "./dynamic-forms";
export * from "./master-configuration";
export * from "./product-requirements";
export * from "./crm";
export * from "./crm-operations";
export * from "./crm-automation";
export * from "./customer";
export * from "./motor";
export * from "./health";
export * from "./quotation";
export * from "./simulator-quotation";
