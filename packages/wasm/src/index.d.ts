import type { ApiModel } from "@graindoc/model";

export interface GenerationInput {
  /** npm package identity used for links and stable symbol IDs. */
  name: string;
  version: string;
  /** Package-relative declaration path. Defaults to index.d.ts. */
  entry?: string;
  /** Case-sensitive package-relative declaration paths and UTF-8 text. */
  files: Record<string, string>;
}

export interface GenerationResult {
  /** Complete linked model, including diagnostics and non-public symbols. */
  model: ApiModel;
  /** Public reference pages keyed by relative filename. */
  markdown: Record<string, string>;
}

/** Extract a linked model without compiler diagnostics or Markdown rendering. */
export function extract(input: GenerationInput): Promise<ApiModel>;

/** Lazily load the WASI compiler. Call in a module worker for responsive UIs. */
export function generate(input: GenerationInput): Promise<GenerationResult>;

/** Generate independent packages in browser module workers, in input order. */
export function generateMany(
  inputs: readonly GenerationInput[],
  options?: {
    /** Defaults to hardware concurrency capped at four. A positive integer overrides this cap. */
    threads?: "auto" | number;
  },
): Promise<GenerationResult[]>;

/** Compute an on-demand display view inside a worker without editing the stored model. */
export function typeView(
  model: ApiModel,
  id: string,
  options?: { mode?: "expand" | "simplify"; depth?: number }
): Promise<import("@graindoc/model").TypeExpression & { canExpand: boolean; limited?: boolean }>;

export { storedTypeView, type StoredReader } from "./stored.js";
