import { useRender } from "@base-ui/react/use-render";
import { cn } from "cn";
import { DocsLink } from "./docs-link";
import type { ComponentProps } from "react";

export {
  ReferenceOptions,
  type DeclarationProps,
  type MemberListProps,
} from "./reference-options";

/** Layout-only parts. Keep member resolution and filtering in the host. */
function part<Tag extends "ul" | "li" | "span" | "code">(
  tag: Tag,
  slot: string,
) {
  function Part({
    render,
    className,
    ...props
  }: useRender.ComponentProps<Tag>) {
    return useRender({
      defaultTagName: tag,
      render,
      state: { slot },
      props: { ...props, className: cn(slot, className) },
    });
  }
  Part.displayName = slot;
  return Part;
}

export const MemberList = part("ul", "member-list");
export const MemberItem = part("li", "member-item");
export const MemberBody = part("span", "member-body");
export const MemberHeading = part("span", "member-heading");
export const MemberSignature = part("code", "member-signature");
export const MemberName = part("code", "member-name");
export const MemberOrigin = part("span", "member-origin");
export const MemberDescription = part("span", "member-description");

/** Keep anchor semantics and modified clicks for navigable rows. */
export function MemberLink({
  className,
  ...props
}: ComponentProps<typeof DocsLink>) {
  return (
    <DocsLink
      data-slot="member-row"
      className={cn("member-row", className)}
      {...props}
    />
  );
}

export function MemberRow({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="member-row"
      className={cn("member-row", className)}
      {...props}
    />
  );
}
