import { notFound } from "next/navigation";
import { parseCrmRoute } from "../crm-api";

export default async function CrmPage({
  params,
}: {
  params: Promise<{ section: string[] }>;
}) {
  if (!parseCrmRoute((await params).section)) notFound();
  return null;
}
