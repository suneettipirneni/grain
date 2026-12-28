import type { ReactNode } from "react";
import { RootProvider } from "fumadocs-ui/provider/next";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { Compass } from "lucide-react";
import { navigation } from "../lib/navigation";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "fumadocs-ui/style.css";
import "@graindoc/fumadocs/style.css";
import "./style.css";

export const metadata = {
  title: { default: "Graindoc documentation", template: "%s · Graindoc" },
};

function Brand() {
  return (
    <span className="brand">
      <img src="/icon.svg" alt="" width="28" height="28" />
      Graindoc
    </span>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <RootProvider
          search={{
            options: { type: "static", api: "/search.json" },
            links: [
              ["Installation", "/installation"],
              ["Export Markdown", "/hosting"],
              ["Render in React", "/react"],
              ["Architecture", "/architecture"],
              ["Bookshop tutorial", "/quickstart"],
              ["API reference", "/api"],
            ],
          }}
        >
          <DocsLayout
            tree={navigation()}
            nav={{ title: <Brand /> }}
            githubUrl="https://github.com/suneettipirneni/grain"
            links={[
              {
                type: "icon",
                label: "Package explorer",
                icon: <Compass />,
                text: "Package explorer",
                url: "https://graindoc.dev",
              },
            ]}
            sidebar={{ prefetch: false }}
          >
            {children}
          </DocsLayout>
        </RootProvider>
      </body>
    </html>
  );
}
