import { createNextHandlers } from "@grain/server/next";
import { createDirectorySource } from "@grain/server/node";

export const runtime = "nodejs";

const directory = process.env.GRAIN_OUTPUT_DIR;
const source = directory ? createDirectorySource(directory) : () => undefined;

export const { GET, HEAD } = createNextHandlers({ source, basePath: "/api/artifacts" });
