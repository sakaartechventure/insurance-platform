import type {
  crmPipeline,
  CustomField,
  FormValue,
  GroupValues,
  DynamicForm,
  Placement,
} from "@insurance/contracts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "X-CRM-Browser": "1",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    if (response.status === 401 && path.startsWith("/crm/"))
      window.dispatchEvent(new Event("crm-session-expired"));
    const result = await response.json().catch(() => null);
    throw new ApiError(
      response.status,
      result?.message ?? "The request could not be completed",
      result?.code,
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export type Page<T> = { items: T[]; total: number; page: number; size: number };
export type Item = { id: string; name: string };
export type Pipeline = ReturnType<typeof crmPipeline.parse> & { id: string };
export type Options = {
  units: Item[];
  categories: Item[];
  creationUnits: (string | null)[];
  assignmentUnits: (string | null)[];
  forms: { key: string; label: string; versionId: string; channel?: string }[];
  notice: { versionId: string; text: string } | null;
  pipeline: Pipeline | null;
};
export const operationSections = [
  "my-tasks",
  "team-queues",
  "approvals",
  "exceptions",
] as const;
export type OperationSection = (typeof operationSections)[number];
export const isOperation = (value: string): value is OperationSection =>
  (operationSections as readonly string[]).includes(value);
export type Section =
  | OperationSection
  | "customers"
  | "enquiries"
  | "leads"
  | "pipeline"
  | "followups"
  | "notifications"
  | "assignments";
const sections: Section[] = [
  "customers",
  "enquiries",
  "leads",
  "pipeline",
  "followups",
  "notifications",
  "assignments",
  ...operationSections,
];
export function parseCrmRoute(parts: string[]) {
  const [section = "customers", id, mode, ...rest] = parts;
  if (
    !sections.includes(section as Section) ||
    rest.length ||
    (id &&
      !isOperation(section) &&
      !["customers", "enquiries", "leads"].includes(section)) ||
    (id === "new" && (mode || section === "leads" || isOperation(section))) ||
    (mode && (mode !== "edit" || section === "leads" || isOperation(section)))
  )
    return null;
  return { section: section as Section, id, editing: mode === "edit" };
}
export type Collection = "customers" | "enquiries" | "leads";
export type Base = {
  id: string;
  unitId: string | null;
  ownerId: string;
  revision: number;
  updatedAt: string;
};
export type CustomerRow = Base & { name: string; type: string; status: string };
export type WorkRow = Base & {
  kind: "LEAD" | "ENQUIRY";
  categoryId: string | null;
  requirement: string | null;
  enquiryState?: string;
  stage?: string;
  stageLabel?: string;
  stageVersionId?: string;
  source: string;
  priority: string;
  customer?: string;
  nextAction?: string | null;
  canAssign?: boolean;
};
export type Timeline = {
  id: string;
  action: string;
  actorId: string;
  createdAt: string;
  content?: string;
  metadata?: Record<string, string | null>;
};
export type ConsentEvidence = {
  id?: string;
  decision: string;
  noticeVersionId: string | null;
  recordedAt: string;
  channel: string;
};
export type Consent = {
  notice: Options["notice"];
  evidence: ConsentEvidence | null;
  outreachSuppressed: boolean;
};
export type Contact = {
  id?: string;
  kind: string;
  value: string;
  verified: boolean | null;
};
export type Task = {
  id: string;
  label: string;
  dueAt: string;
  completedAt?: string;
};
export type Form = {
  versionId: string;
  label: string;
  fields: CustomField[];
  steps: Placement[];
  repeating: NonNullable<DynamicForm["repeating"]>;
  writable: string[];
  values: Record<string, FormValue>;
  groups: GroupValues;
  complete: boolean;
  documents: { id?: string; label: string; status: string }[];
};
type Detail = {
  form: Form | null;
  timeline: Timeline[];
  consent: Consent | null;
  consentHistory: ConsentEvidence[];
  canWrite: boolean;
  canAssign: boolean;
  canConsent: boolean;
  canNote: boolean;
};
export type Work = Omit<WorkRow, "customer"> &
  Detail & {
    customer: Item | null;
    channel: string;
    campaignRef: string | null;
    referralRef: string | null;
    enquiryId?: string;
    leadId?: string;
    lostReason?: string;
    missingFields: string[];
    pipeline: Pipeline | null;
    tasks: Task[];
    automation?: {
      sla: {
        id: string;
        kind: string;
        dueAt: string;
        originalDueAt: string;
        breachAt: string | null;
        pausedAt: string | null;
        completedAt: string | null;
        pauseReasons: string[];
      }[];
      routing: {
        eventId: string;
        ruleKey: string;
        assigneeId: string | null;
        queueKey: string | null;
        createdAt: string;
      }[];
    };
  };
export type Customer = CustomerRow &
  Detail & {
    representativeView?: boolean;
    contacts: Contact[];
    addresses: string[];
    work: WorkRow[];
    canReview: boolean;
    canWriteContact: boolean;
    relationships: {
      id: string;
      peer: string;
      name: string;
      kind: string;
      scope?: string;
      direction: string;
      validFrom: string;
      validUntil?: string;
      revokedAt?: string;
    }[];
    duplicateReviews: {
      id: string;
      peer: string;
      name: string;
      decision: string;
      reason: string;
      decidedAt: string;
      correctedAt?: string;
      correctionReason?: string;
      canCorrect: boolean;
    }[];
  };
