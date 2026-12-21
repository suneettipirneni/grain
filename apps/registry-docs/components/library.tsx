"use client";
import { GrainMark } from "@grain/ui/components/grain-mark";
import { Button } from "@grain/ui/components/button";
import { DocsLink } from "./docs-link";
import type { LibrarySection, PackageItem, PackageKey } from "../lib/types.ts";

import { useClickAction, pendingProps } from "@grain/ui/hooks/use-action";
import { createContext, useContext, useEffect, useOptimistic, useState } from "react";
import { Bookmark, BookOpen, Moon, Sun, X } from "lucide-react";
import { SiteNavigation } from "./site-navigation";
import { PackageSearch } from "./package-search";
import { Dialog } from "@base-ui/react/dialog";
import { useRouter, usePathname } from "next/navigation";
import { address, docsRegistry, packageHref } from "../lib/address.ts";

const empty: Record<LibrarySection, PackageItem[]> = { saved: [], recent: [] };
const Library = createContext(empty);
export const useLibrary = () => useContext(Library);
const keyFor = (item: PackageKey) => packageHref(item);
const storageKey = "grain.library.v1";

function readLibrary() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    const valid = (list: PackageItem[]) =>
      list.filter(
        (item) =>
          item && address(item.name, item.version, item.ecosystem) && typeof item.description === "string",
      );
    return { saved: valid(data.saved), recent: valid(data.recent) };
  } catch {
    return empty;
  }
}
function save(item: PackageItem, section: LibrarySection, toggle = false) {
  const data = readLibrary();
  const other = data[section].filter((row) => keyFor(row) !== keyFor(item));
  const next = toggle && other.length < data[section].length ? other : [item, ...other];
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({ ...data, [section]: section === "recent" ? next.slice(0, 60) : next }),
    );
    window.dispatchEvent(new Event("grain-library"));
  } catch {
    window.dispatchEvent(new Event("grain-storage-error"));
  }
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [library, setLibrary] = useState(empty);
  const [error, setError] = useState(false);
  useEffect(() => {
    const refresh = () => {
      setLibrary(readLibrary());
      setError(false);
    };
    const failed = () => setError(true);
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("grain-library", refresh);
    window.addEventListener("grain-storage-error", failed);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("grain-library", refresh);
      window.removeEventListener("grain-storage-error", failed);
    };
  }, []);
  return (
    <Library.Provider value={library}>
      {children}
      {error && (
        <div role="alert" className="storage-error">
          Enable browser storage to save packages.<button onClick={() => setError(false)}>Dismiss</button>
        </div>
      )}
    </Library.Provider>
  );
}

export function SavePackage({ item }: { item: PackageItem }) {
  const confirmed = useLibrary().saved.some((p) => keyFor(p) === keyFor(item));
  const [saved, showSaved] = useOptimistic(confirmed);
  const click = useClickAction(() => {
    showSaved(!saved);
    save(item, "saved", true);
  });
  const label = (saved ? "Remove bookmark for " : "Bookmark ") + item.name + "@" + item.version;
  return (
    <button
      type="button"
      className="save-package"
      title={label}
      aria-label={label}
      aria-pressed={saved}
      onClick={click.onClick}
      {...pendingProps(click.pending)}
    >
      <Bookmark aria-hidden="true" fill={saved ? "currentColor" : "none"} />
    </button>
  );
}

export function Remember({ item }: { item: PackageItem }) {
  const { ecosystem, name, version, description } = item;
  useEffect(() => {
    save({ ecosystem, name, version, description }, "recent");
  }, [ecosystem, name, version, description]);
  return null;
}

export function SiteHeader() {
  const router = useRouter();
  const pathname = usePathname();
  const { recent } = useLibrary();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);
  const inDocs = docsRegistry(pathname);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || document.querySelector('[role="dialog"]:not([data-closed])')) return;
      const global = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (
        !global &&
        (event.key !== "/" ||
          (event.target instanceof Element && event.target.closest("input,textarea,[contenteditable]")))
      )
        return;
      event.preventDefault();
      if (global && inDocs) {
        document.querySelector<HTMLButtonElement>(".quick-search")?.click();
        return;
      }
      const field = global
        ? document.querySelector<HTMLInputElement>("#search")
        : document.querySelector<HTMLInputElement>('.symbol-rail input[name="q"], #search');
      if (!global && inDocs && field && !field.offsetWidth)
        document.querySelector<HTMLButtonElement>(".mobile-export-trigger")?.click();
      else if (field && pathname !== "/history" && pathname !== "/bookmarks") {
        field.focus();
        field.select();
      } else router.push("/#search");
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [inDocs, pathname]);
  function theme() {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setDark(!dark);
    try {
      localStorage.setItem("grain.theme", next);
    } catch {}
  }
  return (
    <header className={"site-header" + (inDocs ? " docs-header" : "")}>
      <div className="header-inner">
        <DocsLink href="/" className="wordmark">
          <GrainMark />
          Graindoc
        </DocsLink>
        {inDocs && <PackageSearch registry={inDocs} recent={recent} />}
        <SiteNavigation pathname={pathname} />
        <div className="header-tools">
          <Dialog.Root key={pathname}>
            <Dialog.Trigger className="guide-button" aria-label="How it works">
              <BookOpen aria-hidden="true" />
              <span>How it works</span>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Backdrop className="drawer-backdrop" />
              <Dialog.Popup className="guide">
                <div className="drawer-heading">
                  <Dialog.Title>Using Graindoc</Dialog.Title>
                  <Dialog.Close className="icon-button" aria-label="Close guide">
                    <X aria-hidden="true" />
                  </Dialog.Close>
                </div>
                <Dialog.Description>
                  Graindoc builds API documentation from TypeScript declarations, Rust documentation, and Python
                  source.
                </Dialog.Description>
                <h3>Search npm, Cargo or pip</h3>
                <p>
                  Search by keyword or open a specific release with a name like{" "}
                  <DocsLink href="/npm/zod/4.1.12">zod@4.1.12</DocsLink>. Choose Cargo for crates like serde
                  or pip for Python packages like requests==2.32.5.
                </p>
                <h3>Follow a type</h3>
                <p>
                  Press <kbd>/</kbd> to find a symbol. Hover or focus a dotted type link to preview its
                  declaration, then follow the link to read the full reference. Graindoc generates docs on
                  demand, so a new release can take a moment. Packages without a supported API artifact may
                  only have registry details.
                </p>
                <h3>Pick up where you left off</h3>
                <p>
                  Bookmarks and recently opened releases stay in this browser. Press <kbd>⌘ K</kbd> or{" "}
                  <kbd>Ctrl K</kbd> to search from anywhere.
                </p>
                <small>
                  <a href="https://github.com/microsoft/vscode-codicons">VS Code Codicons</a> by Microsoft ·{" "}
                  <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
                </small>
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
          <button
            type="button"
            className="theme-toggle"
            onClick={theme}
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </div>
    </header>
  );
}

export function ClearHistory() {
  return (
    <Button
      variant="outline"
      action={() => {
        try {
          localStorage.setItem(storageKey, JSON.stringify({ ...readLibrary(), recent: [] }));
          window.dispatchEvent(new Event("grain-library"));
        } catch {
          window.dispatchEvent(new Event("grain-storage-error"));
        }
      }}
    >
      Clear history
    </Button>
  );
}
