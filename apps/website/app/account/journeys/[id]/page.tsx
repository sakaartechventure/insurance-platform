import { notFound } from "next/navigation";
import { journeyId } from "../../customer-client";
import { Journey } from "../../journey-ui";

export default async function JourneyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!journeyId(id)) notFound();
  return <Journey id={id.toLowerCase()} />;
}
