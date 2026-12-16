import { notFound } from "next/navigation";
import { motorCategory, motorEntry } from "@insurance/contracts";
import { StartMotor } from "../journey-ui";

export default async function MotorStartPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; entry?: string }>;
}) {
  const params = await searchParams;
  const category = motorCategory.safeParse(params.category);
  const entry = motorEntry.safeParse(params.entry);
  if (!category.success || !entry.success) notFound();
  return <StartMotor category={category.data} entry={entry.data} />;
}
