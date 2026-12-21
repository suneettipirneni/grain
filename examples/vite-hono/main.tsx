import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  type LoaderFunctionArgs,
  RouterProvider,
  Link,
  NavLink,
  useParams,
  useLoaderData,
  redirect,
  isRouteErrorResponse,
  useRouteError,
} from "react-router";
import {
  type ApiDocNode,
  type GrainClient,
  createGrainClient,
  GrainProvider,
  useApiNavigation,
  useApiPackages,
  useApiSymbol,
} from "@graindoc/react";
import { createRouter, inventory, apiBase } from "./runtime.ts";
import "./style.css";

// One top-level export path per URL in these small, single-version datasets.
type PackageId = ReturnType<typeof useApiPackages>[number];
type PackageProps = { pkg: PackageId; release: string };

const languages: Record<string, string> = {
  npm: "TypeScript",
  pypi: "Python",
  cargo: "Rust",
};
const slug = (pkg: PackageId) => pkg.name.replace("/", "~");
const pathFor = (
  release: string,
  pkg: PackageId,
  name: string,
  overload?: number | string,
) =>
  `/docs/${release}/${slug(pkg)}/${encodeURIComponent(name)}` +
  (overload ? "/" + overload : "");
const home = (key: string) =>
  key === "catalog"
    ? "/docs/catalog/@example~catalog/findBook/1"
    : `/docs/${key}/@shop~web/display`;
const clients = new Map<string, GrainClient>();

async function load({ params, request }: LoaderFunctionArgs) {
  const response = await fetch(inventory, { signal: request.signal });
  if (!response.ok) throw new Error("Release list unavailable");
  const releases: string[] = await response.json();
  if (!releases.length) throw new Error("No datasets installed");
  const { release } = params;
  if (!release) throw redirect(home(releases[0]));
  if (!releases.includes(release)) throw new Response(null, { status: 404 });
  let client = clients.get(release);
  if (!client) {
    client = createGrainClient(apiBase + release);
    clients.set(release, client);
  }
  return { client, releases };
}

function Package({ pkg, release }: PackageProps) {
  const { children } = useApiNavigation(pkg);
  return (
    <section>
      <h2>
        {pkg.name} <small>{pkg.version}</small>
      </h2>
      {children.map(
        ({ symbol }) =>
          symbol && (
            <NavLink
              key={symbol.id}
              end
              to={pathFor(release, pkg, symbol.name, symbol.overload)}
            >
              <span aria-hidden="true">
                {symbol.kind === "function" ? "ƒ" : "T"}
              </span>
              {symbol.name}
              {symbol.overload ? " (" + symbol.overload + ")" : ""}
            </NavLink>
          ),
      )}
    </section>
  );
}

function Prose({ nodes }: { nodes: ApiDocNode[] }): React.ReactNode {
  return nodes.map((node, i) => {
    const label =
      node.text ?? (node.children && <Prose nodes={node.children} />);
    if (node.kind === "paragraph") return <p key={i}>{label}</p>;
    if (node.link?.href?.startsWith("/docs/"))
      return (
        <Link key={i} to={node.link.href}>
          {node.link.reference.path?.join(".") ?? node.link.href}
        </Link>
      );
    return <React.Fragment key={i}>{label}</React.Fragment>;
  });
}

function Declaration({
  packages,
  pkg,
  release,
}: PackageProps & { packages: readonly PackageId[] }) {
  const { name = "", overload } = useParams();
  const { matches } = useApiNavigation(pkg, { path: [name] });
  const entry = matches.find(
    ({ symbol }) =>
      symbol && String(symbol.overload ?? "") === (overload ?? ""),
  );
  const view = useApiSymbol(pkg, entry?.symbol?.id, (ref, symbol) => {
    const id = ref.package;
    const target = id
      ? packages.find(
          (p) =>
            p.name === id.name &&
            p.ecosystem === id.ecosystem &&
            (!id.version || p.version === id.version),
        )
      : pkg;
    if (target && ref.target && ref.path?.length === 1)
      return pathFor(release, target, ref.path[0], symbol?.overload);
  });
  if (!view) return <Missing />;
  const { symbol, signature, documentation } = view;
  const links = [
    ...new Map(
      [...documentation.links, ...signature.references].flatMap(
        ({ href, reference }) =>
          href?.startsWith("/docs/") ? [[href, reference] as const] : [],
      ),
    ).entries(),
  ];
  return (
    <article aria-live="polite">
      <div className="crumb">
        {pkg.name} <span>/</span> {pkg.version} <span>/</span> {symbol.kind}
      </div>
      <h1>
        {symbol.name}
        {symbol.overload && <small>Overload {symbol.overload}</small>}
      </h1>
      <Prose nodes={documentation.content} />
      <h2>Signature</h2>
      <div className="code">
        <div>{languages[pkg.ecosystem]}</div>
        <pre>
          {signature.excerpt.parts.map(({ text, targets }, i) => {
            const href = targets.length === 1 && targets[0].href;
            return href && href.startsWith("/docs/") ? (
              <Link key={i} to={href}>
                {text}
              </Link>
            ) : (
              text
            );
          })}
        </pre>
      </div>
      {links.length > 0 && (
        <>
          <h2>Referenced declarations</h2>
          {links.map(([href, reference]) => (
            <Link className="ref" key={href} to={href}>
              <b>{reference.path?.join(".") ?? href}</b>
              <span>{reference.package?.name ?? pkg.name}</span>
              <span aria-hidden="true">→</span>
            </Link>
          ))}
        </>
      )}
      <footer>{symbol.id}</footer>
    </article>
  );
}

function ReaderRoute() {
  const { client } = useLoaderData<typeof load>();
  return (
    <GrainProvider client={client} fallback={<p role="status">Loading packages…</p>}>
      <Reader />
    </GrainProvider>
  );
}

function Reader() {
  const { releases } = useLoaderData<typeof load>();
  const { release, packageName, name, overload } = useParams();
  const packages = useApiPackages();
  if (!release || !name) return <Missing />;
  const pkg = packages.find((p) => slug(p) === packageName);
  return (
    <>
      <header>
        <Link to="/">
          <span aria-hidden="true">◫</span> Bookshop
        </Link>
        <span>API reference</span>
        <nav aria-label="Snapshots">
          {releases.map((key) => (
            <Link
              key={key}
              aria-current={release === key ? "true" : undefined}
              to={
                pkg && release !== "catalog" && key !== "catalog"
                  ? pathFor(key, pkg, name, overload)
                  : home(key)
              }
            >
              {key}
            </Link>
          ))}
        </nav>
      </header>
      <main>
        <nav aria-label="Packages">
          {packages.map((p) => (
            <Suspense key={p.name} fallback={<p>Loading {p.name}…</p>}>
              <Package pkg={p} release={release} />
            </Suspense>
          ))}
        </nav>
        <Suspense
          key={release + packageName + name + overload}
          fallback={<p role="status">Loading signature…</p>}
        >
          {pkg ? (
            <Declaration {...{ packages, pkg, release }} />
          ) : (
            <Missing />
          )}
        </Suspense>
      </main>
    </>
  );
}

function Missing() {
  return (
    <article>
      <h1>Page unavailable</h1>
      <Link to="/">Open the first snapshot</Link>
    </article>
  );
}
function Failure() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <Missing />;
  return (
    <article role="alert">
      <h1>Could not load the reference</h1>
      <p>Check the API server and its release directories.</p>
      <a href={location.href}>Retry</a>
    </article>
  );
}
const router = createRouter(
  ["/", "/docs/:release/:packageName/:name/:overload?"].map((path) => ({
    path,
    loader: load,
    errorElement: <Failure />,
    hydrateFallbackElement: <p>Opening reference…</p>,
    element: <ReaderRoute />,
  })),
);
const root = document.getElementById("root");
if (!root) throw new Error("Missing app root");
createRoot(root).render(<RouterProvider router={router} />);
