import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteChrome } from "./components";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Coverlane | Insurance marketplace",
    template: "%s | Insurance marketplace",
  },
  description:
    "Explore insurance categories and preview published sample plans and requirements.",
  robots: { index: false, follow: false },
};

export default function Layout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-IN">
      <body>
        <SiteChrome>{children}</SiteChrome>
      </body>
    </html>
  );
}
