import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CrmApp } from "./workspace";
import "./globals.css";

export const metadata: Metadata = {
  title: "Employee CRM",
  description: "Workspace for sales, operations, and support teams.",
};

export default function Layout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-IN">
      <body>
        <CrmApp />
        {children}
      </body>
    </html>
  );
}
