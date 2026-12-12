import { createMDX } from "fumadocs-mdx/next";

export default createMDX()({
  transpilePackages: ["@grain/ui"],
  output: "export",
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
});
