import { extract } from "@graindoc/npm";

// Download declarations and build an in-memory model.
export const model = await extract("npm:discord.js@14.28.1");
