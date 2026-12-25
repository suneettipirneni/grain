import type { PackageId } from "@graindoc/model";

const npmName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const npmTag = /^[a-z][a-z0-9._-]{0,63}$/i;
const npmVersion =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-z0-9-]+(?:\.[a-z0-9-]+)*)?(?:\+[a-z0-9-]+(?:\.[a-z0-9-]+)*)?$/i;

export const exactVersion = (value: unknown, registry = "npm"): value is string =>
  registry === "npm" && typeof value === "string" && value.length <= 128 && npmVersion.test(value);
export const validEntry = (value: unknown): value is string =>
  value === "." ||
  (typeof value === "string" &&
    value.length <= 256 &&
    value.startsWith("./") &&
    value
      .slice(2)
      .split("/")
      .every((part) => /^[a-z0-9_~-][a-z0-9._~-]*$/i.test(part) && part !== "node_modules"));

export function npmAddress(
  name: unknown,
  version: unknown,
  ecosystem: string = "npm",
): PackageId | undefined {
  if (typeof name !== "string" || name.length > 214) return;
  if (ecosystem !== "npm") return;
  return npmName.test(name) &&
    (exactVersion(version) || (typeof version === "string" && npmTag.test(version)))
    ? { ecosystem: "npm", name, version }
    : undefined;
}

export function npmDependencies(id: PackageId, dependencies: Record<string, string>) {
  return Object.entries(dependencies).flatMap(([alias, range]) => {
    const to = npmAddress(alias, exactVersion(range) ? range : "latest");
    return to ? [{ from: id, alias, to }] : [];
  });
}
