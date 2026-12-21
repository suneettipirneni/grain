import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// Only ship named snippets. A new explanatory code block must never silently
// become a starter file or select a path outside the staging directory.
const starters = {
  nextjs: {
    files: ["lib/grain.ts", "app/books/[overload]/page.tsx", "app/api/grain/[...artifact]/route.ts", "next.config.ts"],
    scripts: { dev: "graindoc && next dev", build: "graindoc && next build --webpack", start: "next start" },
    dependencies: { next: "16.5.3" },
    scaffold: {
      "app/layout.tsx": `import type { ReactNode } from "react";
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}`,
    },
  },
  "tanstack-start": {
    files: ["src/lib/grain.server.ts", "src/lib/get-book.ts", "src/routes/books/$overload.tsx", "src/routes/api/grain/$.ts"],
    scripts: { dev: "graindoc && vite", build: "graindoc && vite build", preview: "vite preview" },
    dependencies: { "@tanstack/react-router": "1.171.0", "@tanstack/react-start": "1.170.1" },
    devDependencies: { "@vitejs/plugin-react": "6.3.1", vite: "8.4.5" },
    scaffold: {
      "vite.config.ts": `import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ plugins: [tanstackStart(), react()] });`,
      "src/router.tsx": `import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
export function getRouter() {
  return createRouter({ routeTree });
}
declare module "@tanstack/react-router" {
  interface Register { router: ReturnType<typeof getRouter> }
}`,
      "src/routes/__root.tsx": `import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
export const Route = createRootRoute({
  component: () => (
    <html lang="en">
      <head><HeadContent /></head>
      <body><Outlet /><Scripts /></body>
    </html>
  ),
});`,
    },
  },
};

for (const [name, starter] of Object.entries(starters)) {
  const root = mkdtempSync(join(tmpdir(), "grain-guide-"));
  try {
    const source = readFileSync("content/docs/" + name + ".mdx", "utf8");
    const files = {
      ...starter.scaffold,
      "catalog.api.json": readFileSync("../../examples/fumadocs/catalog.api.json", "utf8").trimEnd(),
      "package.json": JSON.stringify({
        name: "grain-" + name, private: true, type: "module", scripts: starter.scripts,
        dependencies: {
          "@graindoc/client": "^0.2.0", "@graindoc/server": "^0.2.0",
          react: "^19.3.1", "react-dom": "^19.3.1", ...starter.dependencies,
        },
        devDependencies: {
          "@graindoc/cli": "^0.6.0", "@types/node": "^24", "@types/react": "^19",
          "@types/react-dom": "^19", typescript: "^7.1.2", ...starter.devDependencies,
        },
      }, null, 2),
      "tsconfig.json": JSON.stringify({ compilerOptions: {
        target: "ES2022", module: "ESNext", moduleResolution: "bundler", jsx: "react-jsx",
        strict: true, noEmit: true, skipLibCheck: true, types: ["node"],
      } }, null, 2),
    };
    for (const path of ["graindoc.json", ...starter.files]) {
      const parts = source.split(' title="' + path + '"\n');
      if (parts.length !== 2 || !parts[1].includes("\n```")) throw new Error("Expected one snippet for " + path);
      files[path] = parts[1].split("\n```")[0];
    }
    for (const [file, content] of Object.entries(files)) {
      const path = join(root, name, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content + "\n");
    }
    execFileSync("tar", ["-czf", resolve("public/" + name + ".tar.gz"), "-C", root, name],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
