import type { Root } from "fumadocs-core/page-tree";
import { source } from "./source";

// Keep individual symbols in the package index and search, without sending
// hundreds of declaration URLs in the layout of every static page.
export function navigation(): Root {
  const tree = source.getPageTree();
  return {
    ...tree,
    children: tree.children.map((node) => {
      if (node.type !== "folder" || node.index?.url !== "/api") return node;
      return {
        ...node,
        children: node.children.map((pkg) =>
          pkg.type === "folder" && pkg.index ? pkg.index : pkg,
        ),
      };
    }),
  };
}
