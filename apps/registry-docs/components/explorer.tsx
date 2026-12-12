"use client";
import { Badge } from "@grain/ui/components/badge";
import { Button } from "@grain/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@grain/ui/components/dropdown-menu";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@grain/ui/components/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@grain/ui/components/input-group";
import { SearchShortcut } from "./search-shortcut";
import { LayerCard } from "@grain/ui/components/layer-card";
import { Skeleton } from "@grain/ui/components/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@grain/ui/components/toggle-group";
import { useRouter } from "next/navigation";
import { DocsLink } from "./docs-link";
import type { LibrarySection, PackageItem } from "../lib/types.ts";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  Clock3,
  Download,
  LayoutGrid,
  List,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { packageHref, registries, type Registry } from "../lib/address.ts";
import { specifier, requestSearch } from "../lib/search.ts";
import { featured } from "../lib/featured.ts";
import { RegistryPicker } from "./registry-picker";
import { PackageMark, brand } from "./package-mark";
import { ClearHistory, SavePackage, useLibrary } from "./library";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const categories = ["All categories", "Frameworks", "UI", "Data", "Tooling", "Utilities"];
const titles = { saved: "Bookmarks", recent: "History" };

function Trend({ item }: { item: PackageItem }) {
  if (!item.trend?.length) return null;
  const trend = item.trend;
  const min = Math.min(...trend);
  const delta = Math.max(...trend) - min || 1;
  const points = trend.map((value, i) => [
    2 + i * (96 / (trend.length - 1 || 1)),
    25 - ((value - min) * 22) / delta,
  ]);
  const path = points.map(([x, y], i) => (i ? "L" : "M") + x + " " + y.toFixed(1)).join(" ");
  const id = "trend-" + (item.name + "-" + item.version).replace(/[^a-z0-9-]/gi, "-");
  return (
    <svg
      viewBox="0 0 100 32"
      className="trend"
      style={{ color: brand(item.name) }}
      aria-label={`Weekly downloads over 26 weeks, from ${compact.format(trend[0])} to ${compact.format(trend[trend.length - 1])}`}
      role="img"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".18" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + "V32H2Z"} fill={`url(#${id})`} />
      <path
        d={path}
        stroke="currentColor"
        fill="none"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PackageCard({ item, grid }: { item: PackageItem; grid: boolean }) {
  const snapshot =
    item.ecosystem && item.ecosystem !== "npm"
      ? undefined
      : featured.npm.find((p) => p.name === item.name && p.version === item.version);
  const { name, version } = item;
  const data = { ...snapshot, ...item };
  const description = data.description || snapshot?.description;
  const info = (
    <>
      <div className="card-main">
        <PackageMark name={name} ecosystem={item.ecosystem} />
        <div className="card-identity">
          <h3>
            <DocsLink className="open-docs" href={packageHref(item)}>
              {name}
            </DocsLink>
          </h3>
          <Badge variant="version" title={version}>
            {item.ecosystem === "cargo" ? "Cargo · " : item.ecosystem === "pypi" ? "pip · " : ""}
            {version === "latest" ? version : "v" + version}
          </Badge>
        </div>
      </div>
      <SavePackage
        item={{
          ecosystem: item.ecosystem,
          name,
          version,
          description: description || "",
          weekly: data.weekly,
        }}
      />
      <p>{description || "Open package documentation and explore public exports."}</p>
    </>
  );
  const stats = (
    <div className="card-meta">
      {typeof data.weekly === "number" && Number.isFinite(data.weekly) ? (
        <span
          className="downloads"
          title={
            data.weekly.toLocaleString("en-US") +
            " downloads" +
            (data.end ? " in the week ending " + data.end : " this week")
          }
        >
          <Download aria-hidden="true" />
          {compact.format(data.weekly)}
          <span>/ week</span>
        </span>
      ) : (
        <span className="view-docs">
          View docs <ArrowRight aria-hidden="true" />
        </span>
      )}
      {data.trend && <Trend item={data} />}
    </div>
  );
  return (
    <li className="package-card">
      {grid ? (
        <LayerCard footer={stats}>{info}</LayerCard>
      ) : (
        <>
          {info}
          {stats}
        </>
      )}
    </li>
  );
}

function CategoryFilter({ category, onSelect }: { category: string; onSelect: (value: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Filter by category, ${category}`}
        render={
          <Button className="categories" variant={category === categories[0] ? "outline" : "secondary"} />
        }
      >
        <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
        <span>{category}</span>
        <ChevronDown data-icon="inline-end" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={category} onValueChange={onSelect}>
          {categories.map((label) => (
            <DropdownMenuRadioItem key={label} value={label} closeOnClick>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function updateQuery(text: string, registry: Registry) {
  const url = new URL(location.href);
  url.search = "";
  if (registry !== "npm") url.searchParams.set("registry", registry);
  if (text) url.searchParams.set("q", text);
  history.replaceState(null, "", url);
}

export function Explorer({
  children,
  section,
  initial = "",
  initialRegistry = "npm",
  invalid = false,
}: {
  children?: React.ReactNode;
  section?: LibrarySection;
  initial?: string;
  initialRegistry?: Registry;
  invalid?: boolean;
}) {
  const router = useRouter();
  const library = useLibrary();
  const [registry, setRegistry] = useState(initialRegistry);
  const catalog = featured[registry];
  const label = registries[registry];
  const [value, setValue] = useState(initial);
  const [layout, setLayout] = useState("grid");
  const [category, setCategory] = useState(categories[0]);
  const nextPage = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<{
    query: string;
    items: PackageItem[];
    next: number;
    failed?: boolean;
    loading?: boolean;
  }>({ query: "", items: [], next: 0 });
  const [request, setRequest] = useState({ from: 0 });
  const input = useRef<HTMLInputElement>(null);
  const text = value.trim();
  const id = specifier(text, registry);
  const explicit = !!id && (text.lastIndexOf("@") > 0 || text.includes("=="));
  const query = id && explicit ? id.name : text;
  const loading = !section && !(explicit && id) && query && (results.query !== query || results.loading);
  useEffect(() => {
    try {
      if (localStorage.getItem("grain.view") === "list") setLayout("list");
    } catch {}
    if (location.hash === "#search") input.current?.focus();
  }, []);
  useEffect(() => {
    if (section || !query || (explicit && id)) return;
    const { from } = request;
    return requestSearch(
      query,
      from,
      ({ items, total, received }) => {
        setResults((old) => {
          const entries = from && old.query === query ? [...old.items, ...items] : items;
          return {
            query,
            items: [...new Map(entries.map((p) => [p.name, p])).values()],
            next: received && from + received < total ? from + received : 0,
          };
        });
      },
      () => {
        setResults((old) => ({
          query,
          items: from
            ? old.items
            : catalog.filter((p) =>
                (p.name + " " + p.description).toLowerCase().includes(query.toLowerCase()),
              ),
          failed: true,
          next: from,
        }));
      },
      registry,
    );
  }, [query, request, section, explicit, registry]);

  function change(next: string) {
    setValue(next);
    setRequest({ from: 0 });
    if (!section) updateQuery(next.trim(), registry);
  }
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !section &&
      id &&
      (explicit ||
        registry !== "npm" ||
        catalog.some((item) => item.name === text) ||
        items.some((item) => item.name === text) ||
        (!loading && (results.failed || !items.length)))
    ) {
      router.push(packageHref(id));
    } else if (text) {
      document.getElementById("browse-heading")?.focus();
    }
  }
  let items: PackageItem[] = section
    ? library[section].filter((item) => item.name.toLowerCase().includes(text.toLowerCase()))
    : !text
      ? catalog.filter((p) => category === categories[0] || category === p.category)
      : results.query === query
        ? results.items
        : [];
  if (!section && explicit && id)
    items = [
      {
        ...id,
        description:
          catalog.find((p) => p.name === id.name && p.version === id.version)?.description ||
          items.find((p) => p.name === id.name)?.description ||
          "Open documentation for this release.",
      },
    ];
  function choose(mode: string) {
    setLayout(mode);
    try {
      localStorage.setItem("grain.view", mode);
    } catch {}
  }
  const more = !section && !explicit && query && results.query === query && results.next && !results.failed;
  useEffect(() => {
    const element = nextPage.current;
    if (!element || loading || !more) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setResults((old) => ({ ...old, loading: true }));
        setRequest({ from: results.next });
      },
      { rootMargin: "250px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [more, loading, results.next, query]);
  const popularHeading =
    category === categories[0] ? "Popular packages" : category === "UI" ? "UI packages" : category;
  const PendingIcon = section === "saved" ? Bookmark : section ? Clock3 : Search;
  return (
    <main id="main" className={"explorer" + (section ? " personal" : "")}>
      <section className="hero">
        {children}
        <div className="hero-copy">
          <h1>{section ? titles[section] : "Explore packages"}</h1>
          <p>
            {section === "saved"
              ? "Your saved packages and versions, kept in this browser."
              : section
                ? "Revisit the package documentation you’ve opened in this browser."
                : "Find API docs, types, and dependencies on npm, crates.io, and PyPI."}
          </p>
          <div className="lookup-bar">
            <form onSubmit={submit} action="/open" className="lookup" role="search">
              <input type="hidden" name="registry" value={registry} />
              <InputGroup size="lg">
                <InputGroupAddon>
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  id="search"
                  aria-keyshortcuts={section ? undefined : "Meta+K Control+K"}
                  ref={input}
                  name="package"
                  type="search"
                  aria-label={section ? "Filter packages" : "Search " + label + " packages"}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={343}
                  placeholder={
                    section
                      ? "Filter packages…"
                      : registry === "cargo"
                        ? "Search crates.io…"
                        : registry === "pypi"
                          ? "Search PyPI by name…"
                          : "Search npm packages…"
                  }
                  value={value}
                  onChange={(e) => change(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      change("");
                      input.current?.blur();
                    }
                  }}
                />
                <InputGroupAddon align="inline-end">
                  {value ? (
                    <InputGroupButton
                      size="icon-sm"
                      type="button"
                      onClick={() => {
                        change("");
                        input.current?.focus();
                      }}
                      aria-label="Clear search"
                    >
                      <X />
                    </InputGroupButton>
                  ) : (
                    !section && <SearchShortcut />
                  )}
                  {!section && text && (
                    <Button type="submit" size="icon-sm" aria-label={"Search " + label}>
                      <ArrowRight aria-hidden="true" />
                    </Button>
                  )}
                </InputGroupAddon>
              </InputGroup>
            </form>
            {!section && (
              <RegistryPicker
                value={registry}
                onChange={(next) => {
                  if (next !== registry) {
                    setRegistry(next);
                    setCategory(categories[0]);
                    setRequest({ from: 0 });
                    setResults({ query: "", items: [], next: 0 });
                    updateQuery(text, next);
                  }
                  input.current?.focus();
                }}
              />
            )}
          </div>
          {invalid && !value && (
            <p role="alert" className="invalid">
              Use a package name with an optional version or tag.
            </p>
          )}
        </div>
      </section>
      <section className="browse" aria-labelledby="browse-heading">
        <div className="browse-bar">
          <h2 id="browse-heading" tabIndex={-1}>
            {section
              ? section === "recent"
                ? "Recently viewed"
                : "Saved packages"
              : text
                ? "Search results"
                : registry === "npm"
                  ? popularHeading
                  : "Featured packages"}
            {!text && !section && (
              <Badge variant="count" className="total">
                {items.length}
              </Badge>
            )}
          </h2>
          <div className="browse-actions">
            {!section && !text && registry === "npm" && (
              <CategoryFilter category={category} onSelect={setCategory} />
            )}
            {section === "recent" && library.recent.length > 0 && <ClearHistory />}
            <ToggleGroup
              aria-label="Display"
              variant="segment"
              size="icon"
              spacing={1}
              value={[layout]}
              onValueChange={([mode]) => {
                if (mode) choose(mode);
              }}
            >
              {(
                [
                  [LayoutGrid, "grid"],
                  [List, "list"],
                ] as const
              ).map(([Icon, mode]) => (
                <ToggleGroupItem
                  value={mode}
                  key={mode}
                  aria-label={mode === "grid" ? "Grid view" : "List view"}
                >
                  <Icon aria-hidden="true" />
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </div>
        <div role="status" className="visually-hidden">
          {loading ? "Searching " + label : items.length + " packages shown"}
        </div>
        {text && !explicit && results.failed && !loading && (
          <p className="notice">
            {label} search is unavailable.{" "}
            {results.next ? "Your results are still here." : "Showing matching featured packages."}{" "}
            <button onClick={() => setRequest({ from: results.next || 0 })}>Retry</button>
          </p>
        )}
        {text && !section && !loading && id && !items.some((p) => p.name === id.name) && (
          <DocsLink href={packageHref(id)} className="direct">
            Open {text} directly <ArrowRight />
          </DocsLink>
        )}
        {items.length ? (
          <>
            {layout === "list" && !section && !text && registry === "npm" && (
              <div className="list-head" aria-hidden="true">
                <span>Package</span>
                <span>Description</span>
                <span>
                  Weekly downloads <span>26-week trend</span>
                </span>
              </div>
            )}
            <ul className={"packages " + layout}>
              {items.map((item) => (
                <PackageCard item={item} grid={layout === "grid"} key={packageHref(item)} />
              ))}
            </ul>
          </>
        ) : loading ? (
          <div className={"packages " + layout} aria-hidden="true">
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="package-card" />
            ))}
          </div>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PendingIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {text ? "No matching packages" : section === "recent" ? "No history yet" : "No bookmarks yet"}
              </EmptyTitle>
              <EmptyDescription>
                {text
                  ? "Try another name or keyword."
                  : section === "recent"
                    ? "Packages you open will appear here."
                    : "Select the bookmark icon on a package to save it here."}
              </EmptyDescription>
            </EmptyHeader>
            {section && (
              <DocsLink href="/" className="direct">
                Explore packages <ArrowRight aria-hidden="true" />
              </DocsLink>
            )}
          </Empty>
        )}
        {Boolean(more) && <div ref={nextPage} aria-hidden="true" />}
      </section>
    </main>
  );
}
