import { SignIn } from "../account-ui";
import { safeReturn } from "../customer-client";

export default async function CustomerSignIn({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <SignIn next={safeReturn(typeof next === "string" ? next : undefined)} />
  );
}
