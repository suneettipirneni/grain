import {
  isValidElement,
  type ReactNode,
  type ComponentType,
  type HTMLAttributes,
} from "react";
import type { Crawler, ExportEntry } from "@graindocs/crawler";
import {
  packageCoordinate,
  resolveExcerptReferences,
  type EntryPoint,
} from "@graindocs/model";
import { Prose } from "./content.js";
import type { GrainRenderOptions } from "./index.js";
import { linkCode } from "./code.js";
import { linkedParts, type RenderContext } from "./render.js";

export interface ApiSymbolProps {
  /** Public path, e.g. "Client.send", "Client::send" or ["Client", "send"]. */
  symbol: string | readonly string[];
  /** Package name, or exact coordinate when several versions are present. */
  package?: string;
  entryPoint?: string | EntryPoint;
  kind?: string;
  overload?: number;
}

export interface GrainMDXOptions extends GrainRenderOptions {
  defaultPackage?: string;
  /** Resolve ambiguous names or local aliases used in guide examples. */
  exampleSymbols?: Record<string, ApiSymbolProps>;
  /** The host site's existing MDX pre component, including highlighting and copy controls. */
  Pre?: ComponentType<HTMLAttributes<HTMLPreElement>>;
}

function matchesEntry(entry: ExportEntry, props: ApiSymbolProps, pkg?: string) {
  if (
    pkg &&
    pkg !== entry.package.id.name &&
    pkg !== packageCoordinate(entry.package.id)
  )
    return false;
  if (props.overload !== undefined && props.overload !== entry.symbol?.overload)
    return false;
  if (props.kind && props.kind !== entry.symbol?.kind) return false;
  const requested = props.entryPoint;
  if (!requested) return true;
  const point = entry.export.entry_point ?? { path: "." };
  if (typeof requested === "string") return point.path === requested;
  const conditions = new Set(point.conditions);
  return (
    point.path === requested.path &&
    (!requested.conditions ||
      (requested.conditions.length === conditions.size &&
        requested.conditions.every((c) => conditions.has(c))))
  );
}

export function authoring(
  crawler: Crawler,
  exports: Iterable<ExportEntry[]>,
  makeRender: (options: GrainRenderOptions) => RenderContext,
) {
  // Construct this only when a guide uses a component. All guides share the index.
  let paths: Map<string, ExportEntry[]> | undefined;
  function index() {
    if (paths) return paths;
    paths = new Map();
    for (const entries of exports)
      for (const entry of entries) {
        if (!entry.symbol) continue;
        const key = JSON.stringify(entry.export.path);
        const group = paths.get(key) ?? [];
        group.push(entry);
        paths.set(key, group);
      }
    return paths;
  }

  return (options: GrainMDXOptions) => {
    const context = makeRender(options);
    const { Link, hrefFor } = context;
    function resolve(props: ApiSymbolProps) {
      const path =
        typeof props.symbol === "string"
          ? props.symbol.split(/::|\./)
          : props.symbol;
      const candidates = index().get(JSON.stringify(path)) ?? [];
      const pkg = props.package ?? options.defaultPackage;
      const matches = new Map(
        candidates
          .filter((entry) => matchesEntry(entry, props, pkg))
          .map((entry) => [entry.symbol!.id, entry.symbol!]),
      );
      const label =
        typeof props.symbol === "string"
          ? props.symbol
          : props.symbol.join(".");
      if (matches.size !== 1) {
        const detail = matches.size ? "Ambiguous" : "Unknown";
        const choices = candidates.map(
          (entry) =>
            packageCoordinate(entry.package.id) +
            " · " +
            (entry.export.entry_point?.path ?? ".") +
            " · " +
            entry.symbol!.kind +
            (entry.symbol!.overload
              ? " · overload " + entry.symbol!.overload
              : ""),
        );
        throw new Error(
          detail +
            ' Grain export "' +
            label +
            '"' +
            (pkg ? " in " + pkg : "") +
            (choices.length
              ? ". Available declarations: " + [...new Set(choices)].join("; ")
              : ""),
        );
      }
      return { symbol: matches.values().next().value!, label };
    }
    function example(
      children: ReactNode,
      language?: string,
      pkg = options.defaultPackage,
      bindings = options.exampleSymbols,
    ) {
      return linkCode(
        children,
        (text) =>
          crawler.resolveType(
            resolveExcerptReferences(
              text,
              (token) => {
                if (bindings && Object.hasOwn(bindings, token.spelling)) {
                  return [
                    {
                      target: resolve({
                        package: pkg,
                        ...bindings[token.spelling],
                      }).symbol.id,
                    },
                  ];
                }
                const group = index().get(JSON.stringify(token.path)) ?? [];
                const matches = group.filter((entry) =>
                  matchesEntry(entry, { symbol: token.path }, pkg),
                );
                return [
                  ...new Set(matches.map((entry) => entry.symbol!.id)),
                ].map((target) => ({ target }));
              },
              { language },
            ),
          ),
        context,
      );
    }
    return {
      pre({
        children,
        ...props
      }: HTMLAttributes<HTMLPreElement> & {
        lang?: string;
        "data-language"?: string;
      }) {
        const Pre = options.Pre ?? "pre";
        const codeClass = isValidElement<{ className?: string }>(children)
          ? children.props.className
          : undefined;
        const language =
          props["data-language"] ??
          props.lang ??
          codeClass?.match(/(?:^|\s)language-([^\s]+)/)?.[1];
        return <Pre {...props}>{example(children, language)}</Pre>;
      },
      ApiExample({
        code,
        language,
        package: pkg,
        symbols,
      }: {
        code: string;
        language?: string;
        package?: string;
        symbols?: Record<string, ApiSymbolProps>;
      }) {
        return (
          <pre>
            <code>{example(code, language, pkg, symbols)}</code>
          </pre>
        );
      },
      ApiLink(props: ApiSymbolProps & { children?: ReactNode }) {
        const { symbol, label } = resolve(props);
        const href = hrefFor({ target: symbol.id });
        if (!href) throw new Error("No Fumadocs URL for Grain export " + label);
        return (
          <Link href={href}>{props.children ?? <code>{label}</code>}</Link>
        );
      },
      ApiSignature(props: ApiSymbolProps) {
        const { symbol } = resolve(props);
        return (
          <pre>
            <code>
              {linkedParts(crawler.resolveSignature(symbol.signature), context)}
            </code>
          </pre>
        );
      },
      ApiSummary(props: ApiSymbolProps) {
        const {
          symbol: { documentation },
        } = resolve(props);
        const first = documentation.content?.[0];
        if (!documentation.summary && first?.kind !== "paragraph") return null;
        return (
          <Prose
            docs={{
              summary: documentation.summary,
              markdown: documentation.summary,
              content: first?.kind === "paragraph" ? [first] : undefined,
            }}
            hrefFor={hrefFor}
            Link={Link}
          />
        );
      },
    };
  };
}
