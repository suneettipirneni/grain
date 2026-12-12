"use client";

import { useState } from "react";
import { useGrain } from "@graindocs/react/model";
import model from "../../../examples/fumadocs/catalog.api.json";

export function BookLookup() {
  const [overload, choose] = useState(1);
  const api = useGrain(model);
  const [catalog] = model.packages;
  const matches = api.lookup(catalog.id, ["findBook"]);
  const book = matches.find((row) => row.symbol?.overload === overload)?.symbol;

  return (
    <article>
      <button aria-pressed={overload === 1} onClick={() => choose(1)}>
        Catalog number
      </button>
      <button aria-pressed={overload === 2} onClick={() => choose(2)}>
        ISBN
      </button>
      {book ? (
        <div aria-live="polite">
          <p>{book.documentation.summary}</p>
          <pre>{book.signature.text}</pre>
        </div>
      ) : (
        <p>Function unavailable</p>
      )}
    </article>
  );
}
