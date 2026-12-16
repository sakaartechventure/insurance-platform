import { createHash, randomUUID } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  configurationPermissions as permissions,
  configurationDecisionReasons,
  crmOperations,
  crmOperationsFamily,
  crmOperationsSubject,
  crmAutomation,
  crmAutomationFamily,
  crmAutomationSubject,
  type CrmAutomation,
  type CrmOperations,
  crmPipeline,
  crmPipelineFamily,
  crmPipelineSubject,
  defaultPresentation,
  formsFamily,
  formsSubject,
  formBundle,
  masterDirectory,
  masterFamily,
  effectiveMasterItems,
  insurerPermissions,
  productRequirements,
  productRequirementsSubject,
  productRulesFamily,
  presentationFamily,
  presentationSubject,
  privacyFamily,
  privacySubject,
  type PresentationSettings,
  type FormBundle,
  type DynamicForm,
  type MasterItem,
  type ResolvedDocument,
  type RuntimeField,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import type { Environment } from "@insurance/config";
import {
  configurationFamilies,
  type configurationAction,
  type configurationDecision,
  type configurationDraft,
  type configurationKey,
  type configurationRollback,
} from "@insurance/validation";
import type { Principal } from "./auth/auth.service";
import { AuthorizationService } from "./auth/authorization";
import { requireRevision } from "./edit-revision";
import { Database, ENVIRONMENT } from "./infrastructure";
import {
  localFoundation,
  syntheticFoundationOrganization,
} from "./document-storage";
import { parse } from "./validation";

type Output<T> = T extends { _output: infer U } ? U : never;
export type Key = Output<typeof configurationKey>;
type Entry = Prisma.BusinessConfigurationGetPayload<object>;
type Version = Prisma.ConfigurationVersionGetPayload<object>;
type Tx = Prisma.TransactionClient;
type Draft = Output<typeof configurationDraft>;
type Decision = Output<typeof configurationDecision>;
type Action = Output<typeof configurationAction>;
type Rollback = Output<typeof configurationRollback>;
type Window = Pick<Draft, "effectiveFrom" | "expiresAt" | "replacesVersionId">;
const platform = "platform";
const familyKey = { family: presentationFamily, subject: presentationSubject };
const formsKey = { family: formsFamily, subject: formsSubject } as const;
const privacyKey = { family: privacyFamily, subject: privacySubject } as const;
const ownerKey = (scope: Key["scope"], org: string) =>
  scope === "PLATFORM" ? platform : org;
const conflict = (message: string): never => {
  throw new ConflictException(message);
};

function validatePayload(
  scope: Key["scope"],
  family: string,
  payload: unknown,
) {
  if (family === formsFamily && scope === "ORGANIZATION")
    return parse(formBundle, payload);
  if (family === masterFamily) return parse(masterDirectory, payload);
  if (family === productRulesFamily) return parse(productRequirements, payload);
  if (family === crmOperationsFamily && scope === "ORGANIZATION")
    return parse(crmOperations, payload);
  if (family === crmAutomationFamily && scope === "ORGANIZATION")
    return parse(crmAutomation, payload);
  if (family === crmPipelineFamily && scope === "ORGANIZATION")
    return parse(crmPipeline, payload);
  if (family === privacyFamily && scope === "ORGANIZATION")
    return parse(configurationFamilies[privacyFamily].ORGANIZATION, payload);
  if (family !== presentationFamily)
    return conflict("Unknown configuration family");
  const registeredFamily = configurationFamilies[presentationFamily];
  return scope === "PLATFORM"
    ? parse(registeredFamily.PLATFORM, payload)
    : parse(registeredFamily.ORGANIZATION, payload);
}

function digest(
  version: Pick<
    Version,
    | "id"
    | "configurationId"
    | "number"
    | "makerId"
    | "schemaVersion"
    | "effectiveFrom"
    | "expiresAt"
    | "reason"
    | "replacesVersionId"
    | "previousVersionId"
    | "rollbackSourceId"
  > & { payload: unknown },
) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        [
          version.id,
          version.configurationId,
          version.number,
          version.makerId,
          version.schemaVersion,
          version.payload,
          version.effectiveFrom,
          version.expiresAt,
          version.reason,
          version.replacesVersionId,
          version.previousVersionId,
          version.rollbackSourceId,
        ],
        (_, value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value))
            return value;
          return Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, (value as Record<string, unknown>)[key]]),
          );
        },
      ),
    )
    .digest("hex");
}

function verifiedPayload(entry: Entry, version: Version) {
  if (
    version.schemaVersion !==
      configurationFamilies[entry.family as Key["family"]]?.schemaVersion ||
    digest(version) !== version.digest
  )
    return conflict(
      "The stored configuration digest or schema version is invalid",
    );
  if (
    version.state === "PUBLISHED" &&
    version.approvedDigest !== version.digest
  )
    return conflict("The effective configuration approval is invalid");
  return validatePayload(entry.scope, entry.family, version.payload);
}

const activeAt = (at: Date): Prisma.ConfigurationVersionWhereInput => ({
  state: "PUBLISHED",
  activatedFrom: { lte: at },
  AND: [
    { OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] },
    { OR: [{ stoppedAt: null }, { stoppedAt: { gt: at } }] },
  ],
});

@Injectable()
export class ConfigurationService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(AuthorizationService) private readonly auth: AuthorizationService,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {}

  async syntheticConfigurationAvailable(tx: Tx, id: string) {
    if (!localFoundation(this.env)) return false;
    const organization = await tx.organization.findUnique({
      where: { id, active: true },
      select: { code: true },
    });
    return syntheticFoundationOrganization(organization?.code);
  }

  private async authorize(
    actor: Principal,
    org: string,
    scope: Key["scope"],
    permission: keyof typeof permissions,
    tx: Tx,
  ) {
    await this.auth.requirePermission(
      actor,
      permissions.read,
      { organizationId: org },
      tx,
    );
    if (scope === "PLATFORM") await this.auth.requireMasterSteward(actor, tx);
    else if (permission !== "read") {
      if (
        permission === "govern" &&
        !(await this.auth.hasFreshAssurance(actor, tx))
      )
        throw new ForbiddenException(
          "Fresh authenticator verification is required",
        );
      await this.auth.requirePermission(
        actor,
        permissions[permission],
        { organizationId: org },
        tx,
      );
    }
  }

  async directory(actor: Principal, org: string) {
    await this.authorize(actor, org, "ORGANIZATION", "read", this.db);
    const platformAccess = await this.auth.canStewardMasters(actor);
    const scopes = platformAccess ? [org, platform] : [org];
    const includePrivacy = await this.syntheticConfigurationAvailable(
      this.db,
      org,
    );
    const entries = await this.db.businessConfiguration.findMany({
      where: {
        OR: [
          { ...familyKey, ownerKey: { in: scopes } },
          { ...privacyKey, ownerKey: org },
        ],
      },
    });
    return [
      ...scopes.map((owner) => ({ owner, identity: familyKey })),
      ...(includePrivacy ? [{ owner: org, identity: privacyKey }] : []),
    ].map(({ owner, identity }) => ({
      ...identity,
      scope: owner === platform ? "PLATFORM" : "ORGANIZATION",
      id:
        entries.find(
          (entry) =>
            entry.ownerKey === owner && entry.family === identity.family,
        )?.id ?? null,
    }));
  }

  async formSnapshot(
    tx: Tx,
    organizationId: string,
    id?: string,
    at = new Date(),
  ) {
    if (!(await this.syntheticConfigurationAvailable(tx, organizationId)))
      throw new NotFoundException("Synthetic forms are unavailable");
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...(id
          ? { id, state: "PUBLISHED", activatedFrom: { lte: at } }
          : activeAt(at)),
        configuration: {
          ...formsKey,
          organizationId,
          ownerKey: organizationId,
          scope: "ORGANIZATION",
        },
      },
      include: { configuration: true },
      take: 2,
    });
    if (versions.length > 1) return conflict("Overlapping form publications");
    const version = versions[0];
    if (!version) return null;
    return {
      version,
      bundle: parse(
        formBundle,
        verifiedPayload(version.configuration, version),
      ),
    };
  }

  private async governedVersions(
    tx: Tx,
    org: string,
    family: string,
    subjects: string[],
    at: Date,
    ids?: string[],
    platformOnly = false,
  ) {
    return tx.configurationVersion.findMany({
      where: {
        ...(ids
          ? { id: { in: ids }, state: "PUBLISHED", activatedFrom: { lte: at } }
          : activeAt(at)),
        configuration: {
          family,
          subject: { in: subjects },
          ownerKey: { in: platformOnly ? [platform] : [platform, org] },
        },
      },
      include: { configuration: true },
    });
  }

  async marketplaceRequirements(
    tx: Tx,
    org: string,
    subjects: string[],
    at: Date,
  ) {
    if (!subjects.length) return [];
    const versions = await this.governedVersions(
      tx,
      org,
      productRulesFamily,
      subjects,
      at,
    );
    return versions.map((version) => ({
      id: version.id,
      subject: version.configuration.subject,
      rules: parse(
        productRequirements,
        verifiedPayload(version.configuration, version),
      ),
    }));
  }

  async simulatorDatasetPublication(
    tx: Tx,
    organizationId: string,
    subject: string,
    at: Date,
    id?: string,
  ) {
    const [version] = (
      await this.governedVersions(
        tx,
        organizationId,
        masterFamily,
        [subject],
        at,
        id ? [id] : undefined,
      )
    ).filter(
      ({ configuration }) => configuration.organizationId === organizationId,
    );
    if (!version) return null;
    const directory = parse(
      masterDirectory,
      verifiedPayload(version.configuration, version),
    );
    const digest = directory.items
      .find(({ id, retired }) => id === "bundle" && !retired)
      ?.references.find(({ provider }) => provider === "sha256")?.reference;
    return digest && /^[a-f0-9]{64}$/.test(digest)
      ? { id: version.id, digest }
      : null;
  }

  private orderedItems(items: MasterItem[]) {
    return items.sort(
      (left, right) =>
        left.order - right.order ||
        left.label.localeCompare(right.label) ||
        left.id.localeCompare(right.id),
    );
  }

  private async masterOptions(
    tx: Tx,
    org: string,
    namespace: string,
    at: Date,
    ids?: string[],
    platformOnly = false,
  ) {
    const versions = await this.governedVersions(
      tx,
      org,
      masterFamily,
      [namespace],
      at,
      ids,
      platformOnly,
    );
    if (
      (ids && versions.length !== ids.length) ||
      new Set(versions.map(({ configuration }) => configuration.scope)).size !==
        versions.length
    )
      return conflict("Master version pins are unavailable or ambiguous");
    const items = versions.flatMap(
      (version) =>
        parse(masterDirectory, verifiedPayload(version.configuration, version))
          .items,
    );
    if (
      new Set(items.map(({ id }) => id)).size !== items.length ||
      new Set(items.map(({ code }) => code)).size !== items.length
    )
      return conflict("Master publication contains conflicting scope values");
    return {
      ids: versions.map(({ id }) => id),
      items: this.orderedItems(items),
    };
  }

  async governedDirectory(
    actor: Principal,
    org: string,
    family: typeof masterFamily | typeof productRulesFamily,
  ) {
    await this.authorize(actor, org, "ORGANIZATION", "read", this.db);
    await this.requireFamily(this.db, org, family);
    const canManagePlatform = await this.auth.canStewardMasters(actor);
    const entries = await this.db.businessConfiguration.findMany({
      where: { family, ownerKey: { in: [platform, org] } },
      select: {
        id: true,
        subject: true,
        scope: true,
        versions: {
          where: activeAt(new Date()),
          select: { id: true, payload: true },
          take: 1,
        },
      },
      orderBy: [{ subject: "asc" }, { scope: "asc" }],
    });
    return {
      canManagePlatform,
      entries: entries
        .filter(
          (entry) =>
            canManagePlatform ||
            entry.scope !== "PLATFORM" ||
            entry.versions.length,
        )
        .map(({ versions, ...entry }) => ({
          ...entry,
          active: versions[0]?.id ?? null,
          label:
            family === masterFamily && versions[0]
              ? parse(masterDirectory, versions[0].payload).label
              : undefined,
        })),
    };
  }

  async masterItems(
    actor: Principal,
    org: string,
    subject: string,
    query: {
      search: string;
      status: string;
      parent?: string;
      page: number;
      size: number;
      platformOnly?: boolean;
    },
  ) {
    await this.authorize(actor, org, "ORGANIZATION", "read", this.db);
    await this.requireFamily(this.db, org, masterFamily);
    const at = new Date();
    const { ids, items } = await this.masterOptions(
      this.db,
      org,
      subject,
      at,
      undefined,
      query.platformOnly,
    );
    const effective = new Set(
      effectiveMasterItems(items, at).map(({ id }) => id),
    );
    const filtered = items
      .map((item) => ({
        ...item,
        status: item.retired
          ? "retired"
          : effective.has(item.id)
            ? "active"
            : "unavailable",
      }))
      .filter(
        (item) =>
          (!query.status || item.status === query.status) &&
          (query.parent === undefined ||
            (item.parentId ?? "") === query.parent) &&
          [item.code, item.label, item.description].some((value) =>
            value.toLowerCase().includes(query.search),
          ),
      );
    const offset = (query.page - 1) * query.size;
    return {
      versionIds: ids,
      total: filtered.length,
      items: filtered.slice(offset, offset + query.size),
    };
  }

  async productRuleCatalog(actor: Principal, org: string, search: string) {
    await this.authorize(actor, org, "ORGANIZATION", "read", this.db);
    await this.auth.requirePermission(
      actor,
      insurerPermissions.read,
      { organizationId: org },
      this.db,
    );
    await this.requireFamily(this.db, org, productRulesFamily);
    return this.db.insuranceProduct.findMany({
      where: {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { code: { contains: search, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        name: true,
        code: true,
        plans: {
          select: { id: true, name: true, active: true },
          orderBy: { name: "asc" },
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 50,
    });
  }

  async materializeForm(
    tx: Tx,
    org: string,
    bundle: FormBundle,
    form: DynamicForm,
    at: Date,
    mode: "historical" | "edit" | "new",
  ): Promise<{
    bundle: FormBundle;
    form: DynamicForm;
    documents: ResolvedDocument[];
    productId?: string;
  }> {
    const documents: ResolvedDocument[] = [];
    let productId: string | undefined;
    const platformQuestions = new Set<string>();
    let fields = [...bundle.fields];
    const configuredKeys = new Set(
      [
        ...form.steps.flatMap(({ groups }) =>
          groups.flatMap(({ fields }) => fields),
        ),
        ...(form.repeating ?? []).flatMap(({ fields }) => fields),
      ].map(({ field }) => field),
    );
    if (form.product) {
      const { versionIds, channel } = form.product;
      const versions = await tx.configurationVersion.findMany({
        where: {
          id: { in: versionIds },
          state: "PUBLISHED",
          activatedFrom: { lte: at },
          configuration: {
            family: productRulesFamily,
            ownerKey: { in: [platform, org] },
          },
        },
        include: { configuration: true },
      });
      if (versions.length !== versionIds.length)
        return conflict("Product rule version pins are unavailable");
      const layers = versions.map((version) => ({
        version,
        rules: parse(
          productRequirements,
          verifiedPayload(version.configuration, version),
        ),
      }));
      const base = layers.find(
        ({ version, rules }) =>
          version.configuration.scope === "PLATFORM" && !rules.planId,
      );
      if (!base)
        return conflict("A platform insurer product baseline is required");
      productId = base.rules.productId;
      const planId = layers.find(({ rules }) => rules.planId)?.rules.planId;
      if (
        layers.some(
          ({ rules }) =>
            rules.productId !== base.rules.productId ||
            (rules.planId && rules.planId !== planId) ||
            !rules.channels.includes(channel),
        )
      )
        return conflict(
          "Product, plan or channel is incompatible with configured requirements",
        );
      if (
        layers.some(
          ({ version }) => version.configuration.scope === "ORGANIZATION",
        ) &&
        layers.some(
          ({ version, rules }) =>
            version.configuration.scope === "PLATFORM" &&
            !rules.allowOrganizationExtensions,
        )
      )
        return conflict(
          "Insurer requirements do not permit organization extensions",
        );
      if (mode !== "historical") {
        const subjects = [base.rules.productId, ...(planId ? [planId] : [])];
        const current = await this.governedVersions(
          tx,
          org,
          productRulesFamily,
          subjects,
          at,
        );
        if (
          current.length !== versions.length ||
          current.some(({ id }) => !versionIds.includes(id))
        )
          return conflict(
            "Product requirements changed. Pin all effective product and plan layers.",
          );
      }
      const questions = [];
      const documentKeys = new Set<string>();
      for (const { rules, version } of layers.sort(
        (a, b) =>
          Number(!!a.rules.planId) - Number(!!b.rules.planId) ||
          Number(a.version.configuration.scope === "ORGANIZATION") -
            Number(b.version.configuration.scope === "ORGANIZATION"),
      )) {
        const platformOnly = version.configuration.scope === "PLATFORM";
        for (const field of rules.fields) {
          if (fields.some(({ key }) => key === field.key))
            return conflict(
              "A form or extension cannot replace an insurer or platform question",
            );
          fields.push(field);
          configuredKeys.add(field.key);
          if (platformOnly) platformQuestions.add(field.key);
        }
        questions.push(...rules.questions);
        if (rules.documentTypes && rules.documents.length) {
          const options = await this.masterOptions(
            tx,
            org,
            "document_types",
            at,
            rules.documentTypes,
            platformOnly,
          );
          const current =
            mode === "historical"
              ? null
              : await this.masterOptions(
                  tx,
                  org,
                  "document_types",
                  at,
                  undefined,
                  platformOnly,
                );
          const active =
            current &&
            new Set(
              effectiveMasterItems(current.items, at).map(({ id }) => id),
            );
          for (const rule of rules.documents) {
            if (documentKeys.has(rule.key))
              return conflict(
                "A document requirement cannot replace an inherited requirement",
              );
            documentKeys.add(rule.key);
            const type = options.items.find(({ id }) => id === rule.typeId);
            if (!type)
              return conflict(
                "Document type is missing from its pinned directory",
              );
            if (active && !active.has(type.id))
              return conflict(
                "A required document type is no longer effective. Review the product requirements.",
              );
            documents.push({ ...rule, label: type.label });
          }
        }
      }
      if (questions.length) {
        const first = form.steps[0]!;
        form = {
          ...form,
          steps: [
            {
              ...first,
              groups: [
                ...first.groups,
                { label: "Product questions", fields: questions },
              ],
            },
            ...form.steps.slice(1),
          ],
        };
      }
      // Validate the fully composed form with the existing field, placement and request bounds.
      parse(formBundle, { fields, forms: [form] });
    }
    const directories = new Map<
      string,
      ReturnType<ConfigurationService["masterOptions"]>
    >();
    const directory = (
      namespace: string,
      platformOnly: boolean,
      versionIds?: string[],
    ) => {
      const cacheKey = JSON.stringify([
        namespace,
        platformOnly,
        versionIds && [...versionIds].sort(),
      ]);
      const existing = directories.get(cacheKey);
      if (existing) return existing;
      const loaded = this.masterOptions(
        tx,
        org,
        namespace,
        at,
        versionIds,
        platformOnly,
      );
      directories.set(cacheKey, loaded);
      return loaded;
    };
    fields = await Promise.all(
      fields.map(async (field): Promise<RuntimeField> => {
        if (!field.master || !configuredKeys.has(field.key)) return field;
        const { namespace, versionIds } = field.master;
        const platformOnly = platformQuestions.has(field.key);
        const pinned = await directory(namespace, platformOnly, versionIds);
        const current =
          mode === "historical"
            ? pinned
            : await directory(namespace, platformOnly);
        if (
          mode === "new" &&
          (current.ids.length !== versionIds.length ||
            current.ids.some((id) => !versionIds.includes(id)))
        )
          return conflict(
            "Pin all effective master directory versions before activating this form",
          );
        const pinnedActive = new Set(
          effectiveMasterItems(pinned.items, at).map(({ id }) => id),
        );
        const active = new Map(
          effectiveMasterItems(current.items, at).map((item) => [
            item.id,
            item,
          ]),
        );
        return {
          ...field,
          options: pinned.items.map((item) => ({
            key: item.id,
            label: item.label,
            parentId: item.parentId,
            available:
              mode === "historical" ||
              (pinnedActive.has(item.id) &&
                active.get(item.id)?.parentId === item.parentId),
          })),
        };
      }),
    );
    return { bundle: { fields, forms: [form] }, form, documents, productId };
  }

  async resolvePrivacy(tx: Tx, organizationId: string, at: Date) {
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...activeAt(at),
        configuration: {
          ...privacyKey,
          organizationId,
          ownerKey: organizationId,
          scope: "ORGANIZATION",
        },
      },
      include: { configuration: true },
      take: 2,
    });
    if (versions.length > 1) return conflict("Overlapping privacy policies");
    const version = versions[0];
    if (!version) return null;
    return {
      id: version.id,
      digest: version.digest,
      ...parse(
        configurationFamilies[privacyFamily].ORGANIZATION,
        verifiedPayload(version.configuration, version),
      ),
    };
  }

  async resolveCrmPipeline(
    tx: Tx,
    organizationId: string,
    id?: string,
    at = new Date(),
  ) {
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...(id
          ? { id, state: "PUBLISHED", activatedFrom: { lte: at } }
          : activeAt(at)),
        configuration: {
          organizationId,
          ownerKey: organizationId,
          scope: "ORGANIZATION",
          family: crmPipelineFamily,
          subject: crmPipelineSubject,
        },
      },
      include: { configuration: true },
      take: 2,
    });
    if (versions.length > 1) return conflict("Overlapping CRM pipelines");
    const version = versions[0];
    return (
      version && {
        id: version.id,
        ...parse(crmPipeline, verifiedPayload(version.configuration, version)),
      }
    );
  }

  async crmOperationsDirectory(
    actor: Principal,
    org: string,
    automation = false,
  ) {
    await this.authorize(actor, org, "ORGANIZATION", "read", this.db);
    return this.db.$transaction(async (tx) => {
      await this.requireFamily(
        tx,
        org,
        automation ? crmAutomationFamily : crmOperationsFamily,
      );
      const [active, units, roles] = await Promise.all([
        automation
          ? this.resolveCrmAutomation(tx, org)
          : this.resolveCrmOperations(tx, org),
        tx.orgUnit.findMany({
          where: { organizationId: org, active: true },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        tx.role.findMany({
          where: { organizationId: org, active: true },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
      ]);
      return {
        canManagePlatform: false,
        units,
        roles,
        entries: [
          {
            subject: automation ? crmAutomationSubject : crmOperationsSubject,
            scope: "ORGANIZATION",
            active: active?.id ?? null,
          },
        ],
      };
    });
  }

  async resolveCrmOperations(
    tx: Tx,
    org: string,
    id?: string,
    at = new Date(),
  ) {
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...(id
          ? { id, state: "PUBLISHED", activatedFrom: { lte: at } }
          : activeAt(at)),
        configuration: {
          scope: "ORGANIZATION",
          organizationId: org,
          ownerKey: org,
          family: crmOperationsFamily,
          subject: crmOperationsSubject,
        },
      },
      include: { configuration: true },
      take: 2,
    });
    if (versions.length > 1)
      return conflict("Overlapping CRM operations policies");
    const version = versions[0];
    return (
      version && {
        id: version.id,
        payload: parse(
          crmOperations,
          verifiedPayload(version.configuration, version),
        ),
      }
    );
  }

  async resolveCrmAutomation(
    tx: Tx,
    org: string,
    at = new Date(),
    id?: string,
  ) {
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...(id
          ? { id, state: "PUBLISHED", activatedFrom: { lte: at } }
          : activeAt(at)),
        configuration: {
          scope: "ORGANIZATION",
          organizationId: org,
          ownerKey: org,
          family: crmAutomationFamily,
          subject: crmAutomationSubject,
        },
      },
      include: { configuration: true },
      take: 2,
    });
    if (versions.length > 1)
      return conflict("Overlapping CRM automation policies");
    const version = versions[0];
    return (
      version && {
        id: version.id,
        payload: parse(
          crmAutomation,
          verifiedPayload(version.configuration, version),
        ),
      }
    );
  }

  private entry(tx: Tx, org: string, key: Key) {
    const { scope, ...identity } = key;
    return tx.businessConfiguration.findUnique({
      where: {
        ownerKey_family_subject: {
          ownerKey: ownerKey(scope, org),
          ...identity,
        },
      },
    });
  }

  private async requireFamily(tx: Tx, org: string, family: string) {
    if (
      (family === crmOperationsFamily ||
        family === crmAutomationFamily ||
        family === crmPipelineFamily ||
        family === privacyFamily ||
        family === masterFamily ||
        family === productRulesFamily) &&
      !(await this.syntheticConfigurationAvailable(tx, org))
    )
      throw new NotFoundException("Synthetic configuration is unavailable");
  }

  async pinnedRetention(tx: Tx, organizationId: string, id: string) {
    const version = await tx.configurationVersion.findFirst({
      where: {
        id,
        state: "PUBLISHED",
        configuration: { ...privacyKey, organizationId, scope: "ORGANIZATION" },
      },
      include: { configuration: true },
    });
    if (!version) return null;
    const payload = parse(
      configurationFamilies[privacyFamily].ORGANIZATION,
      verifiedPayload(version.configuration, version),
    );
    return { versionId: version.id, policy: payload.retentionPolicy };
  }

  async history(actor: Principal, org: string, key: Key, before?: number) {
    await this.authorize(actor, org, key.scope, "read", this.db);
    await this.requireFamily(this.db, org, key.family);
    const entry = await this.entry(this.db, org, key);
    return entry
      ? this.db.configurationVersion.findMany({
          where: {
            configurationId: entry.id,
            number: before ? { lt: before } : undefined,
          },
          orderBy: { number: "desc" },
          take: 25,
        })
      : [];
  }

  private async findVersion(tx: Tx, entry: Entry | null, id: string) {
    const version =
      entry &&
      (await tx.configurationVersion.findFirst({
        where: { configurationId: entry.id, id },
      }));
    if (!version)
      throw new NotFoundException("Configuration version not found");
    return version;
  }

  async detail(actor: Principal, org: string, key: Key, id: string) {
    await this.authorize(actor, org, key.scope, "read", this.db);
    await this.requireFamily(this.db, org, key.family);
    const entry = await this.entry(this.db, org, key);
    if (!entry) throw new NotFoundException("Configuration version not found");
    const version = await this.findVersion(this.db, entry, id);
    const audit = await this.db.auditEvent.findMany({
      where: {
        targetId: id,
        action: { startsWith: "configuration." },
        ...(key.scope === "ORGANIZATION" ? { organizationId: org } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { actor: { select: { email: true } } },
    });
    // Reconstruct the published comparison from scoped versions instead of
    // retaining another copy of configuration payloads in each audit event.
    const publication =
      key.family !== privacyFamily && version.activatedFrom
        ? await this.compare(
            this.db,
            org,
            key,
            new Date(+version.activatedFrom - 1),
            verifiedPayload(entry, version),
          )
        : null;
    return {
      version,
      audit,
      publication: publication && {
        ...publication,
        effectiveFrom: version.activatedFrom,
      },
    };
  }

  async resolve(tx: Tx, org: string, at: Date) {
    const { settings, platformVersionId, organizationVersionId } =
      await this.resolvePresentation(tx, org, at, false);
    return { settings, platformVersionId, organizationVersionId };
  }

  private async resolvePresentation(
    tx: Tx,
    org: string,
    at: Date,
    platformOnly: boolean,
  ) {
    const versions = await tx.configurationVersion.findMany({
      where: {
        ...activeAt(at),
        configuration: {
          ...familyKey,
          ownerKey: { in: platformOnly ? [platform] : [platform, org] },
        },
      },
      take: 3,
      include: { configuration: true },
    });
    const atScope = (scope: Key["scope"]) => {
      const matches = versions.filter(
        (version) => version.configuration.scope === scope,
      );
      if (matches.length > 1)
        return conflict("Overlapping effective configurations");
      return matches[0];
    };
    const base = atScope("PLATFORM");
    const local = atScope("ORGANIZATION");
    const platformSettings: PresentationSettings = {
      ...defaultPresentation,
      ...(base && verifiedPayload(base.configuration, base)),
    };
    const settings: PresentationSettings = {
      ...platformSettings,
      ...(local && verifiedPayload(local.configuration, local)),
    };
    return {
      settings,
      platformSettings,
      platformVersionId: base?.id ?? null,
      organizationVersionId: local?.id ?? null,
    };
  }

  async pinned(org: string, id: string) {
    const version = await this.db.configurationVersion.findFirst({
      where: {
        id,
        state: "PUBLISHED",
        configuration: { ...familyKey, ownerKey: { in: [platform, org] } },
      },
      include: { configuration: true },
    });
    if (!version)
      throw new NotFoundException("Published configuration version not found");
    return {
      id: version.id,
      configurationId: version.configurationId,
      digest: version.digest,
      scope: version.configuration.scope,
      schemaVersion: version.schemaVersion,
      payload: verifiedPayload(version.configuration, version),
    };
  }

  private async plan(tx: Tx, entry: Entry | null, window: Window, now: Date) {
    const start = window.effectiveFrom ?? now;
    if (start < now)
      return conflict(
        "The scheduled effective time has passed. Save a new draft revision.",
      );
    if (window.expiresAt && window.expiresAt <= start)
      return conflict("Expiry must follow activation");
    if (!entry) return { start, replaced: null };
    // Find present or scheduled windows which would intersect [start, expiresAt).
    const overlaps = await tx.configurationVersion.findMany({
      where: {
        configurationId: entry.id,
        state: "PUBLISHED",
        activatedFrom: window.expiresAt
          ? { lt: window.expiresAt }
          : { not: null },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: start } }] },
          { OR: [{ stoppedAt: null }, { stoppedAt: { gt: start } }] },
        ],
      },
      take: 2,
    });
    // An emergency cancellation can leave an empty scheduled window. Its stop is at or before now.
    const replaced =
      overlaps.find(({ id }) => id === window.replacesVersionId) ?? null;
    if (
      window.replacesVersionId &&
      (!replaced?.activatedFrom || replaced.activatedFrom >= start)
    )
      return conflict(
        "The selected predecessor does not cover the activation time",
      );
    if (overlaps.some(({ id }) => id !== replaced?.id))
      return conflict("The effective window overlaps another publication");
    return { start, replaced };
  }

  async preview(actor: Principal, org: string, key: Key, draft: Draft) {
    await this.authorize(actor, org, key.scope, "read", this.db);
    await this.requireFamily(this.db, org, key.family);
    const payload = validatePayload(key.scope, key.family, draft.payload);
    const entry = await this.entry(this.db, org, key);
    await this.preserveFormKeys(this.db, entry, payload);
    const { start } = await this.plan(this.db, entry, draft, new Date());
    await this.validateDependencies(this.db, org, key, entry, payload, start);
    return this.compare(this.db, org, key, start, payload);
  }

  private async validateDependencies(
    tx: Tx,
    org: string,
    key: Key,
    entry: Entry | null,
    payload: object,
    at: Date,
    rollback?: string | null,
  ) {
    if (key.family === crmAutomationFamily) {
      const { failureQueue, routing, policies, rules } =
        payload as CrmAutomation;
      const units = [
        ...new Set(
          [
            ...routing.flatMap(({ match, departmentId }) => [
              match.unitId,
              departmentId,
            ]),
            ...rules.map(({ match }) => match.unitId),
          ].filter((id): id is string => !!id),
        ),
      ];
      const roles = [
        ...new Set(
          [
            ...routing.map(({ roleId }) => roleId),
            ...policies.flatMap(({ escalation }) =>
              escalation.map(({ roleId }) => roleId),
            ),
            ...rules.flatMap(({ actions }) =>
              actions.flatMap((action) =>
                action.kind === "ESCALATE" ? [action.roleId] : [],
              ),
            ),
          ].filter((id): id is string => !!id),
        ),
      ];
      const staff = [
        ...new Set([
          ...routing.flatMap(({ employeeId, eligibility }) => [
            ...eligibility.map((item) => item.employeeId),
            ...(employeeId ? [employeeId] : []),
          ]),
          ...rules.flatMap(({ actions }) =>
            actions.flatMap((action) =>
              action.kind === "REQUEST_LEAD_ASSIGNMENT"
                ? [action.employeeId]
                : [],
            ),
          ),
        ]),
      ];
      const products = [
        ...new Set(
          [...routing, ...rules].flatMap(({ match }) =>
            match.productId ? [match.productId] : [],
          ),
        ),
      ];
      const categories = [
        ...new Set(
          [...routing, ...rules].flatMap(({ match }) =>
            match.categoryId ? [match.categoryId] : [],
          ),
        ),
      ];
      const [
        unitCount,
        roleCount,
        staffCount,
        operations,
        productCount,
        categoryCount,
      ] = await Promise.all([
        tx.orgUnit.count({
          where: { organizationId: org, id: { in: units }, active: true },
        }),
        tx.role.count({
          where: { organizationId: org, id: { in: roles }, active: true },
        }),
        tx.employee.count({
          where: {
            organizationId: org,
            userId: { in: staff },
            status: "ACTIVE",
            user: { status: "ACTIVE" },
          },
        }),
        this.resolveCrmOperations(tx, org, undefined, at),
        tx.insuranceProduct.count({ where: { id: { in: products } } }),
        tx.insuranceCategory.count({ where: { id: { in: categories } } }),
      ]);
      const organizationQueue = (key: string, category?: string) =>
        operations?.payload.queues.some(
          (queue) =>
            queue.unitId === null &&
            queue.key === key &&
            (!category || queue.categories.includes(category)),
        );
      const commands = rules.flatMap(({ actions }) => actions);
      const transitions = commands.filter(
        (action) => action.kind === "ADVANCE_LEAD",
      );
      if (transitions.length) {
        const pipeline = await this.resolveCrmPipeline(tx, org, undefined, at);
        if (
          transitions.some(
            ({ from, to }) =>
              !pipeline?.stages
                .find(({ key }) => key === from)
                ?.next.includes(to) ||
              !pipeline.stages.some(({ key, lost }) => key === to && !lost),
          )
        )
          return conflict(
            "Automated transitions need an effective pipeline transition to a non-lost stage",
          );
      }
      if (
        commands.some((action) => action.kind === "REQUEST_LEAD_ASSIGNMENT") &&
        !operations?.payload.approvals.some(
          ({ operation, evidenceRequired }) =>
            operation === "assign-lead" && !evidenceRequired,
        )
      )
        return conflict(
          "Automated assignment requests need an E4 lead approval workflow without an evidence requirement",
        );
      if (
        unitCount !== units.length ||
        roleCount !== roles.length ||
        staffCount !== staff.length ||
        productCount !== products.length ||
        categoryCount !== categories.length ||
        !organizationQueue(failureQueue) ||
        routing.some(
          ({ fallbackQueue }) =>
            !organizationQueue(fallbackQueue, "automation_routing"),
        ) ||
        rules.some(({ actions }) =>
          actions.some((action) => {
            const task =
              action.kind === "TASK"
                ? action
                : action.kind === "ESCALATE"
                  ? action.task
                  : undefined;
            return task && !organizationQueue(task.queue, task.category);
          }),
        )
      )
        return conflict(
          "Automation requires active organization units, roles, employees and configured E4 queues",
        );
      return;
    }
    if (key.family === crmOperationsFamily) {
      const { approvals, queues } = payload as CrmOperations;
      const units = [
        ...new Set(
          [...approvals, ...queues].flatMap(({ unitId }) =>
            unitId ? [unitId] : [],
          ),
        ),
      ];
      const roles = [
        ...new Set(
          approvals.flatMap(({ steps }) => steps.map(({ roleId }) => roleId)),
        ),
      ];
      if (
        (await tx.orgUnit.count({
          where: { organizationId: org, id: { in: units }, active: true },
        })) !== units.length ||
        (await tx.role.count({
          where: { organizationId: org, id: { in: roles }, active: true },
        })) !== roles.length
      )
        return conflict(
          "Approval roles and queue units must be active in this organization",
        );
      return;
    }
    if (key.family === formsFamily) {
      const bundle = parse(formBundle, payload);
      for (const form of bundle.forms.filter(({ retired }) => !retired))
        await this.materializeForm(tx, org, bundle, form, at, "new");
    }
    if (key.family === masterFamily) {
      const next = parse(masterDirectory, payload);
      const publications = await tx.configurationVersion.findMany({
        where: {
          state: "PUBLISHED",
          configuration: {
            family: key.family,
            subject: key.subject,
            ...(key.scope === "ORGANIZATION"
              ? { ownerKey: { in: [org, platform] } }
              : {}),
          },
        },
        include: { configuration: true },
        orderBy: { number: "desc" },
      });
      const latest = publications.find(
        ({ configurationId }) => configurationId === entry?.id,
      );
      const byId = new Map(next.items.map((item) => [item.id, item]));
      const byCode = new Map(next.items.map((item) => [item.code, item]));
      const byReference = new Set(
        next.items.flatMap((item) =>
          item.references.map(({ provider, reference }) =>
            JSON.stringify([provider, reference]),
          ),
        ),
      );
      for (const prior of publications) {
        const sameOwner = prior.configurationId === entry?.id;
        if (!sameOwner && prior.configuration.scope === key.scope) continue;
        const previous = parse(
          masterDirectory,
          verifiedPayload(prior.configuration, prior),
        );
        for (const item of previous.items) {
          const idMatch = byId.get(item.id);
          const codeMatch = byCode.get(item.code);
          if (
            !sameOwner &&
            (idMatch ||
              codeMatch ||
              item.references.some(({ provider, reference }) =>
                byReference.has(JSON.stringify([provider, reference])),
              ))
          )
            return conflict(
              "Platform master identifiers, codes and provider mappings cannot be overridden",
            );
          if (
            sameOwner &&
            ((idMatch && idMatch.code !== item.code) ||
              (codeMatch && codeMatch.id !== item.id) ||
              (prior.id === latest?.id && !rollback && !idMatch))
          )
            return conflict(
              "Published master identifiers and codes are stable. Retire an item to remove it from selection.",
            );
        }
      }
    }
    if (key.family === productRulesFamily) {
      const rules = parse(productRequirements, payload);
      const { productId, planId, fields, documents } = rules;
      if (
        key.subject !== productRequirementsSubject(productId, planId) ||
        !(await tx.insuranceProduct.findUnique({
          where: { id: productId },
          select: { id: true },
        })) ||
        (planId &&
          !(await tx.insurancePlan.findUnique({
            where: { id_productId: { id: planId, productId } },
            select: { id: true },
          })))
      )
        return conflict(
          "Choose a catalog product and a plan belonging to that product",
        );
      const subjects = [productId, ...(planId ? [planId] : [])];
      const seen = await this.governedVersions(
        tx,
        org,
        productRulesFamily,
        subjects,
        at,
      );
      const inherited = seen.filter(
        (version) =>
          version.configuration.id !== entry?.id &&
          (key.scope === "ORGANIZATION" ||
            version.configuration.scope === "PLATFORM"),
      );
      const platformProduct = inherited.find(
        ({ configuration }) =>
          configuration.scope === "PLATFORM" &&
          configuration.subject === productId,
      );
      if ((planId || key.scope === "ORGANIZATION") && !platformProduct)
        return conflict("Publish the platform insurer product baseline first");
      for (const version of inherited) {
        const other = parse(
          productRequirements,
          verifiedPayload(version.configuration, version),
        );
        if (
          version.configuration.scope === "PLATFORM" &&
          key.scope === "ORGANIZATION" &&
          !other.allowOrganizationExtensions
        )
          return conflict(
            "The insurer baseline does not allow organization extensions",
          );
        if (
          !rules.channels.every((channel) =>
            other.channels.includes(channel),
          ) &&
          version.configuration.scope === "PLATFORM"
        )
          return conflict(
            "A plan or organization may only narrow inherited channels",
          );
        if (
          fields.some(({ key }) =>
            other.fields.some((field) => field.key === key),
          ) ||
          documents.some(({ key }) =>
            other.documents.some((document) => document.key === key),
          )
        )
          return conflict(
            "Insurer and platform requirements cannot be replaced by another layer",
          );
      }
      for (const field of fields.filter(({ master }) => !!master)) {
        const { namespace, versionIds } = field.master!;
        await this.masterOptions(
          tx,
          org,
          namespace,
          at,
          versionIds,
          key.scope === "PLATFORM",
        );
        const effective = await this.masterOptions(
          tx,
          org,
          namespace,
          at,
          undefined,
          key.scope === "PLATFORM",
        );
        if (
          effective.ids.length !== versionIds.length ||
          effective.ids.some((id) => !versionIds.includes(id))
        )
          return conflict(
            "Pin the effective master versions for each product question",
          );
      }
      if (rules.documentTypes && documents.length) {
        const options = await this.masterOptions(
          tx,
          org,
          "document_types",
          at,
          rules.documentTypes,
          key.scope === "PLATFORM",
        );
        const current = await this.masterOptions(
          tx,
          org,
          "document_types",
          at,
          undefined,
          key.scope === "PLATFORM",
        );
        const effective = new Set(
          effectiveMasterItems(current.items, at).map(({ id }) => id),
        );
        const active = new Set(
          effectiveMasterItems(options.items, at).map(({ id }) => id),
        );
        if (
          documents.some(
            ({ typeId }) => !active.has(typeId) || !effective.has(typeId),
          )
        )
          return conflict(
            "Choose an effective document type from the pinned directory",
          );
      }
    }
  }

  private async preserveFormKeys(
    tx: Tx,
    entry: Entry | null,
    payload: object,
    rollbackSourceId?: string | null,
  ) {
    if (entry?.family !== formsFamily) return;
    const next = parse(formBundle, payload);
    let exactRollback = false;
    if (rollbackSourceId) {
      const source = await this.findVersion(tx, entry, rollbackSourceId);
      const original = parse(formBundle, verifiedPayload(entry, source));
      exactRollback = JSON.stringify(next) === JSON.stringify(original);
    }
    const latest = await tx.configurationVersion.findFirst({
      where: { configurationId: entry.id, state: "PUBLISHED" },
      orderBy: { number: "desc" },
    });
    if (!latest) return;
    const previous = parse(formBundle, verifiedPayload(entry, latest));
    for (const group of ["fields", "forms"] as const) {
      const keys = new Set(next[group].map(({ key }) => key));
      if (!exactRollback && previous[group].some(({ key }) => !keys.has(key)))
        return conflict(
          "Published keys must be retained. Retire fields or forms to stop using them.",
        );
    }
    const binding = async (form: DynamicForm) => {
      if (!form.product) return null;
      const versions = await tx.configurationVersion.findMany({
        where: {
          id: { in: form.product.versionIds },
          configuration: { family: productRulesFamily },
        },
        select: { payload: true },
      });
      const rules = versions.map(({ payload }) =>
        parse(productRequirements, payload),
      );
      return JSON.stringify([
        rules[0]?.productId,
        rules.find(({ planId }) => planId)?.planId ?? null,
        form.product.channel,
      ]);
    };
    for (const form of previous.forms.filter(({ product }) => !!product)) {
      const updated = next.forms.find(({ key }) => key === form.key);
      if (
        updated &&
        !updated.retired &&
        (await binding(form)) !== (await binding(updated))
      )
        return conflict(
          "A published product form must retain its product, plan and channel. Retire it to change targets.",
        );
    }
  }

  private async compare(
    tx: Tx,
    org: string,
    key: Key,
    start: Date,
    payload: object,
  ) {
    if (key.family === crmAutomationFamily) {
      const current = await this.resolveCrmAutomation(tx, org, start);
      return {
        effectiveFrom: start,
        before: current?.payload ?? null,
        after: payload,
      };
    }
    if (key.family === crmOperationsFamily) {
      const current = await this.resolveCrmOperations(
        tx,
        org,
        undefined,
        start,
      );
      return {
        effectiveFrom: start,
        before: current?.payload ?? null,
        after: payload,
      };
    }
    if (key.family === crmPipelineFamily) {
      const current = await this.resolveCrmPipeline(tx, org, undefined, start);
      const before = current && {
        initial: current.initial,
        stages: current.stages,
        lostReasons: current.lostReasons,
      };
      return { effectiveFrom: start, before: before ?? null, after: payload };
    }
    if (key.family === masterFamily || key.family === productRulesFamily) {
      const versions = await this.governedVersions(
        tx,
        org,
        key.family,
        [key.subject],
        start,
      );
      const current = versions.find(
        ({ configuration }) => configuration.scope === key.scope,
      );
      return {
        effectiveFrom: start,
        before: current
          ? verifiedPayload(current.configuration, current)
          : null,
        after: payload,
      };
    }
    if (key.family === formsFamily) {
      const current = await this.formSnapshot(tx, org, undefined, start);
      return {
        effectiveFrom: start,
        before: current?.bundle ?? null,
        after: payload,
      };
    }
    if (key.family === privacyFamily) {
      const current = await this.resolvePrivacy(tx, org, start);
      return {
        effectiveFrom: start,
        before: current
          ? { notice: current.notice, retentionPolicy: current.retentionPolicy }
          : null,
        after: payload,
      };
    }
    const scope = key.scope;
    const before = await this.resolvePresentation(
      tx,
      org,
      start,
      scope === "PLATFORM",
    );
    return {
      effectiveFrom: start,
      before: before.settings,
      after: {
        ...(scope === "ORGANIZATION"
          ? before.platformSettings
          : defaultPresentation),
        ...payload,
      },
    };
  }

  private async write<T>(
    actor: Principal,
    org: string,
    key: Key,
    permission: "draft" | "govern",
    operation: (tx: Tx, entry: Entry | null) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (tx) => {
        // Match organization grant mutation lock order. Platform entries additionally serialize across tenants.
        await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${org}::uuid FOR UPDATE`;
        if (
          key.scope === "PLATFORM" ||
          key.family === masterFamily ||
          key.family === productRulesFamily ||
          key.family === formsFamily
        )
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261213, 3)`;
        await this.authorize(actor, org, key.scope, permission, tx);
        await this.requireFamily(tx, org, key.family);
        return operation(tx, await this.entry(tx, org, key));
      },
      key.family === formsFamily ||
        key.family === masterFamily ||
        key.family === productRulesFamily
        ? { maxWait: 5000, timeout: 15_000 }
        : undefined,
    );
  }

  private async audit(
    tx: Tx,
    actor: Principal,
    org: string,
    entry: Entry,
    version: Version,
    action: string,
    details: Prisma.InputJsonObject = {},
    reasonCode = action.toUpperCase().replaceAll("-", "_"),
  ) {
    await tx.auditEvent.create({
      data: {
        organizationId: org,
        actorId: actor.userId,
        targetId: version.id,
        action: "configuration." + action,
        reasonCode,
        correlationId: actor.correlationId,
        details: {
          ...details,
          digest: version.digest,
          configurationId: entry.id,
          scope: entry.scope,
        },
      },
    });
  }

  async save(
    actor: Principal,
    org: string,
    key: Key,
    draft: Draft,
    edit?: { id: string; revision: number },
  ) {
    return this.write(actor, org, key, "draft", async (tx, existing) => {
      const payload = validatePayload(key.scope, key.family, draft.payload);
      const previous = edit
        ? await this.findVersion(tx, existing, edit.id)
        : null;
      if (previous && edit) {
        requireRevision(edit.revision, previous.revision);
        if (previous.makerId !== actor.userId)
          throw new ForbiddenException(
            "Only the maker can correct this version",
          );
        if (previous.state === "SUPERSEDED" || previous.state === "PUBLISHED")
          return conflict("This version can no longer be edited");
      }
      await this.preserveFormKeys(
        tx,
        existing,
        payload,
        previous?.rollbackSourceId,
      );
      if (draft.replacesVersionId)
        await this.findVersion(tx, existing, draft.replacesVersionId);
      await this.validateDependencies(
        tx,
        org,
        key,
        existing,
        payload,
        draft.effectiveFrom ?? new Date(),
        previous?.rollbackSourceId,
      );
      const entry =
        existing ??
        (await tx.businessConfiguration.create({
          data: {
            family: key.family,
            subject: key.subject,
            scope: key.scope,
            ownerKey: ownerKey(key.scope, org),
            organizationId: key.scope === "ORGANIZATION" ? org : null,
          },
        }));
      const version = await this.newDraft(
        tx,
        entry,
        actor,
        draft,
        payload,
        previous?.id ?? null,
        previous?.rollbackSourceId ?? null,
      );
      if (previous) {
        await tx.configurationVersion.update({
          where: { id: previous.id },
          data: {
            state: "SUPERSEDED",
            revision: { increment: 1 },
          },
        });
        await this.audit(tx, actor, org, entry, previous, "superseded", {
          successorId: version.id,
        });
      }
      await this.audit(tx, actor, org, entry, version, "draft-saved");
      return version;
    });
  }

  private async newDraft(
    tx: Tx,
    entry: Entry,
    actor: Principal,
    draft: Draft,
    payload: Prisma.InputJsonObject,
    previousVersionId: string | null,
    rollbackSourceId: string | null,
  ) {
    const last = await tx.configurationVersion.findFirst({
      where: { configurationId: entry.id },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    const data = {
      id: randomUUID(),
      configurationId: entry.id,
      schemaVersion:
        configurationFamilies[entry.family as Key["family"]].schemaVersion,
      number: (last?.number ?? 0) + 1,
      makerId: actor.userId,
      payload,
      reason: draft.reason,
      effectiveFrom: draft.effectiveFrom,
      expiresAt: draft.expiresAt,
      replacesVersionId: draft.replacesVersionId,
      previousVersionId,
      rollbackSourceId,
    };
    return tx.configurationVersion.create({
      data: { ...data, digest: digest(data) },
    });
  }

  async rollback(
    actor: Principal,
    org: string,
    key: Key,
    id: string,
    draft: Rollback,
  ) {
    return this.write(actor, org, key, "draft", async (tx, entry) => {
      if (!entry) throw new NotFoundException();
      const source = await this.findVersion(tx, entry, id);
      requireRevision(draft.expectedRevision, source.revision);
      if (source.state !== "PUBLISHED")
        return conflict("Rollback requires a published version");
      const payload = verifiedPayload(entry, source);
      const { start } = await this.plan(tx, entry, draft, new Date());
      await this.validateDependencies(
        tx,
        org,
        key,
        entry,
        payload,
        start,
        source.id,
      );
      const version = await this.newDraft(
        tx,
        entry,
        actor,
        { ...draft, payload },
        payload,
        null,
        source.id,
      );
      await this.audit(tx, actor, org, entry, version, "rollback-drafted", {
        sourceId: id,
      });
      return version;
    });
  }

  async transition(
    actor: Principal,
    org: string,
    key: Key,
    id: string,
    action: Action,
    input: Decision,
  ) {
    return this.write(
      actor,
      org,
      key,
      action === "submit" ? "draft" : "govern",
      async (tx, entry) => {
        if (!entry) throw new NotFoundException();
        const version = await this.findVersion(tx, entry, id);
        requireRevision(input.expectedRevision, version.revision);
        const payload = verifiedPayload(entry, version);
        if (input.digest !== version.digest)
          return conflict(
            "The request does not match the stored version digest",
          );
        const now = new Date();
        let update: Prisma.ConfigurationVersionUpdateInput;
        let details: Prisma.InputJsonObject = {};
        switch (action) {
          case "submit":
            if (actor.userId !== version.makerId)
              throw new ForbiddenException("Only the maker can submit");
            if (version.state !== "DRAFT")
              return conflict("Only a draft can be submitted");
            await this.plan(tx, entry, version, now);
            update = { state: "SUBMITTED" };
            break;
          case "approve":
          case "reject":
            if (actor.userId === version.makerId)
              throw new ForbiddenException(
                "A different person must review this draft",
              );
            if (version.state !== "SUBMITTED")
              return conflict("Only a submitted version can be reviewed");
            if (action === "approve") await this.plan(tx, entry, version, now);
            update =
              action === "approve"
                ? {
                    state: "APPROVED",
                    reviewerId: actor.userId,
                    approvedDigest: version.digest,
                  }
                : { state: "REJECTED", reviewerId: actor.userId };
            break;
          case "publish": {
            if (
              version.state !== "APPROVED" ||
              version.approvedDigest !== version.digest
            )
              return conflict(
                "This exact version requires approval before publication",
              );
            if (
              actor.userId !== version.reviewerId ||
              actor.userId === version.makerId
            )
              throw new ForbiddenException(
                "Publication requires the current independent reviewer",
              );
            await this.preserveFormKeys(
              tx,
              entry,
              payload,
              version.rollbackSourceId,
            );
            const { start, replaced } = await this.plan(
              tx,
              entry,
              version,
              now,
            );
            await this.validateDependencies(
              tx,
              org,
              key,
              entry,
              payload,
              start,
              version.rollbackSourceId,
            );
            if (replaced) {
              await tx.configurationVersion.update({
                where: { id: replaced.id },
                data: {
                  stoppedAt: start,
                  stopAction: "replaced",
                  revision: { increment: 1 },
                },
              });
              await this.audit(
                tx,
                actor,
                org,
                entry,
                replaced,
                "replacement-scheduled",
                { effectiveAt: start.toISOString(), successorId: id },
              );
            }
            update = { state: "PUBLISHED", activatedFrom: start };
            details = {
              effectiveAt: start.toISOString(),
              expiresAt: version.expiresAt?.toISOString() ?? null,
              replacesVersionId: replaced?.id ?? null,
            };
            break;
          }
          case "retire":
          case "disable":
            if (
              version.state !== "PUBLISHED" ||
              !version.activatedFrom ||
              (version.stoppedAt && version.stoppedAt <= now) ||
              (version.expiresAt && version.expiresAt <= now) ||
              (action === "retire" && version.activatedFrom > now)
            )
              return conflict(
                "This publication is no longer eligible for that action",
              );
            update = { stoppedAt: now, stopAction: action };
            details = { effectiveAt: now.toISOString() };
            break;
        }
        await this.audit(
          tx,
          actor,
          org,
          entry,
          version,
          action,
          details,
          Object.hasOwn(configurationDecisionReasons, input.reason)
            ? input.reason
            : undefined,
        );
        return tx.configurationVersion.update({
          where: { id },
          data: { ...update, revision: { increment: 1 } },
        });
      },
    );
  }
}
