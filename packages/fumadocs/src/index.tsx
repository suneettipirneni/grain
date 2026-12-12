import { authoring } from "./authoring.js";
import { linkedParts, type RenderContext } from "./render.js";
export type { ApiSymbolProps, GrainMDXOptions } from "./authoring.js";
import { createHash } from "node:crypto";
import { Fragment, type ReactNode } from "react";
import { createCrawler, type Crawler, type ExportEntry } from "@graindocs/crawler";
import {
  packageCoordinate,
  safeSymbolLink,
  type Package,
  type Reference,
  type Release,
  type Symbol,
} from "@graindocs/model";
import type { MetaData, StaticSource } from "fumadocs-core/source";
import type { StructuredData } from "fumadocs-core/mdx-plugins";
import {
  Anchor,
  nodeText,
  Prose,
  safeDestination,
  type HrefFor,
  type LinkComponent,
} from "./content.js";

export interface GrainRenderOptions {
  /** Return the URL assigned by the host loader, including any locale or base path. */
  urlFor: (slugs: string[]) => string | undefined;
  /** Optionally map links into guides or external documentation. */
  resolveLink?: HrefFor;
  Link?: LinkComponent;
}

export interface GrainPageData {
  title: string;
  description?: string;
  toc: Array<{ title: string; url: string; depth: number }>;
  structuredData: () => StructuredData;
  body: (options: GrainRenderOptions) => ReactNode;
}

export interface GrainSourceOptions {
  /** Directory relative to the loader's content root. Defaults to "api". */
  prefix?: string;
  title?: string;
  minimumRelease?: Release;
}

export interface GrainSource extends StaticSource<{
  pageData: GrainPageData;
  metaData: MetaData;
}> {
  createComponents: ReturnType<typeof authoring>;
}

type Section = {
  id: string;
  title: string;
  text: () => string;
  render: (options: RenderContext) => ReactNode;
};
type PageTarget = { title: string; slugs: string[] };

function segment(label: string, id: string) {
  const stem = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  const suffix = createHash("sha256").update(id).digest("hex").slice(0, 16);
  return (stem || "item") + "-" + suffix;
}

function declarationSections(
  symbol: Symbol,
  crawler: Crawler,
  pkg: Package,
  minimumRelease: Release,
): Section[] {
  const sections: Section[] = [];
  const { signature, documentation } = symbol;
  if (signature.text)
    sections.push({
      id: "signature",
      title: "Signature",
      text: () => signature.text,
      render: (options) => (
        <pre>
          <code>
            {linkedParts(crawler.resolveSignature(signature), options)}
          </code>
        </pre>
      ),
    });
  if (
    documentation.content?.length ||
    documentation.markdown ||
    documentation.summary
  )
    sections.push({
      id: "documentation",
      title: "Documentation",
      text: () =>
        documentation.content?.length
          ? documentation.content.map(nodeText).join("\n")
          : documentation.markdown || documentation.summary,
      render: (options) => (
        <Prose
          docs={documentation}
          code={(text, language) =>
            linkedParts(
              crawler.resolveExcerpt(pkg.id, text, {
                language,
                minimumRelease,
              }),
              options,
            )
          }
          hrefFor={options.hrefFor}
          Link={options.Link}
        />
      ),
    });
  const generics = signature.generics ?? [];
  if (generics.length)
    sections.push({
      id: "generics",
      title: "Generic parameters",
      text: () => generics.map((param) => param.declaration).join("\n"),
      render: () => (
        <dl>
          {generics.map((param, i) => (
            <Fragment key={i}>
              <dt>
                <code>{param.declaration}</code>
              </dt>
              <dd>{param.kind}</dd>
            </Fragment>
          ))}
        </dl>
      ),
    });
  const heritage = signature.heritage ?? [];
  if (heritage.length)
    sections.push({
      id: "heritage",
      title: "Type relationships",
      text: () =>
        heritage.map((edge) => edge.kind + " " + edge.type.text).join("\n"),
      render: (options) => (
        <ul>
          {heritage.map((edge, i) => (
            <li key={i}>
              {edge.kind}{" "}
              <code>
                {linkedParts(crawler.resolveType(edge.type), options)}
              </code>
            </li>
          ))}
        </ul>
      ),
    });
  const params = signature.parameters ?? [];
  if (params.length)
    sections.push({
      id: "parameters",
      title: "Parameters",
      text: () => params.map((p) => p.name + " " + p.type_text).join("\n"),
      render: (options) => (
        <dl>
          {params.map((param, i) => (
            <Fragment key={i}>
              <dt>
                <code>{param.name}</code>
              </dt>
              <dd>
                <code>
                  {param.type
                    ? linkedParts(crawler.resolveType(param.type), options)
                    : param.type_text}
                </code>
                {param.default && (
                  <>
                    {" "}
                    = <code>{param.default.text}</code>
                  </>
                )}
              </dd>
            </Fragment>
          ))}
        </dl>
      ),
    });
  const result =
    signature.result_type ??
    (signature.result ? { text: signature.result } : undefined);
  if (result)
    sections.push({
      id: "returns",
      title: "Returns",
      text: () => result.text,
      render: (options) => (
        <code>{linkedParts(crawler.resolveType(result), options)}</code>
      ),
    });
  const inherited = symbol.inherited_members ?? [];
  if (inherited.length)
    sections.push(
      listSection(
        "inherited",
        "Inherited members",
        inherited.map((member) => ({
          title:
            member.signature?.text ??
            crawler.resolve(member.target)?.name ??
            member.target.path?.join(".") ??
            "Member",
          reference: member.target,
        })),
      ),
    );
  const source = symbol.source;
  if (source) {
    const location = source.file + ":" + source.start[0];
    sections.push({
      id: "source",
      title: "Source",
      text: () => location,
      render: ({ Link }) =>
        safeSymbolLink(source.url) ? (
          <Link href={source.url!}>{location}</Link>
        ) : (
          <code>{location}</code>
        ),
    });
  }
  return sections;
}

function listSection(
  id: string,
  title: string,
  items: Array<{ title: string; slugs?: string[]; reference?: Reference }>,
): Section {
  return {
    id,
    title,
    text: () => items.map((item) => item.title).join("\n"),
    render: ({ urlFor, Link, hrefFor }) => (
      <ul>
        {items.map((entry, i) => {
          const href = entry.slugs
            ? urlFor(entry.slugs)
            : entry.reference && hrefFor(entry.reference);
          return (
            <li key={i}>
              {href ? <Link href={href}>{entry.title}</Link> : entry.title}
            </li>
          );
        })}
      </ul>
    ),
  };
}

function exportTitle(entry: ExportEntry) {
  const point = entry.export.entry_point;
  const conditions = point?.conditions?.length
    ? " [" + point.conditions.join(", ") + "]"
    : "";
  const scope = point && point.path !== "." ? point.path + " · " : "";
  const path = entry.export.path.map((piece) =>
    piece === "export=" ? entry.symbol?.path[0] || "_" : piece,
  );
  const title =
    path.join(entry.package.language === "rust" ? "::" : ".") ||
    entry.symbol?.name ||
    entry.package.id.name;
  return (
    scope +
    title +
    conditions +
    (entry.symbol?.overload ? " (" + entry.symbol.overload + ")" : "")
  );
}

/** Build a server-side Fumadocs source from one linked Grain API model. */
export function createGrainSource(
  input: unknown,
  options: GrainSourceOptions = {},
): GrainSource {
  const prefix = (options.prefix ?? "api").split("/");
  if (!prefix.every((part) => /^[a-z0-9][a-z0-9_-]*$/i.test(part)))
    throw new TypeError(
      "Expected a relative Grain prefix such as reference/api",
    );
  const crawler = createCrawler(input);
  const files: GrainSource["files"] = [];
  const routes = new Map<string, PageTarget>();
  const packages = [...crawler.packages()];
  const packageRoutes = new Map<Package, PageTarget>();
  const exports = new Map<Package, ExportEntry[]>();
  const roots = new Map<Package, Symbol>();
  const visible = new Set<string>();
  const members = new Map<string, PageTarget[]>();
  const tier = { minimumRelease: options.minimumRelease ?? "public" };
  for (const pkg of packages) {
    const coordinate = packageCoordinate(pkg.id);
    packageRoutes.set(pkg, {
      title: pkg.id.name + "@" + pkg.id.version,
      slugs: [...prefix, segment(coordinate, coordinate)],
    });
    const entries = new Set<ExportEntry>();
    for (const entryPoint of crawler.entryPoints(pkg.id, tier)) {
      for (const entry of crawler.walk(pkg.id, { ...tier, entryPoint })) {
        entries.add(entry);
        if (entry.symbol) visible.add(entry.symbol.id);
      }
    }
    exports.set(pkg, [...entries]);
    const root = [...entries].find(
      (entry) =>
        !entry.export.path.length &&
        !entry.symbol?.path.length &&
        (!entry.export.entry_point || entry.export.entry_point.path === "."),
    )?.symbol;
    if (root && pkg.symbols.includes(root)) roots.set(pkg, root);
  }
  for (const pkg of packages) {
    const parent = packageRoutes.get(pkg)!;
    for (const symbol of pkg.symbols) {
      if (!visible.has(symbol.id)) continue;
      if (roots.get(pkg) === symbol) {
        routes.set(symbol.id, parent);
        continue;
      }
      const name =
        symbol.path.join(pkg.language === "rust" ? "::" : ".") || symbol.name;
      const title =
        name + (symbol.overload ? " (" + symbol.overload + ")" : "");
      const entry = {
        title,
        slugs: [...parent.slugs, segment(name, symbol.id)],
      };
      routes.set(symbol.id, entry);
      if (symbol.parent) {
        const siblings = members.get(symbol.parent) ?? [];
        siblings.push(entry);
        members.set(symbol.parent, siblings);
      }
    }
  }

  function makeRender({
    urlFor,
    resolveLink,
    Link = Anchor,
  }: GrainRenderOptions): RenderContext {
    const hrefFor: HrefFor = (reference) => {
      const local = reference.target && routes.get(reference.target);
      return (
        safeSymbolLink(resolveLink?.(reference)) ??
        safeSymbolLink(reference.link_url) ??
        (local ? urlFor(local.slugs) : undefined) ??
        safeDestination(reference.url)
      );
    };
    return { urlFor, hrefFor, Link, isPublished: id => routes.has(id) };
  }

  function addPage(
    target: PageTarget,
    sections: Section[],
    index = false,
    description?: string,
  ) {
    const path = target.slugs.join("/");
    if (index)
      files.push({
        type: "meta",
        path: path + "/meta.json",
        data: { title: target.title },
      });
    const data: GrainPageData = {
      title: target.title,
      description,
      toc: sections.map(({ id, title }) => ({
        title,
        depth: 2,
        url: "#" + id,
      })),
      structuredData: () => ({
        headings: sections.map(({ id, title }) => ({ id, content: title })),
        contents: sections.map((section) => ({
          heading: section.id,
          content: section.text(),
        })),
      }),
      body: (options) => {
        const render = makeRender(options);
        return sections.map((section) => (
          <section key={section.id}>
            <h2 id={section.id}>{section.title}</h2>
            {section.render(render)}
          </section>
        ));
      },
    };
    files.push({
      type: "page",
      path: path + (index ? "/index.mdx" : ".mdx"),
      slugs: target.slugs,
      data,
    });
  }

  addPage(
    { title: options.title ?? "API reference", slugs: prefix },
    [listSection("packages", "Packages", [...packageRoutes.values()])],
    true,
  );
  for (const pkg of packages) {
    const entries = exports.get(pkg)!;
    const root = roots.get(pkg);
    const list = entries
      .filter(
        (entry) => entry.export.path.length || !root || entry.symbol !== root,
      )
      .map((entry) => ({
        title: exportTitle(entry),
        reference: entry.export.target,
      }));
    const overview = root
      ? declarationSections(root, crawler, pkg, tier.minimumRelease)
      : [];
    overview.push(listSection("exports", "Exports", list));
    addPage(packageRoutes.get(pkg)!, overview, true);
    for (const symbol of pkg.symbols) {
      if (symbol === root) continue;
      const page = routes.get(symbol.id);
      if (!page) continue;
      const sections = declarationSections(
        symbol,
        crawler,
        pkg,
        tier.minimumRelease,
      );
      const children = members.get(symbol.id);
      if (children?.length)
        sections.push(listSection("members", "Members", children));
      addPage(page, sections, false, symbol.kind + " · " + pkg.id.name);
    }
  }
  return {
    files,
    createComponents: authoring(crawler, exports.values(), makeRender),
  };
}
