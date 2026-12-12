import catalog from "./catalog.json" with { type: "json" };

// Keep build inputs, smoke checks and prerendered shells on the same release.
const signatures: Record<string, string[]> = {
  next: ["NextConfig"],
  react: ["export=", "useState"],
  "discord.js": ["Client"],
  "date-fns": ["format"],
};

export const bundledReleases = Object.entries(signatures).map(([name, path]) => {
  const release = catalog.find((item) => item.name === name);
  if (!release) throw new Error(`Missing catalog release for ${name}`);
  return { name, version: release.version, path };
});
