import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Braces,
  CodeXml,
  FileCode2,
  FileJson,
  Files,
  FolderTree,
  Globe,
  Library,
  Link2,
  Network,
  Package,
  Server,
  type LucideIcon,
} from "lucide-react";

type Node = [LucideIcon, string, string, string];
type Flow = { rows: Node[][]; caption: string };

const flows = {
  architecture: {
    rows: [
      [
        [FileCode2, "TypeScript", ".d.ts", "/typescript"],
        [Boxes, "Rust", "rustdoc JSON", "/rust"],
        [CodeXml, "Python", ".py · .pyi", "/python"],
      ],
      [[Network, "Extract & link", "Graindoc core", "/linking"]],
      [[Braces, "API model", "packages · exports · symbols", "/model"]],
      [
        [BookOpen, "Static site", "HTML", "/markdown-site"],
        [Files, "Fragments", "JSON", "/fragments"],
        [FileCode2, "API report", "Markdown", "/review"],
      ],
    ],
    caption:
      "Each language has its own extractor. Once the declarations are linked, several tools can read the same model.",
  },
  release: {
    rows: [
      [
        [
          Link2,
          "Pinned bookmark",
          "build-100",
          "/releases#compare-two-snapshots",
        ],
        [
          Globe,
          "Latest after promotion",
          "current.json",
          "/shared-storage#test-a-version-change",
        ],
      ],
      [
        [Package, "build-100", "catalog 1.0.0", "/releases#check-the-old-link"],
        [
          Package,
          "build-110",
          "catalog 1.1.0",
          "/releases#verify-the-new-destination",
        ],
      ],
    ],
    caption:
      "Promotion changes the destination of the latest link. The old bookmark still reads the previous snapshot.",
  },
  fragments: {
    rows: [
      [[FileJson, "Manifest", "manifest.json", "/sample/manifest.json"]],
      [
        [
          FolderTree,
          "Package metadata",
          "exports · symbols",
          "/fragments#locate-the-package",
        ],
        [
          Library,
          "Compact index",
          "lookup tables",
          "/fragments#compare-the-index",
        ],
      ],
      [
        [
          Files,
          "Declaration chunk",
          "signature · documentation",
          "/fragments#read-the-chunk",
        ],
      ],
    ],
    caption:
      "Two ways to find the same chunk. Follow the metadata by hand or let the client use the compact index.",
  },
  chain: {
    rows: [
      [
        [
          Braces,
          "display",
          "TypeScript",
          "/demo/index.html#/docs/build-100/@shop~web/display",
        ],
      ],
      [
        [
          CodeXml,
          "normalize_title",
          "Python",
          "/demo/index.html#/docs/build-100/shop-tools/normalize_title",
        ],
      ],
      [
        [
          Boxes,
          "title_length",
          "Rust",
          "/demo/index.html#/docs/build-100/shop-core/title_length",
        ],
      ],
      [
        [
          BookOpen,
          "Book",
          "TypeScript",
          "/demo/index.html#/docs/build-100/@shop~catalog/Book",
        ],
      ],
    ],
    caption:
      "Open any declaration in the live bookshop. Each step follows a link in the previous declaration’s documentation.",
  },
  request: {
    rows: [
      [
        [
          Globe,
          "Browser",
          "findBook/2",
          "/vite-hono#give-every-declaration-a-url",
        ],
      ],
      [[Server, "Hono", "/api/grain/catalog", "/vite-hono#mount-the-backend"]],
      [[Files, "Catalog", ".grain/catalog", "/artifacts"]],
    ],
    caption:
      "The browser opens a document route. The app then requests JSON through Hono, which reads files from the catalog directory.",
  },
} satisfies Record<string, Flow>;

function Wires({ from, to }: { from: number; to: number }) {
  const count = Math.max(from, to);
  return (
    <svg aria-hidden="true" viewBox="0 0 300 30" preserveAspectRatio="none">
      {Array.from({ length: count }, (_, i) => {
        const x = from === 1 ? 150 : ((i + 0.5) * 300) / from;
        const end = to === 1 ? 150 : ((i + 0.5) * 300) / to;
        if (x === end) return <path key={i} d={`M${x} 0 V30`} />;
        const bend = Math.sign(end - x) * 6;
        return (
          <path
            key={i}
            d={`M${x} 0 V5 Q${x} 15 ${x + bend} 15 H${end - bend} Q${end} 15 ${end} 25 V30`}
          />
        );
      })}
    </svg>
  );
}

export function Diagram({ kind }: { kind: keyof typeof flows }) {
  const { rows, caption }: Flow = flows[kind];
  const linear = rows.every((row) => row.length === 1);
  return (
    <figure className="diagram not-prose">
      <div className={linear ? "flow linear" : "flow"}>
        {rows.map((row, i) => (
          <div className="stage" key={row[0][1]}>
            {i > 0 &&
              (linear ? (
                <ArrowRight size={18} aria-hidden />
              ) : (
                <Wires from={rows[i - 1].length} to={row.length} />
              ))}
            <div className="nodes">
              {row.map(([Icon, title, detail, href]) => {
                const label = (
                  <>
                    <Icon size={21} strokeWidth={1.7} aria-hidden />
                    <strong>{title}</strong>
                    <span>{detail}</span>
                  </>
                );
                if (href.startsWith("/demo/"))
                  return (
                    <a key={href} href={href} target="_blank" rel="noreferrer">
                      {label}
                    </a>
                  );
                return href.endsWith(".json") ? (
                  <a key={href} href={href}>
                    {label}
                  </a>
                ) : (
                  <Link prefetch={false} key={href} href={href}>
                    {label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
