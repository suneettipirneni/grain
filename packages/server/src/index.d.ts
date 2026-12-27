export interface Artifact {
  /** The size in bytes, when known. */
  size?: number | bigint;
  /** A quoted HTTP validator for mutable artifacts. */
  etag?: string;
  /** Called only when the response needs a body. An open stream owns its resources. */
  body(): BodyInit | Promise<BodyInit>;
  /** Release resources if the body will not be opened. */
  close?(): void | Promise<void>;
}

export type ArtifactSource = (key: string) => Artifact | undefined | Promise<Artifact | undefined>;

export interface GrainServerOptions {
  source: ArtifactSource;
  /** URL prefix where the handler is mounted. Defaults to the URL root. */
  basePath?: string;
  /** Optional Access-Control-Allow-Origin value for cross-origin documentation sites. */
  allowOrigin?: string;
}

export type GrainHandler = (request: Request) => Promise<Response>;

export function createGrainHandler(options: GrainServerOptions): GrainHandler;

export { packageReader } from "@graindoc/client/helpers";
export type { Article, ArticleInput, PackageReader, StoredPackageIndex } from "@graindoc/client/helpers";
