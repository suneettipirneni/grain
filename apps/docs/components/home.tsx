import { HeroActions } from "./hero-actions";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Atom, Cloud } from "lucide-react";

export function Hero() {
  return (
    <header className="hero">
      <div>
        <h1>Graindoc documentation</h1>
        <p>
          Publish searchable API docs or show a single function in your React
          app. Start with TypeScript, Rust, or Python.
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
    "Host API docs",
    "Build a searchable website and publish one folder to a static host.",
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
    "/quickstart",
    "Read your first declaration",
    "Compare two overloads and change a source comment.",
  ],
  [
    "/polyglot",
    "Connect three languages",
    "Follow one reference from TypeScript to Python and Rust.",
  ],
  [
    "/releases",
    "Ship a package update",
    "Verify old bookmarks and new links side by side.",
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
