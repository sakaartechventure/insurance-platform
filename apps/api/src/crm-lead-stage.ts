import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@insurance/database";
import type { CrmView } from "./crm-access";
import type { ConfigurationService } from "./configuration-service";
import { requireRevision } from "./edit-revision";

export async function advanceLead(
  config: ConfigurationService,
  { tx, ctx }: CrmView,
  row: Prisma.CrmWorkGetPayload<object>,
  input: { revision: number; stage: string; lostReason?: string },
) {
  requireRevision(input.revision, row.revision);
  if (row.kind !== "LEAD" || !row.stageVersionId)
    throw new NotFoundException("CRM record is unavailable");
  const pipeline = await config.resolveCrmPipeline(
    tx,
    ctx.org,
    row.stageVersionId,
  );
  const previous = pipeline?.stages.find(({ key }) => key === row.stage);
  const next = pipeline?.stages.find(({ key }) => key === input.stage);
  if (!next || !previous?.next.includes(next.key))
    throw new ConflictException("This lead stage transition is unavailable");
  if (
    next.lost
      ? !pipeline?.lostReasons.some(({ key }) => key === input.lostReason)
      : input.lostReason !== undefined
  )
    throw new BadRequestException(
      "Choose a configured lost reason for a lost stage only",
    );
  await tx.crmWork.update({
    where: { id: row.id },
    data: {
      stage: next.key,
      lostReason: next.lost ? input.lostReason : null,
      revision: { increment: 1 },
    },
  });
  return { from: previous.key, to: next.key, reason: input.lostReason ?? null };
}
