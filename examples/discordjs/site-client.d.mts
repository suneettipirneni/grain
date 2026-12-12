export function createDiscordDocsClient(
  source: string | URL | ((request: Request) => Response | Promise<Response>),
  options?: { sourceBase?: string | undefined; fetch?: typeof globalThis.fetch; basePath?: string },
): {
  files(): AsyncIterable<{ slug: string; file: string }>;
  read(slug: string, file: string): Promise<unknown>;
};
