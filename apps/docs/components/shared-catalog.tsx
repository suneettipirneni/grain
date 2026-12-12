"use client";

import { NativeSelect } from "@grain/ui/components/native-select";
import { Suspense, useEffect, useId, useState } from "react";
import {
  createGrainClient,
  GrainProvider,
  useApiNavigation,
  useApiSymbol,
  useGrainClient,
  type GrainClient,
} from "@graindocs/react";

const id = "npm:@example/catalog@1.0.0";

function Signature({ target }: { target: string }) {
  const client = useGrainClient();
  const view = useApiSymbol(client, id, target);
  return (
    <pre>{view?.signature.signature.text ?? "Declaration unavailable"}</pre>
  );
}

function Picker() {
  const field = useId();
  const client = useGrainClient();
  const { matches } = useApiNavigation(client, id, { path: ["findBook"] });
  const [number, choose] = useState(1);
  const selected = matches.find(
    (row) => row.symbol?.overload === number,
  )?.symbol;
  return (
    <div className="example not-prose">
      <div>
        <label htmlFor={field}>Find a book by</label>
        <NativeSelect
          id={field}
          size="sm"
          value={number}
          onChange={(event) => choose(Number(event.target.value))}
        >
          <option value={1}>Catalog number</option>
          <option value={2}>ISBN</option>
        </NativeSelect>
      </div>
      <div aria-live="polite">
        <Suspense fallback={<p>Loading signature…</p>}>
          {selected ? (
            <Signature target={selected.id} />
          ) : (
            <p>Missing overload</p>
          )}
        </Suspense>
      </div>
    </div>
  );
}

export function SharedCatalog() {
  const [client, setClient] = useState<GrainClient>();
  useEffect(() => setClient(createGrainClient("/sample")), []);
  if (!client) return <p>Opening catalog…</p>;
  return (
    <GrainProvider client={client}>
      <Suspense fallback={<p>Loading catalog…</p>}>
        <Picker />
      </Suspense>
    </GrainProvider>
  );
}
