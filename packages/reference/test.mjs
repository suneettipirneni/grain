import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import manifest from "./package.json" with { type: "json" };

test("all public imports are compiled and have types", async () => {
  for (const [name, file] of Object.entries(manifest.exports)) {
    assert.ok(existsSync(file), file);
    if (!file.endsWith(".js")) continue;
    assert.ok(existsSync(file.replace(/\.js$/, ".d.ts")), file);
    await import(manifest.name + name.slice(1));
  }
  for (const file of readdirSync("dist", { recursive: true })) {
    assert.doesNotMatch(file, /(?<!\.d)\.tsx?$|\.rs$/);
    if (file.endsWith(".js"))
      assert.doesNotMatch(
        readFileSync("dist/" + file, "utf8"),
        /from ["']react-router["']/,
      );
  }
});

test("the precompiled WASI module exports the reference ABI", () => {
  const wasm = new WebAssembly.Module(
    readFileSync(manifest.exports["./worker.wasm"]),
  );
  const names = WebAssembly.Module.exports(wasm).map(({ name }) => name);
  for (const name of ["memory", "reserve", "generate"])
    assert.ok(names.includes(name));
});

import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MemberList,
  MemberItem,
  MemberBody,
  MemberDescription,
  MemberSignature,
} from "@graindoc/reference/members";
import {
  ReferenceGrid,
  ReferenceContent,
  ReferenceSidebar,
  ReferenceBody,
} from "@graindoc/reference/layout";

test("hosts own layout, children and order", () => {
  const html = renderToStaticMarkup(
    h(
      ReferenceGrid,
      { className: "compact", "aria-label": "API" },
      h(ReferenceContent, null, "Article"),
      h(ReferenceSidebar, null, "Navigation"),
    ),
  );
  assert.match(html, /reference-grid compact/);
  assert.match(html, /aria-label="API"/);
  assert.match(html, /Article.*Navigation/);
  assert.doesNotMatch(html, /reference-toolbar/);
  assert.throws(() => renderToStaticMarkup(h(ReferenceBody)), /ReferenceRoot/);
});

test("member parts forward props and support Base UI render composition", () => {
  const html = renderToStaticMarkup(
    h(
      MemberList,
      null,
      h(
        MemberItem,
        null,
        h(
          MemberBody,
          null,
          h(
            MemberDescription,
            { render: h("small"), id: "summary" },
            "Connect",
          ),
          h(MemberSignature, { className: "custom" }, "login()"),
        ),
      ),
    ),
  );
  assert.match(html, /<small[^>]*id="summary"[^>]*>Connect/);
  assert.match(html, /data-slot="member-signature"/);
  assert.match(html, /member-signature custom/);
  assert.doesNotMatch(html, /member-origin/);
});
