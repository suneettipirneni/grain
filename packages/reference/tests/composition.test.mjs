import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocsLink, DocsProvider } from "@graindoc/reference";
import { MemberRow, MemberLink } from "@graindoc/reference/members";

test("server and presentation imports stand alone without a framework", () => {
  execFileSync(process.execPath, [
    "--input-type=module",
    "-e",
    `
    import { registerHooks } from "node:module";
    let server = true;
    registerHooks({
      resolve(specifier, context, resolve) {
        if (/^(@tanstack\\/|next(?:\\/|$)|hono(?:\\/|$)|cloudflare:)/.test(specifier) ||
            (server && /^react(?:-dom)?(?:\\/|$)/.test(specifier))) throw Error(specifier);
        return resolve(specifier, context);
      }
    });
    await import("@graindoc/reference/server");
    server = false;
    await import("@graindoc/reference");
    await import("@graindoc/reference/layout");
    await import("@graindoc/reference/members");
  `,
  ]);
});

test("SSR defaults to real anchors and allows host links and local render overrides", () => {
  const Link = (props) => h("a", { ...props, "data-host": "yes" });
  const link = h(MemberLink, { href: "/api", className: "extra" }, "Client");
  assert.match(renderToStaticMarkup(link), /<a [^>]*href="\/api"/);
  const html = renderToStaticMarkup(
    h(
      DocsProvider,
      { Link },
      h(DocsProvider, null, link),
      h(DocsLink, { href: "https://example.com" }, "external"),
      h(DocsLink, { href: "//example.com" }, "external"),
      h(DocsLink, { href: "/file", download: true }, "file"),
      h(
        MemberRow,
        { render: h("a", { href: "/custom", className: "local" }), "aria-label": "custom" },
        "custom",
      ),
      h(
        MemberLink,
        { href: "/override", render: (props) => h("a", { ...props, "data-local": "yes" }) },
        "other",
      ),
    ),
  );
  assert.equal(html.match(/data-host/g)?.length, 1);
  assert.match(html, /member-row extra/);
  assert.match(html, /<a [^>]*aria-label="custom"[^>]*>custom<\/a>/);
  assert.match(html, /local member-row|member-row local/);
  assert.match(html, /data-local="yes"/);
});

test("navigation and rendering share ancestry for the same AQL symbol across wrappers", async () => {
  const { prepareAncestry } = await import("@graindoc/reference/components/type-ancestry");
  const view = { meta: { language: "typescript" } };
  const symbol = { id: "Guild", signature: {} };
  const tree = prepareAncestry(view, { ...symbol, package: { name: "discord.js" } });
  await tree.promise;
  assert.equal(prepareAncestry(view, symbol), tree);
  assert.notEqual(prepareAncestry({ ...view }, symbol), tree);
});

test("ancestry reads only referenced local declaration signatures", async () => {
  const { prepareAncestry } = await import("@graindoc/reference/components/type-ancestry");
  const reads = [];
  const view = {
    meta: { language: "typescript", symbols: [{ id: "Base" }, { id: "Other" }] },
    async symbol(id) {
      reads.push(id);
      return { id, signature: {} };
    },
  };
  const edge = { type: { text: "Base", references: [{ span: [0, 4], reference: { target: "Base" } }] } };
  const tree = prepareAncestry(view, { id: "Child", signature: { heritage: [edge] } });
  await tree.promise;
  assert.deepEqual(reads, ["Base"]);
});
