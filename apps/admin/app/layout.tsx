import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./workspace.css";
import { Workspace } from "./workspace";

export const metadata: Metadata = {
  title: "Administration",
  description:
    "Workspace for managing organization settings, permissions, and integrations.",
};

export default function Layout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-IN">
      <body>
        <Workspace>{children}</Workspace>
      </body>
    </html>
  );
}
