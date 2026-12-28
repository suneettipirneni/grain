"use client";

import { startTransition, useActionState, useContext, useOptimistic, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { CodeBlock, CopyCode, DocSection, useDocs } from "../../../packages/docs-ui/src/index";
import { ReferenceOptions } from "./reference-options";
import type { loadSignature } from "../lib/typescript-view.ts";

type Display = NonNullable<Awaited<ReturnType<typeof loadSignature>>> & { level: number };

async function browserSignature(href: string, level: number) {
  const { openRelease } = await import("../client/npm/release.ts");
  const { loadSignature } = await import("../lib/typescript-view.ts");
  return loadSignature(href, level, openRelease);
}

type ViewState = {
  active?: Display;
  cache: Partial<Record<number, Display>>;
  ceiling: number;
  minimum: number;
  notice: string;
};

const original: ViewState = { cache: {}, ceiling: 6, minimum: -1, notice: "" };

export function TypeViews({
  href,
  text,
  children,
  tools,
  source,
}: {
  href: string;
  text: string;
  children: ReactNode;
  tools: ReactNode;
  source?: ReactNode;
}) {
  const { view: resolver, hrefFor } = useDocs();
  const { registry } = useContext(ReferenceOptions);
  const signature = registry?.signature ?? browserSignature;
  const [state, resolve, pending] = useActionState(async (previous: ViewState, next: number) => {
    const { cache, active } = previous;
    const cached = cache[next];
    if (!next || cached) return { ...previous, active: cached, notice: "" };
    try {
      const view = await signature(href, next);
      if (!view) throw new Error();
      if (view.limited || view.text === (active?.text ?? text)) {
        return {
          ...previous,
          ...(next < 0 ? { minimum: 0 } : { ceiling: active?.level ?? 0 }),
          notice: view.limited
            ? "Expansion limit reached"
            : next < 0
              ? "Already simplified"
              : "Fully expanded",
        };
      }
      const display = { ...view, level: next };
      return {
        ...previous,
        active: display,
        cache: { ...cache, [next]: display },
        ceiling: next > 0 && !view.canExpand ? next : previous.ceiling,
        notice: "",
      };
    } catch {
      return { ...previous, notice: "Couldn’t resolve types. Try again." };
    }
  }, original);
  // Only the control previews the requested depth. Copy always uses the visible code.
  const { active, minimum, ceiling } = state;
  const [level, showLevel] = useOptimistic(active?.level ?? 0);
  const notice = pending ? "" : state.notice;
  function select(next: number) {
    startTransition(() => {
      showLevel(next);
      resolve(next);
    });
  }
  const down = level > 0 ? "Collapse one type level" : "Simplify types";
  const up = level < 0 ? "Restore original signature" : "Expand one type level";
  return (
    <DocSection
      className="signature"
      id="signature"
      title="Signature"
      tools={
        <>
          {href && (
            <div className="type-views" role="group" aria-label="Type expansion" aria-busy={pending}>
              <button
                type="button"
                title={down}
                aria-label={down}
                disabled={pending || level <= minimum}
                onClick={() => select(level - 1)}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="type-level"
                aria-label={`Type level ${level}. Reset to source`}
                title="Reset to source"
                disabled={pending || !level}
                onClick={() => select(0)}
              >
                {level < 0 ? "−1" : level}
              </button>
              <button
                type="button"
                title={up}
                aria-label={up}
                disabled={pending || level >= ceiling}
                onClick={() => select(level + 1)}
              >
                <Plus size={14} />
              </button>
            </div>
          )}
          {tools}
          <div className="signature-tools">
            {source}
            <CopyCode key={active?.text ?? text} text={active?.text ?? text} />
          </div>
        </>
      }
    >
      {href && (
        <span className={notice ? "type-notice" : "visually-hidden"} role="status">
          {notice ||
            (pending
              ? "Resolving types"
              : level === 0
                ? "Original signature"
                : level < 0
                  ? "Simplified signature"
                  : `Expanded to level ${level}`)}
        </span>
      )}
      {active ? (
        <CodeBlock
          signature
          text={active.text}
          expression={resolver.resolveType(active)}
          hrefFor={hrefFor}
          language="typescript"
        />
      ) : children}
    </DocSection>
  );
}
