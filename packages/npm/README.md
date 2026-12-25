# @graindoc/npm

Generate Grain metadata and symbol chunks for a public npm release without installing it or executing its JavaScript.

## Browser worker

Install `@graindoc/npm` and `@graindoc/crawler`. This Vite example uses `worker.format = "es"` for dynamic compiler imports. Other bundlers can supply their own module worker that imports `@graindoc/npm/worker`.

```ts
import { createPackageView } from "@graindoc/crawler";
import { createNpmClient, resolveNpmRelease } from "@graindoc/npm";
import NpmWorker from "@graindoc/npm/worker?worker";

const client = createNpmClient(() => new NpmWorker());
const id = await resolveNpmRelease({ ecosystem: "npm", name: "discord.js", version: "latest" });
const { meta, chunks, message } = await client.generate(id);
if (!meta || !chunks) throw Error(message);
const view = createPackageView(meta, index => chunks[index]);
console.log(view.entryPoints());
```

Reuse one client across requests. The worker keeps the last source tree for subpaths, times out after 60 seconds per job and stops after three idle minutes. Call `client.stop()` to terminate it and reject pending jobs. The next request starts a fresh worker.

## Direct extraction

In Node 24 or a worker you manage, use the same API without a worker factory.

```ts
import { extractNpm } from "@graindoc/npm/extract";

const id = { ecosystem: "npm", name: "discord-api-types", version: "0.38.63" };
const result = await extractNpm(id, { path: "./v10" });
```

Both methods require an exact version. The optional second argument selects an entry path and export conditions, for example `{ path: ".", conditions: ["import"] }`. Results include package details and a dependency graph. Missing declarations or entries return a message. Download and integrity failures reject the request.

- `npmAddress(name, version)` validates a name and exact version or tag. `exactVersion` and `validEntry` check individual inputs. `resolveNpmRelease` resolves tags and returns pinned IDs unchanged. `npmDependencies(id, dependencies)` preserves exact dependency versions and uses `latest` for ranges.
- Downloads allow only the public npm registry and reject redirects. The reader checks supplied integrity and limits compressed archives to 32 MiB, unpacked data to 96 MiB and declaration text to 24 MiB.
- When a package ships no declarations, extraction looks for a matching `@types` release, preferring the same minor and then the same major. The model keeps the requested package identity.
- Extraction uses `@graindoc/wasm`. If it fails or returns no exports, a simplified TypeScript reader preserves public signatures. Check `meta.extensions.registry.simplified` to identify this fallback.
