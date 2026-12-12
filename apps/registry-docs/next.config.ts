const config = {
  cacheComponents: true,
  transpilePackages: ["@grain/ui"],
  serverExternalPackages: ["typescript"],
  outputFileTracingIncludes: {
    "/api/preview": ["./.grain-runtime/**/*"],
    "/\\[registry\\]/\\[...segments\\]": ["./.grain-runtime/**/*"],
  },
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
