import type { ApiModel } from "@graindoc/model";

export interface ExtractOptions {
  /** Start graindoc.json discovery here. Defaults to process.cwd(). */
  cwd?: string;
  /** Use this Graindoc project file instead of discovery. Relative to cwd. */
  config?: string;
  /** Select one project from a Graindoc workspace. */
  filter?: string;
}

/** Read one linked Graindoc model without publishing the project's configured outputs. */
export function extract(options?: ExtractOptions): Promise<ApiModel>;
