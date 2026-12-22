import { PublishRelease } from "./active";
import { preload } from "react-dom";
import { ClientOnly } from "@tanstack/react-router";
import { Suspense, useContext, use, useState, useEffect, memo, type ComponentType } from "react";
import {
  ReferencePage,
  type ReferencePageProps,
} from "../../../../apps/registry-docs/components/reference-page";
import { packUrl } from "../paths";
import { hydrateReference, type Reference } from "../release";
import type { Loaded, ServerResult, Loader, LoaderOptions } from "./loader";
import { ReferenceSkeleton } from "../../../../apps/registry-docs/components/reference-skeleton";
import { provideRelease } from "../../../../apps/registry-docs/client/npm/release";
import { NpmPage } from "../../../../apps/registry-docs/client/npm/page";
import { useReexports } from "../../../../apps/registry-docs/client/preferences";
import { resolveDeclaration } from "../../../../apps/registry-docs/lib/declarations";
import type { Selection } from "../../../../apps/registry-docs/lib/types";

export function createPage(
  {
    site: { target },
    decorate,
    development,
    Page = ReferencePage,
  }: LoaderOptions & { Page?: ComponentType<ReferencePageProps> },
  { local, downloadPack, warmSibling }: Loader,
) {
  const ApiReference = memo(function ActivePage(props: ReferencePageProps) {
    const publish = useContext(PublishRelease);
    useEffect(() => {
      publish(props.release);
      return () => publish(undefined);
    }, [props.release, publish]);
    return <Page {...props} />;
  });
  function ReferenceRoute(page: Loaded) {
    const { id, selected } = target(page.href);
    if (!id) throw Error("Unresolved reference");

    switch (page.source) {
      case "client":
        return (
          <ClientOnly fallback={<ReferenceSkeleton id={id} selected={selected} />}>
            <NpmPage href={page.href} />
          </ClientOnly>
        );
      case "dependency":
        return <BrowserReference reference={page.reference} selected={selected} />;
      case "local":
        return <Article reference={page.reference} selected={selected} result={page.data} />;
      case "server":
        return <ServerArticle result={page.data} selected={selected} />;
      case "stream":
        return (
          <Suspense fallback={<ReferenceSkeleton />}>
            <ServerArticle result={page.stream} selected={selected} />
          </Suspense>
        );
    }
  }

  function ServerArticle({
    result,
    selected,
  }: {
    result: ServerResult | Promise<ServerResult>;
    selected: Selection;
  }) {
    const data = "wire" in result ? result : use(result);
    const { wire } = data;
    if (typeof window === "undefined" && !wire.fallback) {
      preload(packUrl(wire.name, wire.key), { as: "fetch", crossOrigin: "anonymous" });
    }
    const hydrated = use(
      hydrateReference(
        wire,
        (name, key, publishing) => {
          const active = downloadPack(name, key, publishing);
          if (!development && !local.current) warmSibling(name, wire.version);
          return active;
        },
        decorate,
      ),
    );
    return <Article reference={hydrated} selected={selected} result={data} />;
  }

  function Article({
    reference,
    selected,
    result,
  }: {
    reference: Reference;
    selected: Selection;
    result?: ServerResult;
  }) {
    const { release, details } = reference;
    const { id, view } = release;
    const { summary } = resolveDeclaration(view, selected);
    if (summary) use(view.symbol(summary.id));
    const showReexports = useReexports(false);
    const [ready, setReady] = useState("");
    useEffect(() => {
      const clear = provideRelease(reference);
      local.current = { name: id.name, reference };
      setReady(id.name);
      return () => {
        clear();
        local.current = undefined;
      };
    }, [reference, id.name]);
    return (
      <>
        <ApiReference {...{ release, details, selected, showReexports }} />
        <footer
          hidden
          data-cache={result?.cache ?? "LOCAL"}
          data-ready={ready === id.name}
          data-render={result?.request}
          data-timing={result && JSON.stringify(result.timings)}
        />
      </>
    );
  }

  function BrowserReference({ reference, selected }: { reference: Reference; selected: Selection }) {
    const showReexports = useReexports(false);
    return <ApiReference {...reference} selected={selected} showReexports={showReexports} />;
  }

  return ReferenceRoute;
}
