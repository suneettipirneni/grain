import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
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
  createGrainClient,
  useApiNavigation,
  useApiPackages,
  useApiSymbol,
} from "@graindocs/react";
import { createRouter, inventory, apiBase } from "./runtime.js";
import "./style.css";

// One top-level export path per URL in these small, single-version datasets.
const languages = { npm: "TypeScript", pypi: "Python", cargo: "Rust" };
const slug = (pkg) => pkg.name.replace("/", "~");
const pathFor = (release, pkg, name, overload) =>
  `/docs/${release}/${slug(pkg)}/${encodeURIComponent(name)}` +
  (overload ? "/" + overload : "");
const home = (key) =>
  key === "catalog"
    ? "/docs/catalog/@example~catalog/findBook/1"
    : `/docs/${key}/@shop~web/display`;
const clients = new Map();

async function load({ params, request }) {
  const response = await fetch(inventory, { signal: request.signal });
  if (!response.ok) throw new Error("Release list unavailable");
  const releases = await response.json();
  if (!releases.length) throw new Error("No datasets installed");
  const { release } = params;
  if (!release) return redirect(home(releases[0]));
  if (!releases.includes(release)) throw new Response(null, { status: 404 });
  if (!clients.has(release))
    clients.set(release, createGrainClient(apiBase + release));
  return { client: clients.get(release), releases };
}

function Package({ client, pkg, release }) {
  const { children } = useApiNavigation(client, pkg);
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

function Prose({ nodes }) {
  return nodes.map((node, i) => {
    const label =
      node.text ?? (node.children && <Prose nodes={node.children} />);
    if (node.kind === "paragraph") return <p key={i}>{label}</p>;
    if (node.link?.href?.startsWith("/docs/"))
      return (
        <Link key={i} to={node.link.href}>
          {node.link.reference.path.join(".")}
        </Link>
      );
    return <React.Fragment key={i}>{label}</React.Fragment>;
  });
}

function Declaration({ client, packages, pkg, release }) {
  const { name, overload } = useParams();
  const { matches } = useApiNavigation(client, pkg, { path: [name] });
  const entry = matches.find(
    ({ symbol }) =>
      symbol && String(symbol.overload ?? "") === (overload ?? ""),
  );
  const view = useApiSymbol(client, pkg, entry?.symbol.id, (ref, symbol) => {
    const target = ref.package
      ? packages.find(
          (p) =>
            p.name === ref.package.name &&
            p.ecosystem === ref.package.ecosystem &&
            (!ref.package.version || p.version === ref.package.version),
        )
      : pkg;
    if (target && ref.target && ref.path.length === 1)
      return pathFor(release, target, ref.path[0], symbol?.overload);
  });
  if (!view) return <Missing />;
  const { symbol, signature, documentation } = view;
  const links = [
    ...new Map(
      [...documentation.links, ...signature.references]
        .filter((l) => l.href?.startsWith("/docs/"))
        .map((l) => [l.href, l]),
    ).values(),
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
          {links.map(({ reference, href }, i) => (
            <Link className="ref" key={i} to={href}>
              <b>{reference.path.join(".")}</b>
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

function Reader() {
  const { client, releases } = useLoaderData();
  const { release, packageName, name, overload } = useParams();
  const packages = useApiPackages(client);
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
              <Package client={client} pkg={p} release={release} />
            </Suspense>
          ))}
        </nav>
        <Suspense
          key={release + packageName + name + overload}
          fallback={<p role="status">Loading signature…</p>}
        >
          {pkg ? (
            <Declaration {...{ client, packages, pkg, release }} />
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
    element: (
      <Suspense fallback={<p role="status">Loading packages…</p>}>
        <Reader />
      </Suspense>
    ),
  })),
);
createRoot(document.getElementById("root")).render(
  <RouterProvider router={router} />,
);
