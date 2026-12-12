"use client";
import Link from "next/link";
import { DocsLink } from "./docs-link";
import type { PreviewData, PreviewInline, Token } from "../lib/types.ts";

import { docsRegistry } from "../lib/address.ts";
import { Fragment, createContext, useContext, useEffect, useState } from "react";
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
      render={<Link href={href} prefetch={false} />}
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

function PreviewBody({ href }: { href: string }) {
  const [data, setData] = useState<PreviewData | null>();
  const [offset, setOffset] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/preview?" + new URLSearchParams({ href, offset: String(offset) }), {
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error("Preview unavailable");
        return res.json();
      })
      .then((page: PreviewData) => {
        if (!controller.signal.aborted)
          setData((prev) =>
            prev && offset ? { ...prev, members: [...prev.members, ...page.members] } : page,
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          if (offset) setFailed(true);
          else setData(null);
        }
      });
    return () => controller.abort();
  }, [href, offset]);
  const label =
    data?.kind === "enum"
      ? data.members.some((member) => member.tokens.some((t) => t.text.trim() === "="))
        ? "Values"
        : "Variants"
      : data?.members.every((member) => ["field", "struct-field", "property"].includes(member.kind))
        ? "Fields"
        : "Members";
  return (
    <div aria-live="polite">
      {data ? (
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
              onScrollCapture={(event) => {
                const list = event.target as HTMLElement;
                if (
                  !failed &&
                  data.members.length < data.memberCount &&
                  list.scrollHeight - list.scrollTop - list.clientHeight < 150
                )
                  setOffset(data.members.length);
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
              {failed && <p role="status">Couldn’t load more members.</p>}
            </div>
          )}
        </>
      ) : (
        <p role="status">{data === null ? "Preview unavailable" : "Loading definition…"}</p>
      )}
      <div className="preview-footer">
        {data && (
          <span>
            <Box />
            {data.pkg}@{data.version}
          </span>
        )}
        <DocsLink href={href}>
          View definition <ArrowUpRight />
        </DocsLink>
      </div>
    </div>
  );
}
