// Keep the home page immediately usable even if the registry is unavailable.
// Refresh with "node scripts/catalog.ts" in the registry-docs workspace.
import { writeFile } from "node:fs/promises";
import { exactVersion } from "../lib/address.ts";

const packages = [
  ["react", "UI", "Build user interfaces with composable components."],
  ["typescript", "Tooling", "JavaScript with syntax for types."],
  ["zod", "Data", "TypeScript-first schema validation with static type inference."],
  ["next", "Frameworks", "The React framework for building full-stack web applications."],
  ["vite", "Tooling", "Fast development server and build tool for the web."],
  ["tailwindcss", "UI", "A utility-first CSS framework for building custom interfaces."],
  ["vue", "Frameworks", "A progressive framework for building web interfaces."],
  ["axios", "Data", "Promise-based HTTP client for browsers and Node.js."],
  ["lodash", "Utilities", "Modular utilities for working with arrays, objects, and strings."],
  ["express", "Frameworks", "A minimal, flexible web framework for Node.js."],
  ["prettier", "Tooling", "An opinionated formatter for code and markup."],
  ["date-fns", "Utilities", "Modern date and time utilities for JavaScript."],
  ["svelte", "Frameworks", "A compiler for building reactive user interfaces."],
  ["lucide-react", "UI", "Customizable SVG icons for React applications."],
  ["eslint", "Tooling", "Find and fix problems in JavaScript code."],
  ["rxjs", "Data", "Compose asynchronous and event-based programs with observables."],
  ["discord.js", "Utilities", "Build Discord bots and interact with the Discord API."],
  ["@tanstack/react-query", "Data", "Fetch, cache, and synchronize server state in React."],
];
async function json(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(url + ": " + response.status);
  return response.json();
}
const results = [];
for (const [name, category, description] of packages) {
  const encoded = encodeURIComponent(name);
  const [release, history] = await Promise.all([
    json("https://registry.npmjs.org/" + encoded + "/latest"),
    json("https://api.npmjs.org/downloads/range/last-year/" + encoded),
  ]);
  if (
    release.name !== name ||
    !exactVersion(release.version) ||
    history.package !== name ||
    history.downloads.length < 182
  )
    throw new Error("Incomplete data for " + name);
  const days: { downloads: number }[] = history.downloads.slice(-182);
  const trend = Array.from({ length: 26 }, (_, i) =>
    days.slice(i * 7, i * 7 + 7).reduce((sum, day) => sum + day.downloads, 0),
  );
  results.push({
    name,
    version: release.version,
    description,
    category,
    weekly: trend.at(-1),
    trend,
    end: history.end,
  });
  console.log(name, release.version, trend.at(-1));
}
await writeFile(new URL("../lib/catalog.json", import.meta.url), JSON.stringify(results, null, 2) + "\n");
