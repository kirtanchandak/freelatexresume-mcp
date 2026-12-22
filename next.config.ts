import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Cline SDK uses dynamic imports and a `react-server` export that points at a
  // browser bundle; keeping it in native Node resolution avoids both problems.
  serverExternalPackages: ["@cline/agents", "@cline/llms", "@cline/shared"],
};

export default nextConfig;
