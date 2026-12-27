import type { DocNode, Documentation, Heritage, Reference, EntryPoint, Symbol as Declaration } from "@graindoc/model";
import type { PackageView, CrawlOptions } from "@graindoc/crawler";
import type { DeclarationSummary } from "../helpers.js";

export type ArticleInput = string | readonly string[] | {
  path?: readonly string[];
  id?: string;
  kind?: string;
  overload?: number;
};
export type ArticleChoice = Pick<DeclarationSummary, "id" | "kind" | "overload">;
export type Preview = Pick<Declaration, "id" | "kind" | "name"> & {
  signature: { text: string };
  source?: { start: [number, number] };
};
export interface ArticleMember extends Omit<DeclarationSummary, "symbolId"> {
  signature: { text: string };
  documentation: { summary: string };
  inherited?: boolean;
  overrides?: string;
}

// The store reads JSON. Preserve that guarantee across strict loader serializers.
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
interface Node extends Omit<DocNode, "attributes" | "children"> {
  attributes?: Record<string, Json>;
  children?: Node[];
}
interface Docs extends Omit<Documentation, "content" | "authored"> {
  content?: Node[];
  authored?: Docs;
}
export interface StoredDeclaration extends Omit<Declaration, "documentation" | "extensions"> {
  documentation: Docs;
  extensions?: Record<string, Json>;
}
interface Ambiguous {
  status: "ambiguous";
  choices: ArticleChoice[];
}
export interface Ancestor {
  edge: Heritage;
  reference?: Reference;
  children: Ancestor[];
}
export type Article = Ambiguous | {
  status: "found";
  path: string[];
  declaration: StoredDeclaration;
  choices: ArticleChoice[];
  members: ArticleMember[];
  ancestry: Ancestor[];
  links: Record<string, { path: string[]; id: string; entryPoint: EntryPoint }>;
};
export interface Navigation extends PackageView {
  ancestry: Ancestor[];
  memberSummaries: ReadonlyMap<string, ArticleMember>;
  find(input: ArticleInput, options?: CrawlOptions):
    | { status: "found"; selected: DeclarationSummary; choices: ArticleChoice[] }
    | Ambiguous
    | undefined;
}
