import type { ReactNode } from "react";
import Link from "next/link";
import { Breadcrumb } from "../components";

export const metadata = { title: "Customer account" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="wrap page customer-page">
      <Breadcrumb items={[{ label: "Customer account", href: "/account" }]} />
      {children}
      <Link className="text-action customer-browse" href="/insurance">
        Browse insurance
      </Link>
    </div>
  );
}
