import { DocsLink } from "../../../components/docs-link";
import type { PackageId } from "@graindocs/model";
import type { Query, Selection } from "../../../lib/types.ts";
import { ApiBoundary } from "@graindocs/react/stream";
import "@graindocs/react/stream.css";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, ArrowUpRight, FileQuestion } from "lucide-react";
import { registryOf, fromSegments, packageHref, selection } from "../../../lib/address.ts";
import { openRelease, RegistryError, releaseDetails, releaseFor } from "../../../lib/registry.ts";
import { prepareTypeScript } from "../../../lib/highlighting.ts";
import { ReferencePage } from "../../../components/reference-page";
import { ReferenceSkeleton } from "../../../components/reference-skeleton";
import { PackageHeading } from "../../../components/package-tools";
import { Install } from "../../../components/docs-controls";

type Props = { params: Promise<{ registry: string; segments: string[] }>; searchParams: Promise<Query> };
export const runtime = "nodejs";
export async function generateMetadata({ params, searchParams }: Props) {
  const { registry, segments } = await params;
  const id = fromSegments(segments, registryOf(registry) ?? "");
  const path = selection(await searchParams).path;
  const title = path.at(-1) === "export=" ? "Module export" : path.at(-1);
  return id ? { title: [title, id.name + "@" + id.version].filter(Boolean).join(" · ") } : {};
}

export default async function PackagePage({ params, searchParams }: Props) {
  const [{ registry, segments }, query] = await Promise.all([params, searchParams]);
  const requested = fromSegments(segments, registryOf(registry) ?? "");
  if (!requested) notFound();
  const selected = selection(query);
  return (
    <ApiBoundary
      transition
      key={packageHref(requested)}
      fallback={<ReferenceSkeleton id={requested} selected={selected} />}
    >
      <PackageRelease requested={requested} selected={selected} />
    </ApiBoundary>
  );
}

async function PackageRelease({ requested, selected }: { requested: PackageId; selected: Selection }) {
  let info;
  try {
    const id = await releaseFor(requested);
    if (id.version !== requested.version || id.name !== requested.name) redirect(packageHref(id, selected));
    info = releaseDetails(id);
    const prepare =
      id.ecosystem === "npm" && (selected.id || selected.path.length) ? prepareTypeScript : undefined;
    const [release, details] = await Promise.all([openRelease(id, selected.entryPoint, prepare), info]);
    return <ReferencePage release={release} selected={selected} details={details} />;
  } catch (error) {
    if (!(error instanceof RegistryError)) throw error;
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
