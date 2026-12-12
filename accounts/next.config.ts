import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Served at ix.timelesscommercial.com.au/accounts in production (see lib/base.ts).
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  // Self-contained server bundle (server.js + minimal node_modules) for the Azure zip deploy.
  output: "standalone",
};

export default nextConfig;
