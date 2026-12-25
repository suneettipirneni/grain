import { packageQuery } from "@graindoc/client/database";
import { useQuery } from "@graindoc/react/query";
import { Suspense } from "react";
import {
  GrainProvider, createGrainClient, useApiLookup, type GrainClient, useApiPackages, useApiPackage, useApiDeclaration,
  useApiSymbol, useApiNavigation, useApiRoute, useApiOverview, useApiReference,
  useApiReferenceSummaries, type GrainClientState, type PackageId, type ApiSymbolView,
} from "@graindoc/react";
import { createGrainServerClient } from "@graindoc/client/server";
import { ApiStream, loadApiQuery, createApiRenderer } from "@graindoc/react/stream";

const client = createGrainClient("https://example.com/api");
const path = ["Book", "title"] as const;
const server = createGrainServerClient("https://example.com/api");

const { openDeclaration, lookupDeclaration, subscribe, getRevision, ...legacy } = client;
const custom: GrainClient = legacy;

function Reader({ id }: { id: PackageId }) {
  const packages: readonly PackageId[] = useApiPackages();
  const entry = useApiNavigation(id, { path }).matches[0];
  const symbol = useApiSymbol(id, entry?.symbol?.id, (_, item) => item?.name);
  const view: ApiSymbolView | undefined = useApiDeclaration(id, path, {
    overload: 2, hrefFor: (ref, target) => target?.name ?? ref.url,
  });
  const match = useApiLookup(custom, id, path);
  if (match.status === "found") match.view.signature.text.toUpperCase();
  if (match.status === "ambiguous") match.matches.map(entry => entry.symbol.overload);
  useApiPackage(id);
  useApiOverview(id);
  useApiRoute(id, path);
  useApiReference(id, entry?.export.target);
  useApiReferenceSummaries(id, { path: ["Book"] });
  useApiPackages(client);
  useApiNavigation(client, id, { minimumRelease: "public" });
  useApiSymbol(client, id, symbol?.symbol.id);
  useApiDeclaration(server, id, path);
  // @ts-expect-error Overload numbers are numeric.
  useApiDeclaration(id, path, { overload: "two" });
  return <pre>{packages.length} {view?.signature.text} {view?.documentation.summary}</pre>;
}

export function Page({ id, initialState }: { id: PackageId; initialState: GrainClientState }) {
  return (
    <GrainProvider baseUrl="/api" initialState={initialState} fallback="Loading"
      errorFallback={({ retry }) => <button onClick={retry}>Retry</button>}>
      <Suspense fallback="Opening"><Reader id={id} /></Suspense>
    </GrainProvider>
  );
}

// @ts-expect-error A provider either owns a client or accepts one.
const invalid = <GrainProvider client={client} baseUrl="/api" />;
const renderer = createApiRenderer(async () => (text: string) => <code>{text}</code>);
const query = loadApiQuery(server, { package: "npm:sample@1", symbol: "target", renderer });
export const stream = <ApiStream query={query}>{(view, render) => render(view?.signature.text ?? "")}</ApiStream>;
const byPath = loadApiQuery(server, { package: "npm:sample@1", path, declaration: { overload: 1 }, renderer });
export const page = <ApiStream query={byPath}>{(view, render) => render(view?.documentation.summary ?? "")}</ApiStream>;
// @ts-expect-error Declaration queries need a path.
loadApiQuery(client, { package: "npm:sample@1", declaration: true });
// @ts-expect-error Choose either a symbol ID or a declaration.
loadApiQuery(client, { package: "npm:sample@1", symbol: "target", path, declaration: true });

const children = packageQuery("discord.js@14.28.1").declarations
  .where({ name: "Client" })
  .select({ children: { id: true, name: true } });

export function MemberList() {
  const owners = useQuery(children);
  return owners.flatMap(owner => owner.children.map(child => <li key={child.id}>{child.name}</li>));
}
