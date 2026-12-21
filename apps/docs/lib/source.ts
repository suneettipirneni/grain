import { createGrainSource, type GrainPageData } from "@graindocs/fumadocs";
import { loader, type MetaData, type StaticSource } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";
import { createElement } from "react";
import {
  BookOpen,
  Zap,
  FileCode2,
  Network,
  Package,
  Files,
  Globe,
  Cloud,
  Server,
  FileJson,
  Braces,
  Atom,
  Terminal,
  GitPullRequest,
  Wrench,
  Plug,
  Layers,
} from "lucide-react";
import model from "../.grain/sdk.json";

const icons = {
  BookOpen,
  Zap,
  FileCode2,
  Network,
  Package,
  Files,
  Globe,
  Cloud,
  Server,
  FileJson,
  Braces,
  Atom,
  Terminal,
  GitPullRequest,
  Wrench,
  Plug,
  Layers,
};
const guides = defineDocs({ dir: "content/docs" });
export const api = createGrainSource(model);
// Bind the adapter's page data to the host's Fumadocs peer instance.
const reference: StaticSource<{ pageData: GrainPageData; metaData: MetaData }> = api;
export const source = loader(
  { guide: guides.toFumadocsSource(), api: reference },
  {
    baseUrl: "/",
    icon(name) {
      if (name && name in icons)
        return createElement(icons[name as keyof typeof icons]);
    },
  },
);
