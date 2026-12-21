import Link from "next/link";
import { notFound } from "next/navigation";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { GrainReferencePreviews } from "@graindoc/fumadocs/previews";
import { guideNavigation } from "../../lib/navigation";
import { Hero } from "../../components/home";
import { guideComponents, renderOptions } from "../../lib/mdx";
import { source } from "../../lib/source";

type Props = { params: Promise<{ slug?: string[] }> };
export const dynamicParams = false;
export const generateStaticParams = () => source.generateParams();

export async function generateMetadata({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  return {
    title: page.slugs.length
      ? page.data.title
      : { absolute: "Graindoc documentation" },
    description: page.data.description,
  };
}

export default async function Page({ params }: Props) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();
  const parent =
    page.type === "api" && page.slugs.length > 2
      ? source.getPage(page.slugs.slice(0, 2))
      : undefined;
  const home = page.slugs.length === 0;
  const guide =
    page.type === "guide" && !home ? guideNavigation(page.url) : undefined;
  const toc =
    page.type === "api" ? page.data.toc : (await page.data.load()).toc;
  return (
    <DocsPage
      toc={toc}
      footer={guide && { items: guide.items }}
      breadcrumb={{ enabled: page.type === "api" }}
      className={home ? "intro" : page.type}
    >
      {parent && (
        <nav className="symbol-path" aria-label="Breadcrumb">
          <Link href="/api">API reference</Link> /{" "}
          <Link href={parent.url}>{parent.data.title}</Link>
        </nav>
      )}
      {home ? (
        <Hero />
      ) : (
        <>
          {guide && (
            <details className="guide-outline" key={page.url}>
              <summary>
                {guide.name}
                {guide.progress && <span> · {guide.progress}</span>}
              </summary>
              <nav aria-label="In this section">
                {guide.pages.map((item) => (
                  <Link
                    key={item.url}
                    href={item.url}
                    aria-current={item.url === page.url ? "page" : undefined}
                  >
                    {item.name}
                  </Link>
                ))}
              </nav>
            </details>
          )}
          <DocsTitle>{page.data.title}</DocsTitle>
          <DocsDescription className={guide ? "mb-2" : undefined}>
            {page.data.description}
          </DocsDescription>
        </>
      )}
      <DocsBody>
        <GrainReferencePreviews>
          {page.type === "api" ? (
            <page.data.body {...renderOptions} />
          ) : (
            <page.data.body components={guideComponents} />
          )}
        </GrainReferencePreviews>
      </DocsBody>
    </DocsPage>
  );
}
