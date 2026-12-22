"use client";
import { createContext, useContext } from "react";
import { useRender } from "@base-ui/react/use-render";
import { DocsLink as DefaultLink } from "../../../packages/docs-ui/src/provider";

export const PendingTarget = createContext<string | undefined>(undefined);
export const Target = createContext<string | undefined>(undefined);

export function DocsLink({ render, ref, ...props }: useRender.ComponentProps<"a">) {
  return useRender({ defaultTagName: "a", render: render ?? <DefaultLink />, ref, props });
}

export function usePendingLink() {
  const href = useContext(Target);
  return useContext(PendingTarget) === href && !!href;
}
