import { BookLookup } from "../components/book-lookup";
import { Checkpoint } from "../components/checkpoint";
import { SharedCatalog } from "../components/shared-catalog";
import { Diagram } from "../components/diagram";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Screenshot, Walkthrough } from "../components/lesson";
import type { ComponentProps } from "react";
import Link from "next/link";
import defaultComponents from "fumadocs-ui/mdx";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { Callout } from "fumadocs-ui/components/callout";
import { api, source } from "./source";
import { Example } from "../components/example";
import { GuideLinks, Lessons } from "../components/home";

export const renderOptions = {
  urlFor: (slugs: string[]) => source.getPage(slugs)?.url,
  Link,
};

const { ApiLink, ApiSignature, ApiSummary } =
  api.createComponents(renderOptions);

export const guideComponents = {
  ...defaultComponents,
  a: (props: ComponentProps<"a">) =>
    props.href === "/catalog.api.json" || props.href === "/grain.gen.ts" ? (
      <a download={props.href.slice(1)} {...props} />
    ) : props.href?.startsWith("/sample/") ||
      props.href?.endsWith(".tar.gz") ? (
      <a {...props} />
    ) : (
      <defaultComponents.a {...props} />
    ),
  ApiLink,
  ApiSignature,
  ApiSummary,
  Tab,
  Tabs,
  Callout,
  BookLookup,
  Checkpoint,
  SharedCatalog,
  Example,
  Diagram,
  GuideLinks,
  Lessons,
  Step,
  Steps,
  Screenshot,
  Walkthrough,
};
