"use client";
import { useState } from "react";
import { GrainProvider, useApiDeclaration } from "@graindocs/react";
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

function Declaration({ index, guided }: { index: number; guided: boolean }) {
  const [, id, path, overload, title, hint] = examples[index];
  const view = useApiDeclaration(id, path.split("."), { overload });
  if (!view) return <p>Declaration unavailable</p>;
  return (
    <>
      <pre>
        <code>{view.signature.text}</code>
      </pre>
      <p>{view.documentation.summary.replaceAll("{@link Book}", "Book")}</p>
      {guided && (
        <p className="prompt">
          <strong>{title}. </strong>
          {hint}
        </p>
      )}
    </>
  );
}

export function Example({ guided = false }: { guided?: boolean }) {
  const [index, setIndex] = useState(0);
  const [, id] = examples[index];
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
        <GrainProvider
          baseUrl="/sample"
          fallback={<pre><code>Loading declaration…</code></pre>}
          errorFallback={({ retry }) => (
            <p role="alert">
              Sample unavailable. <button onClick={retry}>Try again</button>
            </p>
          )}
        >
          <Declaration index={index} guided={guided} />
        </GrainProvider>
      </div>
    </section>
  );
}
