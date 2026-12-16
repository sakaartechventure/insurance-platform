import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  evaluateForm,
  formValues,
  groupValues,
  placements,
  type DynamicForm,
  type FormBundle,
} from "@insurance/contracts";
import type { CrmFormEdit } from "@insurance/validation";
import { ConfigurationService } from "./configuration-service";
import { canRead, canWrite, checkGroups } from "./household-answers";
import { parse } from "./validation";
import { checkAnswers } from "./synthetic-forms";
import type { Tx } from "./crm-access";

type FormRecord = {
  formKey: string | null;
  formVersionId: string | null;
  answers: unknown;
  groupAnswers: unknown;
};
type FormPin = { key: string; versionId: string };

export async function crmForm(
  config: ConfigurationService,
  tx: Tx,
  org: string,
  pin: FormPin,
  mode: "new" | "historical",
  source?: string,
  categoryId?: string | null,
) {
  const snapshot = await config.formSnapshot(
    tx,
    org,
    mode === "new" ? undefined : pin.versionId,
  );
  const form = snapshot?.bundle.forms.find(
    ({ key, retired }) => key === pin.key && !retired,
  );
  if (!snapshot || snapshot.version.id !== pin.versionId || !form)
    throw new ConflictException("The published form version is unavailable");
  if (mode === "new" && form.product) {
    const channel =
      source === "WEBSITE"
        ? "b2c"
        : source === "POSP"
          ? "posp"
          : "employeeAssisted";
    if (!source || channel !== form.product.channel)
      throw new BadRequestException("Select a form for this enquiry channel");
  }
  const materialized = await config.materializeForm(
    tx,
    org,
    snapshot.bundle,
    form,
    new Date(),
    mode,
  );
  if (mode === "new" && form.product && categoryId) {
    const versions = await tx.configurationVersion.findMany({
      where: { id: { in: form.product.versionIds } },
      select: { payload: true },
    });
    const productIds = [
      ...new Set(
        versions.map(
          ({ payload }) => (payload as { productId: string }).productId,
        ),
      ),
    ];
    if (
      productIds.length !== 1 ||
      !(await tx.insuranceProduct.findFirst({
        where: { id: productIds[0], categoryId },
      }))
    )
      throw new BadRequestException("Select a form for this enquiry category");
  }
  return materialized;
}

const empty = { answers: {}, groupAnswers: {} };

function validate(
  bundle: FormBundle,
  form: DynamicForm,
  previous: FormRecord | undefined,
  edit: CrmFormEdit | undefined,
  submit: boolean,
  allowed: Set<string>,
) {
  const stored = previous
    ? parse(formValues, previous.answers)
    : Object.fromEntries(
        evaluateForm(bundle, form, {}).flatMap(({ field }) =>
          field.defaultValue === undefined || !canWrite(field, allowed)
            ? []
            : [[field.key, field.defaultValue]],
        ),
      );
  const next = checkAnswers(
    bundle,
    form,
    stored,
    {
      values: edit?.values ?? {},
      clear: edit?.clear ?? [],
      submit,
    },
    allowed,
  );
  const groups = checkGroups(
    bundle,
    form,
    next.values,
    previous ? parse(groupValues, previous.groupAnswers) : {},
    edit?.groups,
    submit,
    allowed,
  );
  return {
    answers: next.values,
    groupAnswers: groups.groups,
    issues: [...next.issues, ...groups.issues],
  };
}

export async function saveCrmForm(
  config: ConfigurationService,
  tx: Tx,
  org: string,
  previous: FormRecord | undefined,
  pin: FormPin | undefined,
  edit: CrmFormEdit | undefined,
  submit: boolean,
  allowed: Set<string>,
  context?: { source: string; categoryId: string | null },
) {
  if (pin && previous?.formVersionId)
    throw new ConflictException("This record already has a pinned form");
  if (pin && context && !context.categoryId)
    throw new BadRequestException("Choose a category before attaching a form");
  const selected =
    pin ??
    (previous?.formKey && previous.formVersionId
      ? { key: previous.formKey, versionId: previous.formVersionId }
      : undefined);
  if (!selected) {
    if (edit) throw new BadRequestException("Select a published form first");
    return { formKey: null, formVersionId: null, ...empty };
  }
  const { bundle, form } = await crmForm(
    config,
    tx,
    org,
    selected,
    pin ? "new" : "historical",
    context?.source,
    context?.categoryId,
  );
  const { issues, ...answers } = validate(
    bundle,
    form,
    pin ? undefined : previous,
    edit,
    submit,
    allowed,
  );
  if (issues.length)
    throw new BadRequestException({
      message: issues.map(({ field, message }) =>
        field ? field + ": " + message : message,
      ),
    });
  return {
    formKey: selected.key,
    formVersionId: selected.versionId,
    ...answers,
  };
}

export async function isCrmFormComplete(
  config: ConfigurationService,
  tx: Tx,
  org: string,
  record: FormRecord,
) {
  if (!record.formKey || !record.formVersionId) return true;
  const { bundle, form } = await crmForm(
    config,
    tx,
    org,
    { key: record.formKey, versionId: record.formVersionId },
    "historical",
  );
  return (
    validate(
      bundle,
      form,
      record,
      undefined,
      true,
      new Set(["read.standard", "write.standard"]),
    ).issues.length === 0
  );
}

export async function projectCrmForm(
  config: ConfigurationService,
  tx: Tx,
  org: string,
  record: FormRecord,
  allowed: Set<string>,
) {
  if (!record.formKey || !record.formVersionId) return null;
  const { bundle, form, documents } = await crmForm(
    config,
    tx,
    org,
    { key: record.formKey, versionId: record.formVersionId },
    "historical",
  );
  const values = parse(formValues, record.answers);
  const groups = parse(groupValues, record.groupAnswers);
  const readable = bundle.fields.filter((field) => canRead(field, allowed));
  const keys = new Set(readable.map(({ key }) => key));
  const filter = (values: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => keys.has(key)));
  return {
    versionId: record.formVersionId,
    label: form.label,
    fields: readable,
    steps: placements(form).filter(({ field }) => keys.has(field)),
    repeating:
      form.repeating?.map((group) => ({
        ...group,
        fields: group.fields.filter(({ field }) => keys.has(field)),
      })) ?? [],
    writable: readable
      .filter((field) => canWrite(field, allowed))
      .map(({ key }) => key),
    values: filter(values),
    groups: Object.fromEntries(
      Object.entries(groups).map(([key, rows]) => [
        key,
        rows.map(({ rowId, values }) => ({ rowId, values: filter(values) })),
      ]),
    ),
    complete: !validate(bundle, form, record, undefined, true, allowed).issues
      .length,
    documents: documents.map(({ ...document }) => ({
      ...document,
      status: "PENDING",
    })),
  };
}
