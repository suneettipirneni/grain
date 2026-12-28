"use server";

import { openRelease } from "../lib/registry.ts";
import { loadSignature } from "../lib/typescript-view.ts";

export async function signature(href: string, level: number) {
  return loadSignature(href, level, openRelease);
}
