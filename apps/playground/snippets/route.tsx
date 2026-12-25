import type { Reader } from "@graindoc/client/database";
import { createSession } from "@graindoc/client/session";
import { QueryProvider } from "@graindoc/react/query";
import { Suspense } from "react";
import { Reference } from "./Reference";

// Create one session per server request.
// Return the matching HTTP status in the app router.
export async function load(db: Reader, path: string[]) {
  const session = createSession(db);
  const query = db
    .package("discord.js@14.28.1")
    .exports.where({ path })
    .select({
      symbolId: true,
      declarations: { signature: { text: true } },
    });

  const rows = await session.preload(query);
  return {
    status: rows.length ? 200 : 404,
    state: session.dehydrate(),
    element: (
      <QueryProvider session={session}>
        <Suspense fallback="Loading…">
          <Reference query={query} />
        </Suspense>
      </QueryProvider>
    ),
  };
}
