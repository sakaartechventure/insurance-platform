import { notFound } from "next/navigation";
import { journeyId } from "../customer-client";
import { StartJourney } from "../journey-ui";

export default async function StartPage({
  searchParams,
}: {
  searchParams: Promise<{ product?: string; plan?: string }>;
}) {
  const { product, plan } = await searchParams;
  if (!journeyId(product) || !journeyId(plan)) notFound();
  return (
    <StartJourney product={product.toLowerCase()} plan={plan.toLowerCase()} />
  );
}
