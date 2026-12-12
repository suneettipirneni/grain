import Link from "next/link";
import type { ComponentProps } from "react";

// A prefetched package can start a registry extraction. Only fetch on navigation.
export function DocsLink({ href, ...props }: ComponentProps<"a">) {
  return href?.startsWith("/") && !href.startsWith("//") ? (
    <Link href={href} prefetch={false} {...props} />
  ) : (
    <a href={href} {...props} />
  );
}
