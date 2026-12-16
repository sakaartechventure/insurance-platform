import type { NextConfig } from "next";

const config: NextConfig = {
  distDir:
    process.env.COVERLANE_PREVIEW_BUILD === "003-e"
      ? ".next/marketplace-003-e"
      : ".next",
  poweredByHeader: false,
  transpilePackages: ["@insurance/ui"],
};

export default config;
