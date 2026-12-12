"use client";

import { Expand, X } from "lucide-react";
import { useRef } from "react";

type Still = { image: string; caption: string };

export function Screenshot({ image, caption }: Still) {
  const dialog = useRef<HTMLDialogElement>(null);
  const src = "/lessons/" + image + ".png";
  return (
    <figure className="lesson not-prose">
      <button
        type="button"
        aria-label={"Enlarge screenshot. " + caption}
        onClick={() => dialog.current?.showModal()}
      >
        <img src={src} alt={caption} loading="lazy" width="1104" height="704" />
        <Expand size={30} />
      </button>
      <figcaption>{caption}</figcaption>
      <dialog
        ref={dialog}
        aria-label={caption}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <button
          type="button"
          aria-label="Close screenshot"
          onClick={() => dialog.current?.close()}
        >
          <X size={20} />
        </button>
        <img src={src} alt={caption} loading="lazy" width="1104" height="704" />
      </dialog>
    </figure>
  );
}

const lessons = {
  lookup: {
    path: "catalog/@example~catalog/findBook/1",
    title: "Read a declaration",
    image: "number",
    steps: [
      "Open the catalog. The first findBook overload accepts a numeric ID.",
      "Select findBook (2). Its isbn parameter is a string.",
      "Open Book under Referenced declarations to see the returned interface.",
      "Choose normalize_title in catalog-tools. The signature now uses Python annotations.",
    ],
  },
  chain: {
    path: "build-100/@shop~web/display",
    title: "Follow a title through three languages",
    image: "display",
    steps: [
      "Start on display in @shop/web under build-100.",
      "Follow normalize_title into the Python package. It strips surrounding whitespace.",
      "Follow title_length to see the Rust function that counts characters.",
      "Open Book. Its declaration belongs to @shop/catalog version 1.0.0.",
    ],
  },
  compare: {
    path: "build-100/shop-core/title_length",
    title: "Check both sides of a release",
    image: "rust-before",
    steps: [
      "Open title_length in build-100 and note the catalog version in the sidebar.",
      "Switch to build-110. The Rust function is unchanged and the catalog now shows 1.1.0.",
      "Follow Book to verify the new declaration ID.",
      "Select build-100 on that same page to read the original 1.0.0 interface.",
    ],
  },
};

export function Walkthrough({ id }: { id: keyof typeof lessons }) {
  const { image, title, steps } = lessons[id];
  return (
    <figure className="lesson not-prose">
      <video
        controls
        playsInline
        preload="none"
        aria-label={title}
        poster={"/lessons/" + image + ".png"}
        src={"/lessons/" + id + ".webm"}
      />
      <figcaption>
        <div className="lesson-title">
          <strong>{title}</strong>
          <a
            href={"/demo/index.html#/docs/" + lessons[id].path}
            target="_blank"
            rel="noreferrer"
          >
            Try in browser ↗
          </a>
        </div>
        <details>
          <summary>Read the walkthrough</summary>
          <ol>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </details>
      </figcaption>
    </figure>
  );
}
