"use client";

import { useMemo } from "react";
import { createPackageView } from "@graindoc/crawler";
import type { Symbol } from "@graindoc/model";
import type { Ancestry } from "../lib/ancestry.ts";
import type { Release } from "../lib/types.ts";
import { ReferenceOptions } from "../components/reference-options";
import { signature } from "./signature";
import { usePathname } from "next/navigation";
import { useReexports } from "../client/preferences";
import { SiteHeader } from "../components/library";
import { ReferencePage, type ReferencePageProps } from "../components/reference-page";

export function RegistryHeader() {
  return <SiteHeader pathname={usePathname()} showReexports={false} />;
}

type RegistryProps = Pick<ReferencePageProps, "selected" | "details"> & {
  meta: Release["view"]["meta"];
  graph: Release["graph"];
  article?: { declaration: Symbol; ancestry?: Ancestry };
};

export function RegistryPage({ meta, graph, article, ...props }: RegistryProps) {
  const declaration = article?.declaration;
  const release = useMemo(() => ({
    id: meta.id,
    graph,
    view: createPackageView(meta, id => id === declaration?.id ? declaration : undefined),
  }), [meta, graph, declaration]);
  const showReexports = useReexports(false);
  return (
    <ReferenceOptions value={{ registry: { ancestry: article?.ancestry, signature } }}>
      <ReferencePage {...props} release={release} showReexports={showReexports} />
    </ReferenceOptions>
  );
}
