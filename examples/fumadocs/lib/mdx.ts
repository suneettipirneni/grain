import Link from "next/link";
import defaultComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import { api, source } from "./source";

export const renderOptions = {
  urlFor: (slugs: string[]) => source.getPage(slugs)?.url,
  Link,
};

export const { ApiLink, ApiSignature, ApiSummary, ApiExample, pre } =
  api.createComponents({
    ...renderOptions,
    Pre: defaultComponents.pre,
    exampleSymbols: { findBook: { symbol: "findBook", overload: 2 } },
    defaultPackage: "@example/catalog",
  });

export const guideComponents = {
  ...defaultComponents,
  ApiExample,
  pre,
  ApiLink,
  ApiSignature,
  ApiSummary,
} satisfies MDXComponents;

declare global {
  type MDXProvidedComponents = typeof guideComponents;
}
