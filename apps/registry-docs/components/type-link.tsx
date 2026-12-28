"use client";
import { ReferenceOptions } from "./reference-options";
import { DocsLink } from "./docs-link";
import type { PreviewData, PreviewInline, Token } from "../lib/types.ts";

import { previewRequest } from "../lib/declarations";
import { docsRegistry } from "../lib/address.ts";
import {
  Fragment,
  Suspense,
  createContext,
  startTransition,
  use,
  useActionState,
  useContext,
  useEffect,
  useState,
} from "react";
import { PreviewCard } from "@base-ui/react/preview-card";
import { ArrowUpRight, Box } from "lucide-react";
import { ScrollList } from "./scroll-list";
import { KindIcon, KindTooltips } from "./docs-controls";

const Preview = createContext<ReturnType<typeof PreviewCard.createHandle<string>> | null>(null);

export function TypePreviews({ children }: { children: React.ReactNode }) {
  const [handle] = useState(() => PreviewCard.createHandle<string>());
  return (
    <Preview.Provider value={handle}>
      <KindTooltips>
        {children}
        <PreviewCard.Root handle={handle}>
          {({ payload }) => (
            <PreviewCard.Portal>
              <PreviewCard.Positioner
                side="top"
                align="start"
                sideOffset={9}
                collisionPadding={14}
                className="type-positioner"
              >
                <PreviewCard.Popup className="type-preview">
                  {payload && <PreviewBody key={payload} href={payload} />}
                </PreviewCard.Popup>
              </PreviewCard.Positioner>
            </PreviewCard.Portal>
          )}
        </PreviewCard.Root>
      </KindTooltips>
    </Preview.Provider>
  );
}

export function TypeLink({ href, children }: { href: string; children: React.ReactNode }) {
  const handle = useContext(Preview);
  if (!handle || !href.startsWith("/") || !docsRegistry(href))
    return (
      <DocsLink href={href} className="code-reference">
        {children}
      </DocsLink>
    );
  return (
    <PreviewCard.Trigger
      className="code-reference"
      render={<DocsLink href={href} />}
      handle={handle}
      payload={href}
      delay={230}
      closeDelay={200}
    >
      {children}
    </PreviewCard.Trigger>
  );
}

function PreviewSummary({ runs }: { runs: PreviewInline[] }) {
  return (
    <p className="preview-summary">
      {runs.map((run, index) => {
        let content: React.ReactNode = run.text;
        if (run.code) content = <code>{content}</code>;
        if (run.bold) content = <strong>{content}</strong>;
        if (run.italic) content = <em>{content}</em>;
        if (run.strike) content = <del>{content}</del>;
        return run.href ? (
          <DocsLink key={index} href={run.href}>
            {content}
          </DocsLink>
        ) : (
          <Fragment key={index}>{content}</Fragment>
        );
      })}
    </p>
  );
}

function Tokens({ tokens }: { tokens: Token[] }) {
  return tokens.map((token, i) => (
    <span
      key={i}
      style={{
        color: token.color,
        fontStyle: token.fontStyle ? "italic" : undefined,
      }}
    >
      {token.text}
    </span>
  ));
}

type LoadPreview = (offset: number) => Promise<PreviewData | null>;
type PreviewRequest = { first: ReturnType<LoadPreview>; load: LoadPreview };

function PreviewBody({ href }: { href: string }) {
  const hosted = !!useContext(ReferenceOptions).registry;
  const [request, setRequest] = useState<PreviewRequest>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load: LoadPreview = async (offset) => {
      try {
        if (hosted) {
          const query = new URLSearchParams({ href, offset: String(offset) });
          const response = await fetch("/api/preview?" + query, { signal });
          return response.ok ? await response.json() : null;
        }
        const target = previewRequest(href);
        if (target?.id.ecosystem !== "npm" || signal.aborted) return null;
        const { preview, openRelease } = await import("../lib/preview-browser");
        const release = await openRelease(target.id, target.selected.entryPoint);
        return signal.aborted ? null : await preview(release, target.selected, offset);
      } catch {
        return null;
      }
    };
    setRequest({ first: load(0), load });
    return () => controller.abort();
  }, [href, hosted]);
  const loading = <p role="status">Loading definition…</p>;
  return (
    <div aria-live="polite">
      <Suspense fallback={loading}>
        {request ? <PreviewContent request={request} /> : loading}
      </Suspense>
      <div className="preview-footer">
        <Suspense fallback={null}>{request && <PreviewPackage request={request} />}</Suspense>
        <DocsLink href={href}>
          View definition <ArrowUpRight />
        </DocsLink>
      </div>
    </div>
  );
}

function PreviewPackage({ request }: { request: PreviewRequest }) {
  const data = use(request.first);
  return (
    data && (
      <span>
        <Box />
        {data.pkg}@{data.version}
      </span>
    )
  );
}

function PreviewContent({ request }: { request: PreviewRequest }) {
  const initial = use(request.first);
  if (!initial) return <p role="status">Preview unavailable</p>;
  return <PreviewMembers initial={initial} load={request.load} />;
}

function PreviewMembers({ initial, load }: { initial: PreviewData; load: LoadPreview }) {
  type Page = { data: PreviewData; status: "ready" | "failed" };
  const [{ data, status }, append, pending] = useActionState<Page, number>(
    async (previous, offset): Promise<Page> => {
      if (offset !== previous.data.members.length) return previous;
      const page = await load(offset);
      if (!page?.members.length) return { ...previous, status: "failed" };
      return {
        data: { ...previous.data, members: [...previous.data.members, ...page.members] },
        status: "ready",
      };
    },
    { data: initial, status: "ready" },
  );
  const loadMore = () => startTransition(() => append(data.members.length));
  const label =
    data.kind === "enum"
      ? data.members.some((member) => member.tokens.some((t) => t.text.trim() === "="))
        ? "Values"
        : "Variants"
      : data.members.every((member) => ["field", "struct-field", "property"].includes(member.kind))
        ? "Fields"
        : "Members";
  return (
    <>
      <div className="preview-heading">
        <KindIcon kind={data.kind} standalone />
        <strong>{data.name}</strong>
      </div>
      <pre tabIndex={0} aria-label="Type signature">
        <code>
          <Tokens tokens={data.tokens} />
        </code>
      </pre>
      {data.summary.length > 0 && <PreviewSummary runs={data.summary} />}
      {data.members.length > 0 && (
        <div
          className="preview-members"
          aria-busy={pending}
          onScrollCapture={(event) => {
            const list = event.target as HTMLElement;
            if (
              status === "ready" &&
              !pending &&
              data.members.length < data.memberCount &&
              list.scrollHeight - list.scrollTop - list.clientHeight < 150
            )
              loadMore();
          }}
        >
          <div className="preview-label">
            {label} <span>{data.memberCount}</span>
          </div>
          <ScrollList items={data.members} label={label}>
            {(member) => (
              <DocsLink
                href={member.href}
                title={(member.named ? member.name : "") + member.tokens.map((t) => t.text).join("")}
              >
                {data.kind !== "enum" && <KindIcon kind={member.kind} />}
                <code>
                  {member.named && <strong>{member.name}</strong>}
                  <Tokens tokens={member.tokens} />
                </code>
              </DocsLink>
            )}
          </ScrollList>
          {status === "failed" && (
            <p role="status">
              Couldn’t load more members.{" "}
              <button disabled={pending} onClick={loadMore}>
                Retry
              </button>
            </p>
          )}
        </div>
      )}
    </>
  );
}
