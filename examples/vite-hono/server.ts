import { existsSync } from "node:fs";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createHonoHandler } from "@graindocs/server/hono";
import { createDirectorySource } from "@graindocs/server/node";

export function reader(root = ".grain") {
  const app = new Hono();
  const releases = ["catalog", "build-100", "build-110"].filter((key) =>
    existsSync(`${root}/${key}/manifest.json`),
  );
  app.get("/api/releases", (c) =>
    c.json(releases, 200, { "Cache-Control": "no-store" }),
  );
  for (const key of releases) {
    const basePath = "/api/grain/" + key;
    app.all(
      basePath + "/*",
      createHonoHandler({
        basePath,
        source: createDirectorySource(root + "/" + key),
      }),
    );
  }
  app.all("/api/*", (c) => c.json({ error: "Unknown artifact" }, 404));
  app.use("/assets/*", serveStatic({ root: "./dist" }));
  const shell = serveStatic({ path: "./dist/index.html" });
  app.get("/", shell);
  app.get("/docs/*", shell);
  return app;
}

if (import.meta.main) {
  const app = reader();
  serve(
    {
      fetch: app.fetch,
      hostname: process.env.HOST ?? "127.0.0.1",
      port: Number(process.env.PORT ?? 4101),
    },
    ({ port }) => console.log("Bookshop listening on port", port),
  );
}
