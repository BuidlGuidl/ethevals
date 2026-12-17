import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  output: "export",
  trailingSlash: true,
  turbopack: { root: import.meta.dirname },
  // THROWAWAY PROTOTYPE: enable the variant switcher on Vercel PR previews without leaking it into production.
  env: { NEXT_PUBLIC_PROTO_PREVIEW: process.env.VERCEL_ENV === "preview" ? "1" : "" },
};

export default config;
