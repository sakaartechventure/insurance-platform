import { notFound } from "next/navigation";
import { healthEntry } from "@insurance/contracts";
import { StartHealth } from "../journey-ui";

export default async function HealthStartPage({
  searchParams,
}: {
  searchParams: Promise<{ entry?: string }>;
}) {
  const entry = healthEntry.safeParse((await searchParams).entry);
  if (!entry.success) notFound();
  return <StartHealth entry={entry.data} />;
}
