import { HeroActions } from "./hero-actions";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Braces,
  FileCode2,
  Cloud,
  NotebookPen,
} from "lucide-react";

export function Hero() {
  return (
    <header className="hero">
      <div>
        <h1>Grain documentation</h1>
        <p>
          Turn TypeScript, Rust, and Python packages into searchable API
          references. Write guides alongside them and host everything yourself.
        </p>
        <HeroActions />
      </div>
      <img src="/layers.svg" alt="" width="320" height="280" />
    </header>
  );
}

const links = [
  [
    FileCode2,
    "Extract a package",
    "Read local declarations, crates, and Python modules.",
    "/extraction",
  ],
  [
    NotebookPen,
    "Write guides in React",
    "Embed signatures and links in your own components.",
    "/writing-guides",
  ],
  [
    Cloud,
    "Host your docs",
    "Publish static pages or serve data on demand.",
    "/hosting",
  ],
  [
    Braces,
    "Build a custom reader",
    "Load packages and resolve symbols with the client.",
    "/client",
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
