---
"@graindocs/client": minor
"@graindocs/react": minor
---

Open a declaration by public path with `client.openDeclaration` or `useApiDeclaration`. Narrow ambiguous results by overload, kind or entry point. Hosted hooks now use the nearest provider when the client is omitted. A URL-based provider manages Suspense, hydration and optional retry UI. Refreshing a client updates mounted readers. Existing explicit-client calls continue to work.

Use `client.lookupDeclaration` or `useApiLookup` to distinguish a missing package, a missing export and multiple candidates. Preload a public path with `loadApiQuery(client, { package, path, declaration: true })` for independent navigation and declaration streaming. Factory clients expose the new methods through `HostedGrainClient`. Custom clients can keep implementing `GrainClient`.
