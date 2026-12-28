import { resolveDeclaration } from "../../../lib/declarations.ts";
import { loadAncestry } from "../../../lib/ancestry.ts";
import { after } from "next/server";
import { DocsLink } from "../../../components/docs-link";
import type { PackageId } from "@graindoc/model";
import type { Query, Selection } from "../../../lib/types.ts";
import { ApiBoundary } from "@graindoc/react/stream";
import "@graindoc/react/stream.css";
import { bundledReleases } from "../../../lib/bundled.ts";
import { cacheLife } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, ArrowUpRight, FileQuestion } from "lucide-react";
import { exactVersion, registryOf, fromSegments, packageHref, selection } from "../../../lib/address.ts";
import { openRelease, RegistryError, releaseDetails, releaseFor } from "../../../lib/registry.ts";
import { prepareTypeScript } from "../../../lib/highlighting.ts";
import { RegistryPage } from "../../registry";
import { ReferenceSkeleton } from "../../../components/reference-skeleton";
import { PackageHeading } from "../../../components/package-tools";
import { Install } from "../../../components/docs-controls";

type Props = { params: Promise<{ registry: string; segments: string[] }>; searchParams: Promise<Query> };

// Next builds other version shells on demand.
export function generateStaticParams() {
  return bundledReleases.map(({ name, version }) => ({ registry: "npm", segments: [name, version] }));
}

export async function generateMetadata({ params, searchParams }: Props) {
  const { registry, segments } = await params;
  const id = fromSegments(segments, registryOf(registry) ?? "");
  const path = selection(await searchParams).path;
  const title = path.at(-1) === "export=" ? "Module export" : path.at(-1);
  return id ? { title: [title, id.name + "@" + id.version].filter(Boolean).join(" · ") } : {};
}

export default async function PackagePage({ params, searchParams }: Props) {
  const { registry, segments } = await params;
  const requested = fromSegments(segments, registryOf(registry) ?? "");
  if (!requested) notFound();
  const pinned = exactVersion(requested.version, requested.ecosystem);
  return (
    <ApiBoundary
      transition
      key={packageHref(requested)}
      fallback={<ReferenceSkeleton id={pinned ? requested : undefined} />}
    >
      <SelectedRelease requested={requested} searchParams={searchParams} />
    </ApiBoundary>
  );
}

async function SelectedRelease({ requested, searchParams }: { requested: PackageId; searchParams: Promise<Query> }) {
  const selected = selection(await searchParams);
  if (!exactVersion(requested.version, requested.ecosystem) || selected.search)
    return renderRelease(requested, selected, false);
  return cachedRelease(requested, selected);
}

// Cache the rendered server component, never the crawler or a request object.
// The normalized selection includes entry conditions, overload, symbol ID and page.
async function cachedRelease(requested: PackageId, selected: Selection) {
  "use cache: remote";
  cacheLife("max");
  return renderRelease(requested, selected, true);
}

async function renderRelease(requested: PackageId, selected: Selection, cached: boolean) {
  let info;
  try {
    const id = await releaseFor(requested);
    if (id.version !== requested.version || id.name !== requested.name) redirect(packageHref(id, selected));
    info = releaseDetails(id);
    const prepare =
      id.ecosystem === "npm" && (selected.id || selected.path.length) ? prepareTypeScript : undefined;
    const [release, details] = await Promise.all([openRelease(id, selected.entryPoint, prepare, after), info]);
    // Only the index and the selected article cross the server boundary.
    const { view, graph } = release;
    const { summary } = resolveDeclaration(view, selected);
    const declaration = summary && await view.symbol(summary.id);
    const ancestry = declaration?.signature.heritage?.length ? await loadAncestry(view, declaration) : undefined;
    const article = declaration && { declaration, ancestry };
    return <RegistryPage meta={view.meta} {...{ graph, article, selected, details }} />;
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error;
    if (cached) cacheLife({ stale: 0, revalidate: 0, expire: 0 });
    const details = await info;
    if (details?.dependencies)
      return (
        <main id="main" className="reference">
          <PackageHeading id={requested} details={details} />
          <div className="registry-only">
            <h2>Package overview</h2>
            <p>{details.description}</p>
            <Install id={requested} />
            <aside className="docs-unavailable">
              <FileQuestion aria-hidden="true" />
              <div>
                <h3>API reference unavailable</h3>
                <p>{error.message}</p>
                <DocsLink href={packageHref(requested, selected)}>Try again</DocsLink>
              </div>
            </aside>
            {details.dependencies.length > 0 && (
              <>
                <h3>Dependencies</h3>
                <ul className="fallback-deps">
                  {details.dependencies.map((name) => (
                    <li key={name}>
                      <DocsLink href={packageHref({ ecosystem: requested.ecosystem, name, version: "latest" })}>
                        {name} <ArrowRight />
                      </DocsLink>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </main>
      );
    return (
      <main id="main" className="status-page">
        <FileQuestion />
        <h1>
          {requested.name}@{requested.version}
        </h1>
        <p className="intro">{error.message}</p>
        <DocsLink href={"/?registry=" + requested.ecosystem + "&q=" + encodeURIComponent(requested.name)}>
          Search for this package <ArrowUpRight />
        </DocsLink>
      </main>
    );
  }
}
