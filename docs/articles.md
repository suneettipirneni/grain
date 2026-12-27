# Load a declaration page

## Read one npm article

Install `@graindoc/npm` on the server. Create the reader once in a server-only module. With Node 24 and a writable working directory, the default store lives in `.grain/npm`.

```ts
import { npmPackage } from "@graindoc/npm/store";

const docs = npmPackage("discord.js@14.29.0");

export async function loadArticle(symbol: string) {
  return docs.getArticle(symbol);
}

const result = await loadArticle("Client.login");
if (result?.status === "found") {
  console.log(result.declaration.signature.text);
}
```

The first read resolves and imports the release. Concurrent reads share that work. A failed import can retry on the next read. Pass `{ entryPoint: "./v10" }` for a subpath such as `discord-api-types@0.38.62`. Keep package names and versions in trusted server configuration.

A route loader can return the result directly. Map `undefined` to the framework’s missing-page response. For `status === "ambiguous"`, show `choices` and pass the chosen ID with the path on the next request. A found article contains the declaration, projected member signatures and summaries, and public link targets. The application owns its URLs.

## Query a saved model

If your build already produced a model, import it once. This example reads the public [catalog](https://handbook.graindoc.dev/catalog.api.json) saved as `catalog.api.json`. Run it with Node 24 and `@graindoc/client`.

```ts
import { readFile } from "node:fs/promises";
import { sqlite } from "@graindoc/client/sqlite";
import { packageReader, packageView } from "@graindoc/client/helpers";

const db = await sqlite(":memory:");
try {
  await db.save(JSON.parse(await readFile("catalog.api.json", "utf8")));
  const books = packageReader(db, "npm:@example/catalog@1.0.0");
  const article = await books.getArticle({ path: ["findBook"], overload: 2 });
  if (article?.status === "found") console.log(article.declaration.signature.text);

  // Only a navigation UI needs the full list of paths.
  const index = await books.getPackageIndex();
  if (index) console.log(packageView(index, { article }).find("Book.title"));
} finally {
  db.close();
}
```

For a persistent database, save at build time and open the database on the server. Request `getPreviews(ids)` for up to 48 visible rows. Missing and inaccessible IDs retain their positions as null. AQL projections control which fields cross the loader boundary. Keep the database and its access policy on the server.
