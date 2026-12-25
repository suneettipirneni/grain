import assert from "node:assert/strict";
import { createElement, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSession } from "@graindoc/client/session";
import { packageQuery } from "@graindoc/client/database";
import { QueryProvider, useQuery } from "@graindoc/react/query";

export async function storedReact() {
  let calls = 0;
  const reader = {
    async all() {
      calls++;
      return [{ path: ["Book"] }];
    },
  };
  const query = () => packageQuery("catalog@1.0.0").exports.select({ path: true });
  const session = createSession(reader);
  function View() {
    const [row] = useQuery(query());
    return row.path.join(".");
  }
  function render(session) {
    return renderToStaticMarkup(
      createElement(
        QueryProvider,
        { session },
        createElement(Suspense, { fallback: "Loading" }, createElement(View)),
      ),
    );
  }
  assert.equal(render(session), "Loading");
  await session.preload(query());
  assert.equal(render(session), "Book");
  assert.equal(render(createSession(reader, JSON.parse(JSON.stringify(session.dehydrate())))), "Book");
  assert.equal(calls, 1);
}
