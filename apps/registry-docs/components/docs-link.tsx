"use client";
import { createContext, useContext, type ComponentProps } from "react";
import { Link, useRouter } from "@tanstack/react-router";

export const PendingTarget = createContext<string | undefined>(undefined);
const Target = createContext<string | undefined>(undefined);

export function DocsLink({ href, ...props }: ComponentProps<"a">) {
  if (!href?.startsWith("/") || href.startsWith("//") || props.download)
    return <a href={href} {...props} />;
  return <InternalLink {...props} href={href} />;
}

function InternalLink({
  href,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  const router = useRouter();
  const url = new URL(href, "https://docs.invalid");
  return (
    <Target.Provider value={href}>
      <Link
        {...props}
        to={url.pathname}
        search={router.options.parseSearch(url.search)}
        hash={url.hash.slice(1)}
        activeOptions={{ exact: true, includeHash: true }}
      />
    </Target.Provider>
  );
}

export function usePendingLink() {
  const href = useContext(Target);
  return useContext(PendingTarget) === href && !!href;
}
