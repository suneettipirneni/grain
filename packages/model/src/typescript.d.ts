import type { Symbol, Reference, TypeExpression } from "./index.js";

export type TypeView = "expand" | "simplify";
/** A TypeScript compiler API instance, supplied by the consumer. */
export function typescriptSignature(
  compiler: { createSourceFile: Function; forEachChild: Function },
  symbol: Symbol,
  mode: TypeView,
  resolve: (reference: Reference, owner: Symbol) => Promise<Symbol | undefined>,
  members: (owner: Symbol) => Promise<Symbol[] | undefined>,
  maxDepth?: number,
): Promise<TypeExpression & { canExpand: boolean; limited?: boolean }>;
