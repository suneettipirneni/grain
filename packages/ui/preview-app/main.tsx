/// <reference types="vite/client" />
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./preview.css";
import { Suspense, use, useDeferredValue, useEffect, useState, startTransition } from "react";
import { createRoot } from "react-dom/client";
import { Check, ChevronRight, Copy, Moon, Search, Sun, X } from "lucide-react";
import { GrainMark } from "@grain/ui/components/grain-mark";
import { Badge } from "@grain/ui/components/badge";
import { useOptimisticChoice } from "@grain/ui/hooks/use-action";
import { Button } from "@grain/ui/components/button";
import { LayerCard } from "@grain/ui/components/layer-card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@grain/ui/components/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@grain/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@grain/ui/components/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@grain/ui/components/input-group";
import { Switch } from "@grain/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@grain/ui/components/toggle-group";
import { TooltipProvider } from "@grain/ui/components/tooltip";

const sources = import.meta.glob<string>("../src/components/*.tsx", { query: "?raw", import: "default" });
const modules = Object.entries(sources)
  .map(([file, load]) => ({
    name: file.split("/").pop()!.replace(".tsx", ""),
    load,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

function SourceText({ source }: { source: Promise<string> }) {
  return <code>{use(source)}</code>;
}

function Source({ name, load }: (typeof modules)[number]) {
  const [source, setSource] = useState<Promise<string>>();
  const [copyLabel, setCopyLabel] = useState("Copy path");
  const path = "@grain/ui/components/" + name;
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      startTransition(() => setCopyLabel("Copied"));
    } catch {
      startTransition(() => setCopyLabel("Copy unavailable"));
    }
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        setCopyLabel("Copy path");
        if (open) setSource(load().catch(() => "Source unavailable. Reopen to retry."));
      }}
    >
      <DialogTrigger render={<Button variant="ghost" className="w-full justify-between" />}>
        {name}
        <ChevronRight data-icon="inline-end" />
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl max-h-[94dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription className="break-all select-all">{path}</DialogDescription>
        </DialogHeader>
        <pre
          tabIndex={0}
          aria-label="Component source"
          className="max-h-[55dvh] min-w-0 overflow-auto rounded-lg border bg-muted p-4 font-mono text-xs leading-5"
        >
          <Suspense fallback="Loading…">{source && <SourceText source={source} />}</Suspense>
        </pre>
        <Button variant="outline" className="justify-self-end" action={copy}>
          {copyLabel === "Copied" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
          {copyLabel}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

const palettes = {
  Content: ["primary", "foreground", "muted-foreground", "success", "warning", "destructive"],
  Surfaces: ["background", "card", "layer", "muted", "accent", "popover"],
  Controls: ["input", "border", "ring", "primary", "primary-hover", "accent-foreground"],
};

function Palette() {
  const [palette, setPalette] = useOptimisticChoice<keyof typeof palettes>("Content");
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(role: string) {
    const token = "var(--" + role + ")";
    try {
      await navigator.clipboard.writeText(token);
      startTransition(() => setFeedback("Copied " + token));
    } catch {
      startTransition(() => setFeedback("Copy unavailable"));
    }
  }

  return (
    <section aria-label="Semantic colors">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold tracking-tight">Semantic colors</h2>
          <p className="mt-1 text-sm text-muted-foreground" role="status">
            {feedback || "Select a color to copy its CSS variable."}
          </p>
        </div>
        <ToggleGroup
          aria-label="Color tokens"
          variant="joined"
          size="sm"
          value={[palette]}
          changeAction={([value]) => {
            if (!value || !Object.hasOwn(palettes, value)) return;
            setFeedback("");
            setPalette(value as keyof typeof palettes);
          }}
        >
          {Object.keys(palettes).map((name) => (
            <ToggleGroupItem key={name} value={name}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {palettes[palette].map((role) => (
          <Button
            variant="ghost"
            key={role}
            type="button"
            className="group h-auto min-w-0 flex-col gap-2 border-0 p-0 text-left font-normal hover:bg-transparent"
            aria-label={role + ", copy CSS variable"}
            action={() => copy(role)}
          >
            <span
              className="h-10 w-full rounded-lg border border-foreground/10 transition-shadow group-hover:ring-2 group-hover:ring-border group-hover:ring-offset-2 group-hover:ring-offset-background"
              style={{ backgroundColor: "var(--" + role + ")" }}
            />
            <span className="flex w-full items-center justify-between gap-1 text-xs text-muted-foreground">
              <code className="min-w-0 break-words">{role}</code>
              <Copy
                aria-hidden="true"
                className="size-3 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </span>
          </Button>
        ))}
      </div>
    </section>
  );
}

const releases = [
  { version: "2.5.0-rc.1", status: "Preview", variant: "default" },
  { version: "2.4.0", status: "Stable", variant: "success" },
  { version: "1.9.2", status: "Deprecated", variant: "warning" },
  { version: "1.0.0", status: "Removed", variant: "destructive" },
] as const;

function ReleaseBadges() {
  const [shape, setShape] = useOptimisticChoice<"rounded" | "pill">("pill");
  const [dot, setDot] = useOptimisticChoice<boolean>(true);
  return (
    <LayerCard
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 py-1.5">
          <ToggleGroup
            variant="joined"
            size="sm"
            aria-label="Badge shape"
            value={[shape]}
            changeAction={([value]) => {
              if (value === "rounded" || value === "pill") setShape(value);
            }}
          >
            <ToggleGroupItem value="pill">Pill</ToggleGroupItem>
            <ToggleGroupItem value="rounded">Rounded</ToggleGroupItem>
          </ToggleGroup>
          <Field orientation="horizontal" className="w-auto">
            <Switch id="dot" checked={dot} changeAction={setDot} />
            <FieldLabel htmlFor="dot">Status dot</FieldLabel>
          </Field>
        </div>
      }
    >
      <h2 className="font-semibold tracking-tight">Release badges</h2>
      <div className="mt-3 flex flex-col divide-y">
        {releases.map(({ version, status, variant }) => (
          <div key={version} className="flex flex-wrap items-center gap-2 py-2 text-sm first:pt-0 last:pb-0">
            <span className="font-medium">ui-kit</span>
            <Badge variant="version">v{version}</Badge>
            <Badge className="ml-auto" variant={variant} shape={shape} dot={dot}>
              {status}
            </Badge>
          </div>
        ))}
      </div>
    </LayerCard>
  );
}

function Preview() {
  const [dark, setDark] = useState(false);
  const [query, setQuery] = useState("");
  const [size, setSize] = useOptimisticChoice<"sm" | "default" | "lg">("default");
  const [disabled, setDisabled] = useOptimisticChoice<boolean>(false);
  const filter = useDeferredValue(query.trim().toLowerCase());
  const filtered = modules.filter(({ name }) => name.includes(filter));
  return (
    <TooltipProvider>
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-5 py-3">
          <GrainMark className="size-8 text-brand" />
          <span className="text-xl font-bold tracking-[-0.05em]">Graindoc UI</span>
          <ToggleGroup
            variant="segment"
            size="icon"
            spacing={1}
            className="ml-auto"
            aria-label="Theme"
            value={[dark ? "dark" : "light"]}
            changeAction={([theme]) => {
              if (!theme) return;
              document.documentElement.dataset.theme = theme;
              setDark(theme === "dark");
            }}
          >
            <ToggleGroupItem value="light" aria-label="Light mode">
              <Sun />
            </ToggleGroupItem>
            <ToggleGroupItem value="dark" aria-label="Dark mode">
              <Moon />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </header>
      <main className="mx-auto flex max-w-5xl flex-col gap-7 px-5 py-10">
        <div>
          <h1 className="text-page-title font-semibold tracking-[-0.04em]">Design system</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Explore {modules.length} React components, theme tokens, and interaction states.
          </p>
        </div>
        <Palette />
        <div className="grid items-stretch gap-5 md:grid-cols-2">
          <LayerCard
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3 py-1.5">
                <ToggleGroup
                  variant="joined"
                  size="sm"
                  aria-label="Button size"
                  value={[size]}
                  changeAction={([value]) => {
                    if (value === "sm" || value === "default" || value === "lg") setSize(value);
                  }}
                >
                  <ToggleGroupItem value="sm">Small</ToggleGroupItem>
                  <ToggleGroupItem value="default">Default</ToggleGroupItem>
                  <ToggleGroupItem value="lg">Large</ToggleGroupItem>
                </ToggleGroup>
                <Field orientation="horizontal" className="w-auto">
                  <Switch id="disabled" checked={disabled} changeAction={setDisabled} />
                  <FieldLabel htmlFor="disabled">Disabled</FieldLabel>
                </Field>
              </div>
            }
          >
            <h2 className="font-semibold tracking-tight">Actions</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Select a sample to cycle through button sizes.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {(["default", "outline", "secondary", "ghost", "destructive", "link"] as const).map(
                (variant) => (
                  <Button
                    key={variant}
                    disabled={disabled}
                    variant={variant}
                    size={size}
                    action={() => setSize(size === "sm" ? "default" : size === "default" ? "lg" : "sm")}
                  >
                    {variant === "default" ? "Primary" : variant[0].toUpperCase() + variant.slice(1)}
                  </Button>
                ),
              )}
            </div>
          </LayerCard>
          <ReleaseBadges />
        </div>
        <section aria-label="Component source">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="filter" className="text-base font-semibold tracking-tight">
                Component source{" "}
                <Badge variant="count" aria-hidden="true">
                  {filtered.length}
                </Badge>
              </FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  id="filter"
                  placeholder="Filter components…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton size="icon-xs" aria-label="Clear filter" onClick={() => setQuery("")}>
                      <X />
                    </InputGroupButton>
                  </InputGroupAddon>
                )}
              </InputGroup>
              <FieldDescription aria-live="polite">
                <span className="sr-only">{filtered.length} matching components. </span>
                Select a component to inspect its source and copy the import path.
              </FieldDescription>
            </Field>
          </FieldGroup>
          {filtered.length ? (
            <div className="mt-4 grid gap-x-5 gap-y-1 rounded-xl border bg-card p-2 shadow-control sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {filtered.map((item) => (
                <Source key={item.name} {...item} />
              ))}
            </div>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No matching components</EmptyTitle>
                <EmptyDescription>Try a shorter name.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </section>
      </main>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
