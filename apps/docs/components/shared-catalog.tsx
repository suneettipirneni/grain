"use client";

import { NativeSelect } from "@grain/ui/components/native-select";
import { Suspense, useId, useState } from "react";
import { createApiHooks, GrainProvider } from "@graindocs/react";
import { catalog } from "../lib/grain.gen";

const { useApiDeclaration } = createApiHooks(catalog);

function Signature({ overload }: { overload: 1 | 2 }) {
  const view = useApiDeclaration("@example/catalog", "findBook", { overload });
  return (
    <pre>{view?.signature.text ?? "Declaration unavailable"}</pre>
  );
}

function Picker() {
  const field = useId();
  const [number, choose] = useState<1 | 2>(1);
  return (
    <div className="example not-prose">
      <div>
        <label htmlFor={field}>Find a book by</label>
        <NativeSelect
          id={field}
          size="sm"
          value={number}
          onChange={(event) => choose(event.target.value === "2" ? 2 : 1)}
        >
          <option value={1}>Catalog number</option>
          <option value={2}>ISBN</option>
        </NativeSelect>
      </div>
      <div aria-live="polite">
        <Suspense fallback={<p>Loading signature…</p>}>
          <Signature overload={number} />
        </Suspense>
      </div>
    </div>
  );
}

export function SharedCatalog() {
  return (
    <GrainProvider
      baseUrl="/sample"
      fallback={<p>Loading catalog…</p>}
      errorFallback={({ retry }) => (
        <p role="alert">
          Catalog unavailable. <button onClick={retry}>Try again</button>
        </p>
      )}
    >
      <Picker />
    </GrainProvider>
  );
}
