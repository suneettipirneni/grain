import type { Symbol } from "@graindoc/model";
import type { FragmentExport } from "@graindoc/crawler";
import type { ReferenceProps, RouteHref } from "../lib/types";
import { createContext, type ComponentType } from "react";
export type DeclarationProps = ReferenceProps & { symbol: Symbol; variants: FragmentExport[]; href: RouteHref };
export type MemberListProps = ReferenceProps & { entries: FragmentExport[]; owner: Symbol; href: RouteHref };

// Hosts opt into extra controls without changing the default registry layout.
export const ReferenceOptions = createContext<{
  distinguishSources?: boolean;
  Declaration?: ComponentType<DeclarationProps>;
  MemberList?: ComponentType<MemberListProps>;
  showKind?: boolean;
  filterEvents?: boolean;
  foldDependencies?: boolean;
}>({});
