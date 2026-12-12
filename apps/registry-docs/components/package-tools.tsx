import { DocsLink } from "./docs-link";
import type { EntryPoint } from "@graindocs/model";
import type { PackageKey, Details } from "../lib/types.ts";
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  GitBranch,
  Scale,
  SquareArrowOutUpRight,
} from "lucide-react";
import { packageHref } from "../lib/address.ts";
import { SavePackage, Remember } from "./library";
import { VersionPicker } from "./docs-controls";
import { PackageMark } from "./package-mark";

export function entryLabel(point?: EntryPoint) {
  const name = !point || point.path === "." ? "Root export" : point.path;
  return point?.conditions?.length
    ? name + " (" + point.conditions.join(", ") + ")"
    : name;
}

export function PackageTitle({ id }: { id: PackageKey }) {
  return (
    <div className="package-title">
      <PackageMark name={id.name} ecosystem={id.ecosystem} />
      <div className="package-identity">
        <h1>
          <DocsLink href={packageHref(id)}>
            {id.name.startsWith("@") ? (
              <>
                <span className="scope">{id.name.split("/")[0]}/</span>
                {id.name.split("/")[1]}
              </>
            ) : (
              id.name
            )}
          </DocsLink>
        </h1>
        <VersionPicker id={id} />
      </div>
    </div>
  );
}

export function PackageHeading({
  id,
  details,
  entryPoints = [],
  entryPoint,
  children,
}: {
  id: PackageKey;
  details: Details;
  entryPoints?: EntryPoint[];
  entryPoint?: EntryPoint;
  children?: React.ReactNode;
}) {
  const item = { ...id, description: details.description ?? "" };
  return (
    <header className="package-heading">
      <Remember item={item} />
      <PackageTitle id={id} />
      <div className="package-actions">
        <PackageActions {...{ id, details, entryPoints, entryPoint }} />
      </div>
      {children}
    </header>
  );
}

export function PackageActions({
  id,
  details,
  entryPoints,
  entryPoint,
}: {
  id: PackageKey;
  details: Details;
  entryPoints: EntryPoint[];
  entryPoint?: EntryPoint;
}) {
  const item = { ...id, description: details.description ?? "" };
  return (
    <>
      {entryPoints.length > 1 || entryPoint ? (
        <details className="entry-points">
          <summary
            className="secondary-button"
            aria-label={"Entry point: " + entryLabel(entryPoint)}
            title={entryLabel(entryPoint)}
          >
            <GitBranch aria-hidden="true" />
            <span>
              {entryLabel(entryPoint) === "Root export" ? (
                <>
                  Root<span className="root-suffix"> export</span>
                </>
              ) : (
                entryLabel(entryPoint)
              )}
            </span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <ul>
            {entryPoints.map((point, i) => (
              <li key={i}>
                <DocsLink href={packageHref(id, { entryPoint: point })}>
                  {entryLabel(point)}
                </DocsLink>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <DocsLink
        className="npm-link"
        href={
          id.ecosystem === "pypi"
            ? "https://pypi.org/project/" + id.name + "/" + id.version + "/"
            : id.ecosystem === "cargo"
              ? "https://crates.io/crates/" + id.name + "/" + id.version
              : "https://www.npmjs.com/package/" + id.name + "/v/" + id.version
        }
        target="_blank"
        rel="noreferrer"
      >
        {id.ecosystem === "pypi"
          ? "PyPI"
          : id.ecosystem === "cargo"
            ? "crates.io"
            : "npm"}{" "}
        <ArrowUpRight aria-hidden="true" />
      </DocsLink>
      <SavePackage item={item} />
    </>
  );
}

export function PackageLinks({
  details,
  types,
}: {
  details: Details;
  types?: PackageKey;
}) {
  return (
    <section className="package-links">
      <h2 className="rail-title">Package details</h2>
      {details.license && (
        <div>
          <Scale />
          {details.license}
        </div>
      )}
      {details.homepage && (
        <DocsLink href={details.homepage} rel="noreferrer" target="_blank">
          <BookOpen />
          Homepage
          <ArrowUpRight />
        </DocsLink>
      )}
      {details.repository && (
        <DocsLink href={details.repository} rel="noreferrer" target="_blank">
          <GitBranch />
          Repository
          <ArrowUpRight />
        </DocsLink>
      )}
      {types && (
        <DocsLink href={packageHref(types)}>
          <SquareArrowOutUpRight />
          {types.name}@{types.version}
          <ArrowUpRight />
        </DocsLink>
      )}
      {!details.license &&
        !details.homepage &&
        !details.repository &&
        !types && (
          <div>
            <BookOpen />
            Package metadata
          </div>
        )}
    </section>
  );
}
