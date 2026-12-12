import { createGrainSource } from "@graindocs/fumadocs";
import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";
import model from "../catalog.api.json";

const guides = defineDocs({ dir: "content/docs" });
export const api = createGrainSource(model);
export const source = loader(
  { guide: guides.toFumadocsSource(), api },
  { baseUrl: "/docs" },
);
