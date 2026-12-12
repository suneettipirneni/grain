import { defineConfig } from "fumadocs-mdx/config";

export default defineConfig({
  mdxOptions: { rehypeCodeOptions: { tokens: "jsx", addLanguageClass: true } },
});
