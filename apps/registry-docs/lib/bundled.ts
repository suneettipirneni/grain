import catalog from "./catalog.json" with { type: "json" };

// Keep build inputs, smoke checks and prerendered shells on the same release.
const signatures: Record<string, string[]> = {
  next: ["NextConfig"],
  react: ["export=", "useState"],
  "discord.js": ["Client"],
  "date-fns": ["format"],
};

const featured = Object.entries(signatures).map(([name, path]) => {
  const release = catalog.find((item) => item.name === name);
  if (!release) throw new Error(`Missing catalog release for ${name}`);
  return { name, version: release.version, path };
});

// The v10 workload is also used by the cold-generation benchmarks.
export const bundledReleases = [
  ...featured,
  // The CLI's npm cache alone exceeds a function's temporary storage.
  // Prisma exposes its declarations on a subpath without a root export.
  {
    name: "prisma",
    version: "8.0.0-rc.45",
    entryPoint: { path: "./config" },
    path: ["definePrismaConfig"],
  },
  {
    name: "discord-api-types",
    version: "0.38.62",
    entryPoint: { path: "./v10" },
    path: ["RESTPutAPIApplicationCommandsResult"],
  },
];
