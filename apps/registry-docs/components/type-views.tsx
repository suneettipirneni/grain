"use client";

import { useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { DocSection } from "./doc-section";
import { CopyCode } from "./copy-code";
import { loadSignature } from "./load-signature";

type Display = { text: string; code: ReactNode; canExpand: boolean };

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
  const [level, setLevel] = useState(0);
  const [cache, setCache] = useState<Record<number, Display>>({});
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [ceiling, setCeiling] = useState(6);
  const [simplified, setSimplified] = useState(false);
  const active = cache[level];
  async function select(next: number) {
    setNotice("");
    if (!next || cache[next]) {
      setLevel(next);
      return;
    }
    setPending(true);
    try {
      const view = await loadSignature(href, next);
      if (!view) throw new Error();
      if (view.limited || view.text === (active?.text ?? text)) {
        if (next < 0) setSimplified(true);
        else setCeiling(level);
        setNotice(
          view.limited ? "Expansion limit reached" : next < 0 ? "Already simplified" : "Fully expanded",
        );
        return;
      }
      if (next > 0 && !view.canExpand) setCeiling(next);
      setCache((old) => ({ ...old, [next]: view }));
      setLevel(next);
    } catch {
      setNotice("Couldn’t resolve types. Try again.");
    } finally {
      setPending(false);
    }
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
                disabled={pending || level <= (simplified ? 0 : -1)}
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
                {pending ? "…" : level < 0 ? "−1" : level}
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
      {active?.code ?? children}
    </DocSection>
  );
}
