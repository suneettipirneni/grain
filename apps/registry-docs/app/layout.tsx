import "@fontsource-variable/jetbrains-mono/wght.css";
import "@fontsource-variable/inter/wght.css";
import { LibraryProvider, SiteHeader } from "../components/library";
import "./styles.css";
import "./home.css";
import "./reference.css";
import "./package-search.css";
import "./code.css";
import "./tables.css";
import "./skeleton.css";

export const metadata = {
  title: { default: "Grain · Package API explorer", template: "%s · Grain" },
  description: "Search npm, crates.io and PyPI and explore API documentation, types, and dependencies.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // The CSS optimizer drops the WebKit prefix. iOS needs it to keep long
  // scrollable signatures at their authored size while still allowing zoom.
  return (
    <html lang="en" suppressHydrationWarning style={{ WebkitTextSizeAdjust: "100%", textSizeAdjust: "100%" }}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{document.documentElement.dataset.theme=localStorage.getItem("grain.theme")==="dark"?"dark":"light"}catch{}',
          }}
        />
      </head>
      <body>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <LibraryProvider>
          <SiteHeader />
          {children}
        </LibraryProvider>
      </body>
    </html>
  );
}
