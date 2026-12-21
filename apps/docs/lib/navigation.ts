import type { Folder, Item, Root } from "fumadocs-core/page-tree";
import { source } from "./source";

// Use the MDX sections for both the sidebar and the in-page lesson outline.
// Grouping here keeps existing URLs and the flat content directory intact.
export function navigation(): Root {
  const tree = source.getPageTree();
  const children: Root["children"] = [];
  let section: Folder | undefined;
  for (const node of tree.children) {
    if (node.type === "separator") {
      section = {
        type: "folder",
        name: node.name,
        defaultOpen: children.length === 0,
        children: [],
      };
      children.push(section);
    } else if (node.type === "folder" && node.index?.url === "/api") {
      // Keep individual symbols in search and package indexes.
      children.push({
        ...node,
        children: node.children.map((pkg) =>
          pkg.type === "folder" && pkg.index ? pkg.index : pkg,
        ),
      });
    } else {
      (section?.children ?? children).push(node);
    }
  }
  return { ...tree, children };
}

// Frameworks and language adapters are alternatives. Don't send someone
// implementing a Next.js site straight into setting up a Start project.
const followUp: Partial<Record<string, string>> = {
  "/your-package": "/configuration",
  "/migration": "/review",
  "/installation": "/your-package",
  "/first-reference": "/markdown-site",
  "/wasm": "/model",
  "/fragments": "/testing",
  "/architecture": "/reader",
  "/hosting": "/testing",
  "/react-client": "/testing",
  "/client": "/react-client",
  "/typescript": "/comments",
  "/rust": "/hosting",
  "/python": "/hosting",
  "/registries": "/hosting",
  "/configuration": "/hosting",
  "/markdown-site": "/hosting",
  "/fumadocs": "/testing",
  "/nextjs": "/testing",
  "/tanstack-start": "/testing",
  "/host-reader": "/testing",
  "/github-actions": "/releases",
  "/shared-storage": "/performance",
  "/scale-nextjs": "/performance",
  "/scale-tanstack": "/performance",
};

export function guideNavigation(url: string) {
  for (const folder of navigation().children) {
    if (folder.type !== "folder" || folder.index) continue;
    const pages = folder.children.filter(
      (node): node is Item => node.type === "page",
    );
    const index = pages.findIndex((node) => node.url === url);
    if (index < 0) continue;
    const map = { name: "Choose a path", url: "/#choose-a-path" };
    const previous = pages[index - 1];
    const target = followUp[url];
    const next = target ? source.getPage([target.slice(1)]) : undefined;
    if (target && !next) throw new Error("Missing next guide " + target);
    return {
      name: folder.name,
      progress:
        pages[0]?.url === "/"
          ? "Step " + index + " of " + (pages.length - 1)
          : undefined,
      pages,
      items: {
        previous: previous && !followUp[previous.url] ? previous : map,
        next: next
          ? {
              name: next.data.title,
              description: next.data.description,
              url: next.url,
            }
          : (pages[index + 1] ?? map),
      },
    };
  }
}
