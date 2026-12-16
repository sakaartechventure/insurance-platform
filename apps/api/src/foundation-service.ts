import { createHash, randomBytes } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import {
  allowsCommunication,
  documentUploadLimit,
  eligibleForDeletion,
  fieldDecision,
  foundationPermissions as permissions,
  type FieldRule,
  type PrivacyNotice,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type {
  foundationHold,
  syntheticConsent,
  syntheticUpload,
} from "@insurance/validation";
import { AuthorizationService } from "./auth/authorization";
import type { Principal } from "./auth/auth.service";
import { ConfigurationService } from "./configuration-service";
import {
  DocumentStorage,
  localFoundation,
  syntheticFoundationOrganization,
} from "./document-storage";
import { Database, ENVIRONMENT } from "./infrastructure";

type Tx = Prisma.TransactionClient;
type Input<T> = T extends { _output: infer R } ? R : never;
export type FoundationRequest = {
  principal: Principal;
  organizationId: string;
  correlationId: string;
};
type FoundationAction =
  | "privacy.consent.granted"
  | "privacy.consent.withdrawn"
  | "documents.upload.started"
  | "documents.upload.quarantined"
  | "documents.upload.recovered"
  | "documents.upload.missing"
  | "documents.upload.integrity-rejected"
  | "documents.hold.placed"
  | "documents.hold.released"
  | "documents.download.authorized"
  | "documents.download.delivered"
  | "documents.download.integrity-rejected"
  | "audit.reviewed";

const checksum = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const key = ({ organizationId, id }: { organizationId: string; id: string }) =>
  `foundation/${organizationId}/${id}`;

const syntheticContact: FieldRule = {
  classification: "RESTRICTED",
  sensitivity: "SENSITIVE",
  purpose: "OPTIONAL_MARKETING",
  mask: permissions.privacyRead,
};
const preference: FieldRule = {
  classification: "INTERNAL",
  sensitivity: "STANDARD",
  purpose: "OPTIONAL_MARKETING",
  write: permissions.privacyWrite,
};
const versionSelect = {
  id: true,
  number: true,
  size: true,
  status: true,
  createdAt: true,
  scannedAt: true,
} as const;

@Injectable()
export class FoundationService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENVIRONMENT) private readonly env: Environment,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
    @Inject(ConfigurationService)
    private readonly configuration: ConfigurationService,
    @Inject(DocumentStorage) private readonly storage: DocumentStorage,
  ) {}

  private async authorize(ctx: FoundationRequest, permission: string, tx: Tx) {
    await this.auth.requirePermission(ctx.principal, permission, ctx, tx);
    if (permission !== permissions.auditReview) {
      const organization =
        localFoundation(this.env) &&
        (await tx.organization.findUnique({
          where: { id: ctx.organizationId, active: true },
          select: { code: true },
        }));
      if (!organization || !syntheticFoundationOrganization(organization.code))
        throw new ForbiddenException(
          "A dedicated synthetic organization is required",
        );
    }
  }

  private write<T>(
    ctx: FoundationRequest,
    permission: string,
    work: (tx: Tx) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${ctx.organizationId}::uuid FOR UPDATE`;
        await this.authorize(ctx, permission, tx);
        return work(tx);
      },
      { timeout: 15_000 },
    );
  }

  private audit(
    tx: Tx,
    ctx: FoundationRequest,
    action: FoundationAction,
    targetId: string | null,
    reasonCode: string,
  ) {
    return tx.auditEvent.create({
      data: {
        organizationId: ctx.organizationId,
        actorId: ctx.principal.userId,
        action,
        targetId,
        reasonCode,
        correlationId: ctx.correlationId,
      },
    });
  }

  private latestConsent(tx: Tx, organizationId: string) {
    return tx.foundationConsent.findFirst({
      where: { organizationId },
      orderBy: { sequence: "desc" },
    });
  }

  private async activePrivacy(tx: Tx, organizationId: string) {
    const policy = await this.configuration.resolvePrivacy(
      tx,
      organizationId,
      new Date(),
    );
    const notice: PrivacyNotice | null = policy && {
      versionId: policy.id,
      digest: policy.digest,
      text: policy.notice,
      purpose: "OPTIONAL_MARKETING",
    };
    return { policy, notice };
  }

  async privacy(ctx: FoundationRequest) {
    await this.authorize(ctx, permissions.privacyRead, this.db);
    const { notice } = await this.activePrivacy(this.db, ctx.organizationId);
    const evidence = await this.latestConsent(this.db, ctx.organizationId);
    const decision = fieldDecision(
      syntheticContact,
      "read",
      new Set([permissions.privacyRead]),
    );
    return {
      contact: decision === "mask" ? "••••@example.invalid" : null,
      notice,
      evidence: evidence && {
        decision: evidence.decision,
        recordedAt: evidence.recordedAt,
        noticeVersionId: evidence.noticeVersionId,
      },
      marketingAllowed: allowsCommunication(
        "OPTIONAL_MARKETING",
        false,
        notice,
        evidence?.noticeVersionId
          ? { ...evidence, noticeVersionId: evidence.noticeVersionId }
          : null,
      ),
    };
  }

  async privacyExport(ctx: FoundationRequest) {
    await this.authorize(ctx, permissions.privacyRead, this.db);
    if (
      fieldDecision(
        syntheticContact,
        "export",
        new Set([permissions.privacyRead]),
      ) === "deny"
    )
      throw new ForbiddenException("The contact field cannot be exported");
  }

  consent(ctx: FoundationRequest, input: Input<typeof syntheticConsent>) {
    return this.write(ctx, permissions.privacyWrite, async (tx) => {
      if (
        fieldDecision(
          preference,
          "write",
          new Set([permissions.privacyWrite]),
        ) !== "allow"
      )
        throw new ForbiddenException();
      const { organizationId, principal } = ctx;
      const { notice } = await this.activePrivacy(tx, organizationId);
      if (
        input.decision === "GRANTED" &&
        notice?.versionId !== input.noticeVersionId
      )
        throw new ConflictException(
          "The approved notice has changed or is unavailable",
        );
      const previous = await this.latestConsent(tx, organizationId);
      const noticeVersionId =
        input.decision === "GRANTED"
          ? input.noticeVersionId
          : (previous?.noticeVersionId ?? notice?.versionId ?? null);
      if (
        previous?.decision === input.decision &&
        previous.noticeVersionId === noticeVersionId
      )
        return { decision: previous.decision, recordedAt: previous.recordedAt };
      const evidence = await tx.foundationConsent.create({
        data: {
          organizationId,
          noticeVersionId,
          decision: input.decision,
          actorId: principal.userId,
          sequence: (previous?.sequence ?? 0) + 1,
          channel: "ADMIN_SYNTHETIC",
        },
      });
      await this.audit(
        tx,
        ctx,
        input.decision === "GRANTED"
          ? "privacy.consent.granted"
          : "privacy.consent.withdrawn",
        evidence.id,
        "SYNTHETIC_PREFERENCE",
      );
      return { decision: evidence.decision, recordedAt: evidence.recordedAt };
    });
  }

  private async document(tx: Tx, organizationId: string, id: string) {
    const document = await tx.foundationDocument.findUnique({
      where: { organizationId_id: { organizationId, id } },
    });
    if (!document) throw new NotFoundException("Document not found");
    return document;
  }

  private async version(
    tx: Tx,
    organizationId: string,
    documentId: string,
    id: string,
  ) {
    const version = await tx.foundationDocumentVersion.findFirst({
      where: { organizationId, documentId, id },
    });
    if (!version) throw new NotFoundException("Document version not found");
    return version;
  }

  async documents(ctx: FoundationRequest, before?: string) {
    await this.authorize(ctx, permissions.documentRead, this.db);
    const { organizationId } = ctx;
    const anchor =
      before && (await this.document(this.db, organizationId, before));
    const documents = await this.db.foundationDocument.findMany({
      where: {
        organizationId,
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 26,
      include: {
        versions: {
          orderBy: { number: "desc" },
          take: 1,
          select: versionSelect,
        },
      },
    });
    const items = documents
      .slice(0, 25)
      .map(({ id, held, versions, createdAt }) => ({
        id,
        held,
        createdAt,
        latest: versions[0] ?? null,
      }));
    return { items, next: documents.length > 25 ? items.at(-1)?.id : null };
  }

  async documentHistory(ctx: FoundationRequest, id: string, before?: number) {
    await this.authorize(ctx, permissions.documentRead, this.db);
    const document = await this.document(this.db, ctx.organizationId, id);
    const versions = await this.db.foundationDocumentVersion.findMany({
      where: {
        organizationId: ctx.organizationId,
        documentId: id,
        number: before ? { lt: before } : undefined,
      },
      orderBy: { number: "desc" },
      take: 26,
      select: versionSelect,
    });
    const items = versions.slice(0, 25);
    const retention = await this.configuration.pinnedRetention(
      this.db,
      ctx.organizationId,
      document.policyVersionId,
    );
    return {
      id,
      held: document.held,
      retention,
      // H4 publishes a policy reference. Eligibility dates require an approved retention schedule.
      deletionEligible: eligibleForDeletion(
        retention,
        document.retainedUntil,
        document.held,
        new Date(),
      ),
      items,
      next: versions.length > 25 ? items.at(-1)?.number : null,
    };
  }

  async upload(
    ctx: FoundationRequest,
    input: Input<typeof syntheticUpload>,
    id?: string,
  ) {
    const bytes = Buffer.from(input.body, "base64");
    if (bytes.length > documentUploadLimit)
      throw new PayloadTooLargeException("TXT files are limited to 16 KiB");
    try {
      const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!value.trim() || /[^\P{C}\t\n\r]/u.test(value))
        throw new Error("Invalid text");
    } catch {
      throw new UnsupportedMediaTypeException(
        "A nonempty UTF-8 text file is required",
      );
    }
    const pending = await this.write(
      ctx,
      permissions.documentWrite,
      async (tx) => {
        const { organizationId } = ctx;
        const { policy } = await this.activePrivacy(tx, organizationId);
        if (!policy)
          throw new ConflictException(
            "Publish a privacy policy before uploading",
          );
        const document = id
          ? await this.document(tx, organizationId, id)
          : await tx.foundationDocument.create({
              data: { organizationId, policyVersionId: policy.id },
            });
        const previous = await tx.foundationDocumentVersion.findFirst({
          where: { organizationId, documentId: document.id },
          orderBy: { number: "desc" },
        });
        const pending = await tx.foundationDocumentVersion.create({
          data: {
            documentId: document.id,
            organizationId,
            uploaderId: ctx.principal.userId,
            number: (previous?.number ?? 0) + 1,
            checksum: checksum(bytes),
            size: bytes.length,
          },
        });
        await this.audit(
          tx,
          ctx,
          "documents.upload.started",
          pending.id,
          "SYNTHETIC_UPLOAD",
        );
        return pending;
      },
    );
    return this.write(ctx, permissions.documentWrite, async (tx) => {
      const current = await this.version(
        tx,
        ctx.organizationId,
        pending.documentId,
        pending.id,
      );
      if (current.status !== "UPLOAD_PENDING")
        throw new ConflictException("Upload state changed");
      await this.storage.put(key(pending), bytes);
      await this.audit(
        tx,
        ctx,
        "documents.upload.quarantined",
        pending.id,
        "SCAN_REQUIRED",
      );
      return tx.foundationDocumentVersion.update({
        where: { id: pending.id },
        data: { status: "QUARANTINED" },
        select: { ...versionSelect, documentId: true },
      });
    });
  }

  recover(ctx: FoundationRequest, documentId: string, id: string) {
    return this.write(ctx, permissions.documentWrite, async (tx) => {
      const version = await this.version(
        tx,
        ctx.organizationId,
        documentId,
        id,
      );
      if (version.status !== "UPLOAD_PENDING")
        throw new ConflictException("Upload is no longer pending");
      const stored = await this.storage.get(key(version), version.size);
      const absent = stored.outcome === "absent";
      if (absent && Date.now() - version.createdAt.getTime() < 60_000)
        throw new ConflictException(
          "Wait one minute before marking an upload missing",
        );
      const intact =
        stored.outcome === "found" &&
        checksum(stored.bytes) === version.checksum;
      const status = intact
        ? "QUARANTINED"
        : absent
          ? "UPLOAD_MISSING"
          : "REJECTED";
      // Corrupt bytes are preserved for investigation and cannot be served.
      await this.audit(
        tx,
        ctx,
        intact
          ? "documents.upload.recovered"
          : absent
            ? "documents.upload.missing"
            : "documents.upload.integrity-rejected",
        id,
        intact
          ? "SCAN_REQUIRED"
          : absent
            ? "OBJECT_ABSENT"
            : "INTEGRITY_MISMATCH",
      );
      return tx.foundationDocumentVersion.update({
        where: { id },
        data: { status },
        select: versionSelect,
      });
    });
  }

  hold(
    ctx: FoundationRequest,
    id: string,
    input: Input<typeof foundationHold>,
  ) {
    return this.write(ctx, permissions.documentHold, async (tx) => {
      const document = await this.document(tx, ctx.organizationId, id);
      if (document.held === input.held) return { held: document.held };
      await this.audit(
        tx,
        ctx,
        input.held ? "documents.hold.placed" : "documents.hold.released",
        id,
        input.reason,
      );
      return tx.foundationDocument.update({
        where: { id },
        data: { held: input.held },
        select: { held: true },
      });
    });
  }

  private requireClean(version: {
    status: string;
    checksum: string;
    scannedChecksum: string | null;
    scannedAt: Date | null;
    scanReference: string | null;
  }) {
    if (
      version.status !== "CLEAN" ||
      !version.scannedAt ||
      !version.scanReference ||
      version.scannedChecksum !== version.checksum
    )
      throw new ForbiddenException("A verified clean scan is required");
  }

  authorizeDownload(ctx: FoundationRequest, documentId: string, id: string) {
    return this.write(ctx, permissions.documentDownload, async (tx) => {
      const version = await this.version(
        tx,
        ctx.organizationId,
        documentId,
        id,
      );
      this.requireClean(version);
      const token = randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 60_000);
      await tx.foundationDownload.create({
        data: {
          digest: checksum(token),
          organizationId: ctx.organizationId,
          versionId: id,
          actorId: ctx.principal.userId,
          sessionId: ctx.principal.sessionId,
          expiresAt,
        },
      });
      await this.audit(
        tx,
        ctx,
        "documents.download.authorized",
        id,
        "CURRENT_ACCESS_VERIFIED",
      );
      return { token, expiresAt };
    });
  }

  async download(
    ctx: FoundationRequest,
    documentId: string,
    id: string,
    token: string,
  ) {
    const result = await this.write(
      ctx,
      permissions.documentDownload,
      async (tx) => {
        const version = await this.version(
          tx,
          ctx.organizationId,
          documentId,
          id,
        );
        this.requireClean(version);
        const where = {
          digest: checksum(token),
          organizationId: ctx.organizationId,
          versionId: id,
          actorId: ctx.principal.userId,
          sessionId: ctx.principal.sessionId,
          expiresAt: { gt: new Date() },
          usedAt: null,
        };
        if (
          !(await tx.foundationDownload.findFirst({
            where,
            select: { digest: true },
          }))
        )
          throw new ForbiddenException(
            "Download authorization is invalid or expired",
          );
        const stored = await this.storage.get(key(version), version.size);
        await this.authorize(ctx, permissions.documentDownload, tx);
        const usedAt = new Date();
        if (
          !(
            await tx.foundationDownload.updateMany({
              where: { ...where, expiresAt: { gt: usedAt } },
              data: { usedAt },
            })
          ).count
        )
          throw new ForbiddenException(
            "Download authorization is invalid or expired",
          );
        if (
          stored.outcome !== "found" ||
          checksum(stored.bytes) !== version.checksum
        ) {
          await this.audit(
            tx,
            ctx,
            "documents.download.integrity-rejected",
            id,
            stored.outcome === "absent"
              ? "OBJECT_ABSENT"
              : "INTEGRITY_MISMATCH",
          );
          return null;
        }
        await this.audit(
          tx,
          ctx,
          "documents.download.delivered",
          id,
          "INTEGRITY_VERIFIED",
        );
        return {
          body: stored.bytes.toString("base64"),
          filename: `document-${documentId}-v${version.number}.txt`,
        };
      },
    );
    if (!result) throw new ConflictException("Document integrity check failed");
    return result;
  }

  async reviewAudit(ctx: FoundationRequest, before?: string) {
    return this.db.$transaction(async (tx) => {
      await this.authorize(ctx, permissions.auditReview, tx);
      const organizationId = ctx.organizationId;
      const anchor =
        before &&
        (await tx.auditEvent.findFirst({
          where: { organizationId, id: before },
          select: { createdAt: true, id: true },
        }));
      if (before && !anchor)
        throw new NotFoundException("Audit entry not found");
      const events = await tx.auditEvent.findMany({
        where: {
          organizationId,
          ...(anchor
            ? {
                OR: [
                  { createdAt: { lt: anchor.createdAt } },
                  { createdAt: anchor.createdAt, id: { lt: anchor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 26,
        select: {
          id: true,
          actorId: true,
          organizationId: true,
          targetId: true,
          action: true,
          createdAt: true,
          correlationId: true,
          reasonCode: true,
        },
      });
      await this.audit(tx, ctx, "audit.reviewed", null, "SCOPED_REVIEW");
      const items = events.slice(0, 25);
      return { items, next: events.length > 25 ? items.at(-1)?.id : null };
    });
  }
}
