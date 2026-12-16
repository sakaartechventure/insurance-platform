import Link from "next/link";
import { Dashboard, Heading } from "./account-ui";

export const dynamic = "force-dynamic";

export default function CustomerAccount() {
  if (process.env.CUSTOMER_BROWSER_ORIGIN) return <Dashboard />;
  return (
    <Heading title="Your insurance account">
      <p>
        Customer sign-in is available in the local synthetic Coverlane preview.
      </p>
      <Link className="button primary" href="/insurance">
        Explore insurance
      </Link>
    </Heading>
  );
}
