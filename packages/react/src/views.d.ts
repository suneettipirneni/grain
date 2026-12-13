import type { HostedExport, HostedSymbolSummary } from "@graindocs/client";
import type { ResolvedTypeReference } from "@graindocs/crawler";
import type {
  DocNode, Documentation, EntryPoint, Event, GenericParameter, Heritage, InheritedMember,
  Package, Parameter, Reference, Signature, Symbol,
} from "@graindocs/model";

export type HrefFor<LinkedSymbol = HostedSymbolSummary> = (reference: Reference, symbol: LinkedSymbol | undefined) => string | undefined;

export interface ApiLink<LinkedSymbol = HostedSymbolSummary> {
  reference: Reference;
  symbol?: LinkedSymbol;
  href?: string;
}

export interface ApiTypeLink<LinkedSymbol = HostedSymbolSummary> extends Omit<ResolvedTypeReference, "symbol">, ApiLink<LinkedSymbol> {}

export interface ApiTypeView<LinkedSymbol = HostedSymbolSummary> {
  parts: Array<{ text: string; targets: ApiTypeLink<LinkedSymbol>[] }>;
  unpositioned: ApiTypeLink<LinkedSymbol>[];
}

export interface ApiParameterView<LinkedSymbol = HostedSymbolSummary> {
  parameter: Parameter;
  type?: ApiTypeView<LinkedSymbol>;
}

export interface ApiSignatureView<LinkedSymbol = HostedSymbolSummary> {
  signature: Signature;
  text: string;
  excerpt: ApiTypeView<LinkedSymbol>;
  parameters: ApiParameterView<LinkedSymbol>[];
  result?: ApiTypeView<LinkedSymbol>;
  declaredType?: ApiTypeView<LinkedSymbol>;
  heritage: Array<{ entry: Heritage; type: ApiTypeView<LinkedSymbol> }>;
  generics: Array<{
    parameter: GenericParameter;
    binding?: LinkedSymbol;
    bounds: ApiTypeView<LinkedSymbol>[];
    defaultType?: ApiTypeView<LinkedSymbol>;
  }>;
  constraints: ApiTypeView<LinkedSymbol>[];
  references: ApiLink<LinkedSymbol>[];
}

export interface ApiDocNode<LinkedSymbol = HostedSymbolSummary> extends Omit<DocNode, "children"> {
  children?: ApiDocNode<LinkedSymbol>[];
  link?: ApiLink<LinkedSymbol>;
}

export interface ApiDocumentationView<LinkedSymbol = HostedSymbolSummary> {
  documentation: Documentation;
  summary: string;
  markdown: string;
  content: ApiDocNode<LinkedSymbol>[];
  links: Array<ApiLink<LinkedSymbol> & { label: string }>;
  inherit?: ApiLink<LinkedSymbol>;
}

export interface ApiSymbolView<LinkedSymbol = HostedSymbolSummary, ExportRoute = HostedExport> {
  symbol: Symbol;
  exports: ExportRoute[];
  signature: ApiSignatureView<LinkedSymbol>;
  documentation: ApiDocumentationView<LinkedSymbol>;
  inheritedMembers: Array<{ member: InheritedMember; declaration: ApiLink<LinkedSymbol>; signature?: ApiSignatureView<LinkedSymbol> }>;
  events: Array<{ event: Event; declaration?: ApiLink<LinkedSymbol>; parameters: ApiParameterView<LinkedSymbol>[] }>;
  relations: Array<{ relation: NonNullable<Symbol["relations"]>[number]; target: ApiLink<LinkedSymbol> }>;
}

export interface ApiNavigation<PackageData = Omit<Package, "symbols">, ExportRoute = HostedExport> {
  package?: PackageData;
  entryPoints: EntryPoint[];
  matches: ExportRoute[];
  children: ExportRoute[];
}
