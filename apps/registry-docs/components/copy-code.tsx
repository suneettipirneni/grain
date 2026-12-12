"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Clipboard } from "lucide-react";

export function CopyCode({ text }: { text: string }) {
  const [state, setState] = useState("ready");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("ready"), 2400);
  }
  return (
    <>
      <button type="button" className="copy-button" onClick={copy}>
        {state === "copied" ? <Check aria-hidden="true" /> : <Clipboard aria-hidden="true" />}
        <span>{state === "copied" ? "Copied" : state === "failed" ? "Try again" : "Copy"}</span>
      </button>
      <span className="visually-hidden" role="status">
        {state === "copied"
          ? "Code copied to clipboard."
          : state === "failed"
            ? "Could not copy the code."
            : ""}
      </span>
    </>
  );
}
