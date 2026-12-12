import { GrainReferencePreviews } from "@graindocs/fumadocs/previews";
import type { ReactNode } from "react";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "../../lib/source";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout tree={source.getPageTree()} nav={{ title: "Catalog" }}>
      <GrainReferencePreviews>{children}</GrainReferencePreviews>
    </DocsLayout>
  );
}
