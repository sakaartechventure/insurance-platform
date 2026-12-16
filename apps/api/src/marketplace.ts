import {
  ConflictException,
  Controller,
  Get,
  Header,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
} from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type {
  MarketplaceCatalog,
  MarketplacePlan,
  MarketplacePreview,
  MarketplaceProduct,
  Placement,
} from "@insurance/contracts";
import type { Prisma } from "@insurance/database";
import {
  motorCategory,
  healthEntry,
  healthFormKey,
  type HealthEntry,
  motorFormKey,
  type MotorCategory,
} from "@insurance/contracts";
import { resourceId } from "@insurance/validation";
import { BusinessConfigurationModule } from "./business-configuration";
import { ConfigurationService } from "./configuration-service";
import { localFoundation } from "./document-storage";
import { customerQuestionnaire } from "./customer-questionnaire";
import { Database, ENVIRONMENT } from "./infrastructure";

const categorySelect = { code: true, name: true } as const;
const planSelect = {
  id: true,
  name: true,
  description: true,
  parentId: true,
} as const;
const emptyCatalog: MarketplaceCatalog = {
  brand: { label: null, accent: "slate" },
  notice: null,
  products: [],
};

@Injectable()
export class MarketplaceService {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ConfigurationService) private readonly config: ConfigurationService,
    @Inject(ENVIRONMENT) private readonly env: Environment,
  ) {}

  private read<T>(
    fallback: T,
    load: (tx: Prisma.TransactionClient, org: string, at: Date) => Promise<T>,
  ) {
    const code = this.env.MARKETPLACE_ORGANIZATION_CODE;
    if (!code || !localFoundation(this.env)) return Promise.resolve(fallback);
    return this.db.$transaction(
      async (tx) => {
        const org = await tx.organization.findFirst({
          where: { code, active: true },
          select: { id: true },
        });
        return org ? load(tx, org.id, new Date()) : fallback;
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  async products(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    id?: string,
  ): Promise<MarketplaceProduct[]> {
    // Catalog date fields are inclusive date-only values, consistent with Admin.
    const today = new Date(at.toISOString().slice(0, 10));
    const window = {
      effectiveDate: { lte: today },
      OR: [{ expiryDate: null }, { expiryDate: { gte: today } }],
    };
    const rows = await tx.insuranceProduct.findMany({
      where: {
        id,
        status: "PUBLISHED",
        ...window,
        insurer: {
          status: "ACTIVE",
          identifier: { in: this.env.MARKETPLACE_INSURER_IDENTIFIERS },
        },
        availability: {
          some: {
            channels: { path: ["b2c"], equals: true },
            partnership: {
              organizationId: org,
              status: "ACTIVE",
              ...window,
              channels: { path: ["b2c"], equals: true },
            },
          },
        },
      },
      select: {
        id: true,
        name: true,
        description: true,
        version: true,
        insurer: { select: { name: true } },
        category: {
          select: { ...categorySelect, parent: { select: categorySelect } },
        },
        plans: {
          where: { active: true },
          select: planSelect,
          orderBy: [{ name: "asc" }, { id: "asc" }],
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const requirements = await this.config.marketplaceRequirements(
      tx,
      org,
      rows.flatMap((product) => [
        product.id,
        ...product.plans.map((plan) => plan.id),
      ]),
      at,
    );
    const blocked = new Set(
      requirements
        .filter(({ rules }) => !rules.channels.includes("b2c"))
        .map(({ subject }) => subject),
    );
    return rows.flatMap((row) => {
      const basePlans = new Set(
        row.plans
          .filter((plan) => !plan.parentId && !blocked.has(plan.id))
          .map((plan) => plan.id),
      );
      if (blocked.has(row.id) || !basePlans.size) return [];
      const {
        insurer,
        category: { parent, ...category },
        plans,
        ...product
      } = row;
      return [
        {
          ...product,
          insurer: insurer.name,
          category,
          parentCategory: parent,
          plans: plans
            .filter(
              (plan) =>
                !blocked.has(plan.id) &&
                (!plan.parentId || basePlans.has(plan.parentId)),
            )
            .map(({ id, name, description }) => ({ id, name, description })),
        },
      ];
    });
  }

  catalog() {
    return this.read(emptyCatalog, async (tx, org, at) => {
      const { settings } = await this.config.resolve(tx, org, at);
      const privacy = await this.config.resolvePrivacy(tx, org, at);
      return {
        brand: { label: settings.displayLabel, accent: settings.accent },
        notice: privacy && { text: privacy.notice, version: privacy.id },
        products: await this.products(tx, org, at),
      };
    });
  }

  async detail(productId: string, planId?: string) {
    if (
      !resourceId.safeParse(productId).success ||
      (planId && !resourceId.safeParse(planId).success)
    )
      throw new NotFoundException();
    const result = await this.read<{
      product: MarketplaceProduct;
      plan: MarketplacePlan | null;
      preview: MarketplacePreview | null;
      draftAvailable: boolean;
    } | null>(null, async (tx, org, at) => {
      const [product] = await this.products(tx, org, at, productId);
      if (!product) return null;
      const plan = product.plans.find((plan) => plan.id === planId);
      if (planId && !plan) return null;
      return {
        product,
        plan: plan ?? null,
        preview: await this.preview(tx, org, at, product.id, plan?.id),
        draftAvailable: Boolean(
          plan &&
          this.env.CUSTOMER_BROWSER_ORIGIN &&
          this.env.CUSTOMER_DRAFT_FORM_KEY &&
          (await this.customerForm(tx, org, at, product.id, plan.id)),
        ),
      };
    });
    if (!result) throw new NotFoundException();
    return result;
  }

  private async publishedForm(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    productId: string,
    planId?: string,
  ) {
    const snapshot = await this.config.formSnapshot(tx, org, undefined, at);
    if (!snapshot) return null;
    const layers = await this.config.marketplaceRequirements(
      tx,
      org,
      [productId, ...(planId ? [planId] : [])],
      at,
    );
    if (!layers.length) return null;
    const ids = new Set(layers.map(({ id }) => id));
    const matches = snapshot.bundle.forms.filter(
      ({ retired, product }) =>
        !retired &&
        product?.channel === "b2c" &&
        product.versionIds.length === ids.size &&
        product.versionIds.every((id) => ids.has(id)),
    );
    if (
      matches.length !== 1 ||
      (planId && !layers.some(({ rules }) => rules.planId === planId))
    )
      return null;
    try {
      return {
        ...(await this.config.materializeForm(
          tx,
          org,
          snapshot.bundle,
          matches[0]!,
          at,
          "new",
        )),
        version: snapshot.version.id,
        requirements: [...ids].sort(),
      };
    } catch (error) {
      if (error instanceof ConflictException) return null;
      throw error;
    }
  }

  async customerForm(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    productId: string,
    planId: string,
    key = this.env.CUSTOMER_DRAFT_FORM_KEY,
  ) {
    const published = await this.publishedForm(tx, org, at, productId, planId);
    if (published?.form.key !== key || !published) return null;
    return customerQuestionnaire(published.bundle, published.form)
      ? published
      : null;
  }

  async motorSelections(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    requested?: MotorCategory,
  ) {
    const keys = (requested ? [requested] : motorCategory.options).map(
      motorFormKey,
    );
    return (await this.guidedSelections(tx, org, at, keys)).flatMap(
      (choice) => {
        const category = motorCategory.options.find(
          (value) => motorFormKey(value) === choice.form.form.key,
        );
        return category &&
          choice.form.bundle.fields
            .find(({ key }) => key === "motor_category")
            ?.options.some(({ key }) => key === category)
          ? [{ ...choice, category }]
          : [];
      },
    );
  }

  async healthSelection(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    entry?: HealthEntry,
  ) {
    const [choice] = await this.guidedSelections(tx, org, at, [healthFormKey]);
    if (!choice) return null;
    const options =
      choice.form.bundle.fields.find(({ key }) => key === "health_entry")
        ?.options ?? [];
    const entries = healthEntry.options.filter((entry) =>
      options.some(({ key }) => key === entry),
    );
    return entries.length && (!entry || entries.includes(entry))
      ? { ...choice, entries }
      : null;
  }

  healthAvailability() {
    return this.read<HealthEntry[]>([], async (tx, org, at) => {
      const notice = await this.config.resolvePrivacy(tx, org, at);
      return notice
        ? ((await this.healthSelection(tx, org, at))?.entries ?? [])
        : [];
    });
  }

  private async guidedSelections(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    keys: string[],
  ) {
    if (!this.env.CUSTOMER_BROWSER_ORIGIN) return [];
    const products = await this.products(tx, org, at);
    const snapshot = await this.config.formSnapshot(tx, org, undefined, at);
    if (!snapshot) return [];
    const selected = snapshot.bundle.forms.filter(
      ({ key, retired }) => !retired && keys.includes(key),
    );
    if (!selected.length) return [];
    const layers = await this.config.marketplaceRequirements(
      tx,
      org,
      products.flatMap((product) => [
        product.id,
        ...product.plans.map(({ id }) => id),
      ]),
      at,
    );
    const byVersion = new Map(layers.map((layer) => [layer.id, layer.rules]));
    const matches = await Promise.all(
      keys.map(async (formKey) => {
        const forms = selected.filter(({ key }) => key === formKey);
        if (forms.length !== 1) return null;
        const planLayers =
          forms[0]?.product?.versionIds.flatMap((id) => {
            const rules = byVersion.get(id);
            return rules?.planId ? [rules] : [];
          }) ?? [];
        if (
          !planLayers.length ||
          new Set(planLayers.map(({ planId }) => planId)).size !== 1
        )
          return null;
        const [rules] = planLayers;
        const product = products.find(({ id }) => id === rules?.productId);
        const plan = product?.plans.find(({ id }) => id === rules?.planId);
        if (!product || !plan) return null;
        const [form, catalog] = await Promise.all([
          this.customerForm(tx, org, at, product.id, plan.id, formKey),
          tx.productVersion.findUnique({
            where: {
              productId_version: {
                productId: product.id,
                version: product.version,
              },
            },
            select: { product: { select: { categoryId: true } } },
          }),
        ]);
        if (!form || !catalog) return null;
        return {
          product,
          plan,
          form,
          categoryId: catalog.product.categoryId,
        };
      }),
    );
    return matches.filter((match) => match !== null);
  }

  motorAvailability() {
    return this.read<MotorCategory[]>([], async (tx, org, at) => {
      const notice = await this.config.resolvePrivacy(tx, org, at);
      return notice
        ? (await this.motorSelections(tx, org, at)).map(
            ({ category }) => category,
          )
        : [];
    });
  }

  private async preview(
    tx: Prisma.TransactionClient,
    org: string,
    at: Date,
    productId: string,
    planId?: string,
  ): Promise<MarketplacePreview | null> {
    const published = await this.publishedForm(tx, org, at, productId, planId);
    if (!published) return null;
    const { bundle, form, documents, version, requirements } = published;
    const fields = new Map(
      bundle.fields
        .filter(
          (field) =>
            field.classification === "PUBLIC" &&
            field.read === "standard" &&
            !field.mask &&
            !field.retired,
        )
        .map((field) => [field.key, field]),
    );
    const questions = (placements: Placement[], conditionalGroup = false) =>
      placements.flatMap((placement) => {
        const field = fields.get(placement.field);
        if (!field) return [];
        return [
          {
            label: field.label,
            help: field.help,
            required: field.required,
            conditional:
              conditionalGroup ||
              Boolean(placement.visibleWhen || placement.requiredWhen),
          },
        ];
      });
    return {
      label: form.label,
      steps: [
        ...form.steps.map((step) => ({
          label: step.label,
          questions: questions(step.groups.flatMap((group) => group.fields)),
        })),
        ...(form.repeating ?? []).map((group) => ({
          label: group.label,
          questions: questions(group.fields, Boolean(group.visibleWhen)),
        })),
      ].filter((step) => step.questions.length),
      documents: documents.map(({ label, when }) => ({
        label,
        conditional: Boolean(when),
      })),
      versions: { form: version, requirements },
    };
  }
}

@Controller("v1/marketplace")
class MarketplaceController {
  constructor(
    @Inject(MarketplaceService) private readonly service: MarketplaceService,
  ) {}

  @Get("catalog")
  @Header("Cache-Control", "no-store")
  catalog() {
    return this.service.catalog();
  }

  @Get("health")
  @Header("Cache-Control", "no-store")
  health() {
    return this.service.healthAvailability();
  }

  @Get("motor")
  @Header("Cache-Control", "no-store")
  motor() {
    return this.service.motorAvailability();
  }

  @Get("products/:productId")
  @Header("Cache-Control", "no-store")
  product(@Param("productId") productId: string) {
    return this.service.detail(productId);
  }

  @Get("products/:productId/plans/:planId")
  @Header("Cache-Control", "no-store")
  plan(@Param("productId") productId: string, @Param("planId") planId: string) {
    return this.service.detail(productId, planId);
  }
}

@Module({
  imports: [BusinessConfigurationModule],
  controllers: [MarketplaceController],
  providers: [MarketplaceService],
  exports: [MarketplaceService],
})
export class MarketplaceModule {}
