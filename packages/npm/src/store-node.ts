import { sqlite } from "@graindoc/client/sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export async function open(name: string, key: string, write: boolean) {
  // The path never contains an npm scope, condition or user-supplied entry.
  const filename = createHash("sha256").update(key).digest("hex") + ".sqlite";
  const path = join(name, filename);
  if (write) mkdirSync(name, { recursive: true });
  else if (!existsSync(path)) return sqlite(":memory:");
  return sqlite(path, { readOnly: !write });
}
