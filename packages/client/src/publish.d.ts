export function publishApiChanges(
  baseUrl: string | URL,
  read: (path: string) => Promise<string>,
  options: { token: string; fetch?: typeof globalThis.fetch; signal?: AbortSignal },
): Promise<{ etag: string; changed: number }>;
