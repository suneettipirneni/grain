import { notFound } from "next/navigation";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { guideComponents, renderOptions } from "../../../lib/mdx";
import { source } from "../../../lib/source";

type Props = { params: Promise<{ slug?: string[] }> };

export const dynamicParams = false;
export const generateStaticParams = () => source.generateParams();

export async function generateMetadata({ params }: Props) {
  const page = source.getPage((await params).slug);
  return { title: page?.data.title, description: page?.data.description };
}

export default async function Page({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  const toc =
    page.type === "api" ? page.data.toc : (await page.data.load()).toc;
  return (
    <DocsPage toc={toc}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {page.type === "api" ? (
          <page.data.body {...renderOptions} />
        ) : (
          <page.data.body components={guideComponents} />
        )}
      </DocsBody>
    </DocsPage>
  );
}
