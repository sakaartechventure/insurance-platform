export const privacyFamily = "privacy-policy";
export const privacySubject = "synthetic-foundation";
export const documentUploadLimit = 16 * 1024;

export const foundationPermissions = {
  privacyRead: "privacy.example.read",
  privacyWrite: "privacy.example.write",
  documentRead: "documents.read",
  documentWrite: "documents.write",
  documentDownload: "documents.download",
  documentHold: "documents.hold",
  auditReview: "audit.review",
} as const;

export type DataClassification = "PUBLIC" | "INTERNAL" | "RESTRICTED";
export type DataSensitivity = "STANDARD" | "SENSITIVE";
export type CollectionPurpose = "SERVICE_ADMINISTRATION" | "OPTIONAL_MARKETING";

export type PrivacyNotice = {
  versionId: string;
  digest: string;
  purpose: CollectionPurpose;
  text: string;
};

export type RetentionReference = { policy: string; versionId: string };
export type ConsentEvidence = {
  noticeVersionId: string;
  decision: "GRANTED" | "WITHDRAWN";
  recordedAt: Date;
};

export function allowsCommunication(
  purpose: CollectionPurpose,
  approvedServicePurpose: boolean,
  notice: PrivacyNotice | null,
  evidence: ConsentEvidence | null,
) {
  if (purpose === "SERVICE_ADMINISTRATION") return approvedServicePurpose;
  return (
    notice?.purpose === purpose &&
    evidence?.decision === "GRANTED" &&
    notice.versionId === evidence.noticeVersionId
  );
}

export function eligibleForDeletion(
  retention: RetentionReference | null,
  eligibleFrom: Date | null,
  activeHold: boolean,
  at: Date,
) {
  return !!retention && !!eligibleFrom && eligibleFrom <= at && !activeHold;
}

export type FieldRule = Readonly<{
  classification: DataClassification;
  sensitivity: DataSensitivity;
  purpose: CollectionPurpose;
  read?: string;
  write?: string;
  mask?: string;
  export?: string;
}>;

export function fieldDecision(
  rule: FieldRule | undefined,
  operation: "read" | "write" | "export",
  allowed: ReadonlySet<string>,
): "allow" | "mask" | "deny" {
  const permission = rule?.[operation];
  if (permission && allowed.has(permission)) return "allow";
  return operation === "read" && rule?.mask && allowed.has(rule.mask)
    ? "mask"
    : "deny";
}
