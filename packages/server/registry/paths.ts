export type Pin = {
  name: string;
  version: string;
  entry: string;
  includeSources?: boolean;
  path?: string;
  kind?: string;
};
export function pinnedAsset(pkg: Pin, compiler: string) {
  return "/pinned/" + compiler + "/" + pkg.name.replace(/^@/, "") + "/" + pkg.version;
}
