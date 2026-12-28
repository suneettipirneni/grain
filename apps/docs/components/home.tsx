import { HeroActions } from "./hero-actions";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Atom, Cloud } from "lucide-react";

export function Hero() {
  return (
    <header className="hero">
      <div>
        <h1>Graindoc documentation</h1>
        <p>
          Turn the types and comments in your library into searchable API pages.
          Build a React reader with Vite and serve it with Hono.
        </p>
        <HeroActions />
      </div>
      <img src="/layers.svg" loading="lazy" alt="" width="320" height="280" />
    </header>
  );
}

const links = [
  [
    Cloud,
    "Export Markdown",
    "Turn a saved model into linked reference pages for your docs site.",
    "/hosting",
  ],
  [
    Atom,
    "Render in React",
    "Display a function and its description in a component you control.",
    "/react",
  ],
] as const;

export function GuideLinks() {
  return (
    <div className="guide-links not-prose">
      {links.map(([Icon, title, detail, href]) => (
        <Link key={href} href={href}>
          <Icon size={20} />
          <strong>{title}</strong>
          <ArrowUpRight size={16} />
          <span>{detail}</span>
        </Link>
      ))}
    </div>
  );
}

const lessons = [
  [
    "/start",
    "Run a TypeScript package",
    "Call findBook(42) and inspect its public signature.",
  ],
  [
    "/update-reference",
    "Document a change",
    "Add ISBN lookup and verify both ways to call the function.",
  ],
  [
    "/reader",
    "Run Vite and Hono",
    "Open the ISBN page and follow its return type in the React reader.",
  ],
  [
    "/react-reader",
    "Build a picker with React hooks",
    "Read the signatures and link each choice to the right overload.",
  ],
  [
    "/publish",
    "Deploy the Hono service",
    "Ship the built app and verify a live declaration.",
  ],
] as const;

export function Lessons() {
  return (
    <ol className="path-list not-prose">
      {lessons.map(([url, title, detail], index) => (
        <li key={url}>
          <Link href={url}>
            <span>{index + 1}</span>
            <div>
              <strong>{title}</strong>
              <p>{detail}</p>
            </div>
            <ArrowRight size={16} />
          </Link>
        </li>
      ))}
    </ol>
  );
}
