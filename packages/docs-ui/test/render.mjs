import { createServer } from "vite";
import { createElement as h } from "react";
import { renderToReadableStream } from "react-dom/server";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

// Use the public TSX entry in Vite's SSR environment, without a DOM or router.
export async function checkRendering() {
  const vite = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    ssr: { noExternal: ["@grain/ui"] },
  });
  try {
    const ui = await vite.ssrLoadModule("/src/index.ts");
    const render = async (element) => {
      const stream = await renderToReadableStream(element, {
        onError(error) {
          throw error;
        },
      });
      await stream.allReady;
      return new Response(stream).text();
    };
    const ref = { target: "client", path: ["Client"] };
    const type = { text: "π | Client", references: [{ span: [5, 11], spelling: "Client", reference: ref }] };
    const signature = {
      text: "login(): π | Client",
      excerpt_references: [{ span: [14, 20], spelling: "Client", reference: ref }],
      result: type.text,
    };
    const symbol = {
      name: "login",
      id: "login",
      kind: "method",
      path: ["Client", "login"],
      signature,
      visibility: "public",
      release: "public",
      documentation: { summary: "Sign in", markdown: "Sign in" },
      source: { file: "client.ts", start: [7, 0], end: [7, 9] },
    };
    // Cold grammars must not delay the link or the example in the first HTML.
    const stream = await renderToReadableStream(
      h(
        ui.DocsProvider,
        { hrefFor: () => "/docs/Client" },
        h(
          "main",
          null,
          h(ui.Signature, { value: signature }),
          h(ui.DocNode, {
            value: { kind: "code-block", text: "new Client()", attributes: { language: "js" } },
          }),
        ),
      ),
    );
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    const first = (await reader.read()).value;
    assert.match(first, /href="\/docs\/Client"[^>]*>Client<\/a>/);
    assert.match(first, /new Client\(\)/);
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += value;
    }
    assert.match(rest, /color:/);
    const html = await render(
      h(
        ui.DocsProvider,
        { hrefFor: (r) => (r?.target === "client" ? "/docs/Client" : undefined) },
        h(ui.Symbol, { value: symbol }),
      ),
    );
    assert.match(html, /Sign in/);
    assert.match(html, /Declaration source/);
    assert.equal(html.match(/href="\/docs\/Client"/g)?.length, 2, html);
    assert.match(html, /client.ts.*7/);
    assert.doesNotMatch(html, /\/npm\/|\/api\//);
    const invalid = await render(
      h(ui.TypeExpression, {
        value: {
          ...type,
          references: [{ ...type.references[0], span: [1, 7], reference: { url: "https://example.com" } }],
        },
      }),
    );
    assert.doesNotMatch(invalid, /href/);
    assert.match(invalid, /π \| Client/);
    const unsafe = await render(
      h(ui.DocNode, { value: { kind: "link", reference: { url: "javascript:alert(1)" }, text: "Unsafe" } }),
    );
    assert.match(unsafe, /Unsafe/);
    assert.doesNotMatch(unsafe, /href|javascript:/);
    const plain = await render(
      h(ui.Parameter, { value: { name: "args", type_text: "string[]", optional: true, variadic: true } }),
    );
    assert.match(plain.replaceAll("<wbr/>", ""), /\.\.\.args/);
    assert.match(plain.replaceAll("<wbr/>", ""), /string\[\]/);
    assert.equal(await render(h(ui.ReturnType, { value: { text: "class Client {}" } })), "");
  } finally {
    await vite.close();
  }
}
