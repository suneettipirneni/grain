"use client";
import { useEffect, useState } from "react";
import { createGrainClient } from "@graindocs/client";
import { NativeSelect } from "@grain/ui/components/native-select";
import { Badge } from "@grain/ui/components/badge";

const examples = [
  [
    "findBook · number",
    "npm:@example/catalog@1.0.0",
    "findBook",
    1,
    "Catalog number",
    "A number works for an internal ID. Look for the overload that preserves the dashes in an ISBN.",
  ],
  [
    "findBook · string",
    "npm:@example/catalog@1.0.0",
    "findBook",
    2,
    "ISBN lookup",
    "A string keeps the printed ISBN intact. Both calls return a Book. Choose Book.title to see what you can display.",
  ],
  [
    "Book.title",
    "npm:@example/catalog@1.0.0",
    "Book.title",
    undefined,
    "Return value",
    "The title is a string. Which export would you use to trim the extra spaces around it?",
  ],
  [
    "normalize_title",
    "pypi:catalog-tools@1.0.0",
    "normalize_title",
    undefined,
    "Python helper",
    "normalize_title takes a str and returns a str. Notice the package changed to catalog-tools. The same reader can show both languages.",
  ],
] as const;

export function Example({ guided = false }: { guided?: boolean }) {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{
    signature: string;
    summary: string;
    selection?: number;
  }>();
  const [client, setClient] = useState<ReturnType<typeof createGrainClient>>();
  const [, id, path, overload, title, hint] = examples[index];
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
          selection: index,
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
  }, [client, id, path, overload, index]);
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
        {guided && result?.selection === index && (
          <p className="prompt">
            <strong>{title}. </strong>
            {hint}
          </p>
        )}
      </div>
    </section>
  );
}
