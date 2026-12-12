import { Suspense } from "react";
import type { Query } from "../lib/types.ts";
import { registryOf } from "../lib/address.ts";
import { Explorer } from "../components/explorer";
import { PackageIllustration } from "../components/package-illustration";

export default function Home(props: { searchParams: Promise<Query> }) {
  return (
    <Suspense fallback={null}>
      <SearchHome {...props} />
    </Suspense>
  );
}

async function SearchHome({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  return (
    <Explorer
      initialRegistry={registryOf(query.registry)}
      initial={typeof query.q === "string" ? query.q.slice(0, 343) : ""}
      invalid={query.invalid === "1"}
    >
      <PackageIllustration />
    </Explorer>
  );
}
