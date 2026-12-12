"use client";
import { useEffect, useState } from "react";
import { createGrainClient } from "@graindocs/client";
import { NativeSelect } from "@grain/ui/components/native-select";
import { Badge } from "@grain/ui/components/badge";

const examples = [
  ["findBook · number", "npm:@example/catalog@1.0.0", "findBook", 1],
  ["findBook · string", "npm:@example/catalog@1.0.0", "findBook", 2],
  ["Book.title", "npm:@example/catalog@1.0.0", "Book.title", undefined],
  ["normalize_title", "pypi:catalog-tools@1.0.0", "normalize_title", undefined],
] as const;

export function Example() {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{
    signature: string;
    summary: string;
  }>();
  const [client, setClient] = useState<ReturnType<typeof createGrainClient>>();
  const [, id, path, overload] = examples[index];
  useEffect(() => setClient(createGrainClient("/sample")), []);
  useEffect(() => {
    if (!client) return;
    let active = true;
    async function load() {
      const pkg = await client!.openPackage(id);
      const entry = pkg
        ?.lookup(path.split("."))
        .find((item) => item.symbol?.overload === overload);
      const symbol = entry?.symbol && (await pkg?.symbol(entry.symbol.id));
      if (!symbol) throw new Error("Missing sample");
      if (active)
        setResult({
          signature: symbol.signature.text,
          summary: symbol.documentation.summary.replaceAll(
            "{@link Book}",
            "Book",
          ),
        });
    }
    setResult(undefined);
    load().catch(() => {
      if (active)
        setResult({
          signature: "Sample unavailable",
          summary: "Reload the page to retry.",
        });
    });
    return () => {
      active = false;
    };
  }, [client, id, path, overload]);
  return (
    <section className="example not-prose" aria-label="Live declaration reader">
      <div>
        <NativeSelect
          size="sm"
          aria-label="Choose an export"
          value={index}
          onChange={(e) => setIndex(Number(e.target.value))}
        >
          {examples.map(([name], i) => (
            <option key={name} value={i}>
              {name}
            </option>
          ))}
        </NativeSelect>
        <Badge variant="version">{id.split(":")[1]}</Badge>
      </div>
      <div aria-live="polite">
        <pre>
          <code>{result?.signature ?? "Loading declaration…"}</code>
        </pre>
        <p>{result?.summary}</p>
      </div>
    </section>
  );
}
