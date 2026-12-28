import type { Ancestry } from "../lib/ancestry.ts";
import type { loadSignature } from "../lib/typescript-view.ts";
import type { Symbol } from "@graindoc/model";
import type { PackageExport } from "@graindoc/crawler";
import type { ReferenceProps, RouteHref } from "../lib/types";
import { createContext, type ComponentType } from "react";
export type DeclarationProps = ReferenceProps & { symbol: Symbol; variants: PackageExport[]; href: RouteHref };
export type MemberListProps = ReferenceProps & { entries: PackageExport[]; owner: Symbol; href: RouteHref };

// Hosts opt into extra controls without changing the default registry layout.
export const ReferenceOptions = createContext<{
  registry?: {
    ancestry?: Ancestry;
    signature: (href: string, level: number) => ReturnType<typeof loadSignature>;
  };
  distinguishSources?: boolean;
  Declaration?: ComponentType<DeclarationProps>;
  MemberList?: ComponentType<MemberListProps>;
  showKind?: boolean;
  filterEvents?: boolean;
  foldDependencies?: boolean;
}>({});
