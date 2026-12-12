import { createNextHandlers } from "@graindocs/server/next";
import { createDirectorySource } from "@graindocs/server/node";

const directory = process.env.GRAIN_OUTPUT_DIR;
const source = directory ? createDirectorySource(directory) : () => undefined;

export const { GET, HEAD } = createNextHandlers({ source, basePath: "/api/artifacts" });
