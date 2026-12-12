import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { createElement, Suspense } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { createGrainServerClient } from "@graindocs/client/server";
import { createGrainClient, useApiNavigation, useApiOverview, useApiPackages, useApiReference, useApiRoute, useApiSymbol } from "@graindocs/react";
import { GrainProvider, useGrainClient, defineApiView, useApiView, usePreloadedApiQuery } from "@graindocs/react";
import { ApiStream, createApiRenderer } from "@graindocs/react/stream";
import { loadApiQuery } from "@graindocs/react/preload";
import {
  useApiDocumentation, useApiNavigation as useModelNavigation, useApiSignature,
  useApiSymbol as useModelSymbol, useApiType, useGrain,
} from "@graindocs/react/model";
import { createDirectorySource } from "@graindocs/server/node";
import { createNextHandlers } from "@graindocs/server/next";
import { extractedSurface } from "./api-surface.mjs";

export const checks = {
  "react-client-context": async env => {
    const { GET, packageData } = surfaceArtifacts(env);
    let reads = 0;
    const client = createGrainServerClient(request => {
      reads++;
      return GET(request);
    }, { basePath: "/grain" });
    const other = createGrainClient("https://grain.test/other");
    function PackageName() {
      const shared = useGrainClient();
      assert.equal(shared, client);
      const [id] = useApiPackages(shared);
      return createElement("span", {}, id.name);
    }
    function Nested() {
      assert.equal(useGrainClient(), other);
      return null;
    }
    assert.throws(() => renderToStaticMarkup(createElement(PackageName)), /useGrainClient.*GrainProvider/);
    const html = await stream(createElement(GrainProvider, { client },
      createElement(PackageName),
      createElement(GrainProvider, { client: other }, createElement(Nested)),
      createElement(PackageName),
    ));
    assert.equal(html.split(`<span>${packageData.id.name}</span>`).length - 1, 2);
    assert.equal(reads, 1);
  },
  "react-stream-renderer": async env => {
    const { packageData, GET } = surfaceArtifacts(env);
    const ready = Promise.withResolvers();
    const started = Promise.withResolvers();
    const requests = [];
    const client = createGrainServerClient(async request => {
      requests.push(new URL(request.url).pathname);
      await started.promise;
      return GET(request);
    }, { basePath: "/grain" });
    let loads = 0;
    const renderer = createApiRenderer(() => {
      loads++;
      started.resolve();
      return ready.promise;
    });
    const symbol = packageData.symbols.find(s => s.name === "Users").id;
    const query = loadApiQuery(client, { package: packageData.id, path: ["Users"], symbol, renderer });
    await Promise.resolve();
    assert.equal(loads, 1, "renderer starts before the first render or artifact response");
    renderer.preload();
    const page = createElement("main", null, createElement(ApiStream, {
      query,
      transition: true,
      navigation: nav => createElement("nav", null, nav.matches[0].symbol.name),
      fallback: createElement("p", null, "Loading declaration"),
      children: (view, format) => createElement("pre", null, format(view.symbol.name)),
    }));
    let received = "";
    const timeout = setTimeout(() => ready.reject(new Error("Navigation waited for the renderer")), 5000);
    try {
      const html = await stream(page, text => {
        received += text;
        if (received.includes("<nav>Users</nav>")) ready.resolve(name => "Rendered " + name);
      });
      assert.match(html, /<p[^>]*>Loading declaration<\/p>/);
      assert.match(html, /grain-reveal/);
      assert.match(html, /<nav>Users<\/nav>.*<pre[^>]*>Rendered Users<\/pre>/s);
      assert.equal(loads, 1);
      assert.equal(requests.length, 3);
    } finally {
      clearTimeout(timeout);
    }

    let attempts = 0;
    const retry = createApiRenderer(() => {
      if (!attempts++) throw new Error("Renderer unavailable");
      return "ready";
    });
    retry.preload();
    await assert.rejects(retry.load(), /Renderer unavailable/);
    assert.equal(await retry.load(), "ready");
  },
  "react-preloaded-views": async env => {
    const { packageData, GET } = surfaceArtifacts(env);
    const requested = [];
    const client = createGrainServerClient(request => {
      requested.push(new URL(request.url).pathname);
      return GET(request);
    }, { basePath: "/grain" });
    const nameView = defineApiView(view => view.symbol.name);
    const symbolId = packageData.symbols.find(symbol => symbol.name === "Users").id;
    const query = loadApiQuery(client, { package: packageData.id, path: ["Users"], symbol: symbolId });
    function Label({ reference }) {
      return createElement("span", {}, useApiView(nameView, reference));
    }
    function Page() {
      const data = usePreloadedApiQuery(query);
      assert.equal(data.navigation.matches[0].symbol.name, "Users");
      return createElement(Label, { reference: data.symbol });
    }
    assert.match(await stream(createElement(Page)), /<span>Users<\/span>/);
    assert.equal(requested.length, 3);
    assert.ok(requested[2].startsWith("/grain/chunks/"));
  },
  "hosted-react-client": async env => {
    const { packageData, GET } = surfaceArtifacts(env);
    const requested = [];
    const origin = "https://grain.test";
    const client = createGrainClient(`${origin}/grain`, {
      fetch: (input, options) => {
        requested.push(input.pathname);
        return GET(new Request(input, options));
      },
    });
    function Packages() {
      const [id] = useApiPackages(client);
      assert.deepEqual(id, packageData.id);
      return createElement("span", {}, id.name);
    }
    await stream(createElement(Packages));
    assert.deepEqual(requested, ["/grain/manifest.json"]);

    function Navigation() {
      const nav = useApiNavigation(client, packageData.id, { path: ["Users"] });
      return createElement("a", {}, nav.matches[0]?.symbol.name);
    }
    assert.match(await stream(createElement(Navigation)), /<a>Users<\/a>/);
    assert.equal(requested.length, 2);
    assert.ok(requested[1].startsWith("/grain/packages/"));

    const symbolId = packageData.symbols.find(symbol => symbol.name === "Users").id;
    function Declaration() {
      const view = useApiSymbol(client, packageData.id, symbolId, (_, symbol) => symbol ? `/api/${symbol.name}` : undefined);
      assert.equal(view.documentation.links[0].href, "/api/Base");
      return createElement("code", {}, view.inheritedMembers[0].signature.result?.parts.map(part => part.text).join(""));
    }
    assert.match(await stream(createElement(Declaration)), /<code>User[^<]*<\/code>/);
    assert.equal(requested.length, 3);
    assert.ok(requested[2].startsWith("/grain/chunks/"));

    function Reference() {
      const symbol = useApiReference(client, packageData.id, { target: symbolId });
      return createElement("a", {}, symbol?.name);
    }
    assert.match(await stream(createElement(Reference)), /<a>Users<\/a>/);
    assert.equal(requested.length, 3);
  },
  "react-server-client-handoff": async env => {
    const { packageData, GET } = surfaceArtifacts(env);
    const server = createGrainServerClient(GET, { basePath: "/grain" });
    const id = packageData.id;
    const navigation = await server.openPackage(id);
    const users = navigation.lookup(["Users"])[0].symbol;
    assert.equal((await server.symbol(id, users.id)).name, "Users");
    const initialState = JSON.parse(JSON.stringify(server.dehydrate()));
    assert.equal(Object.keys(initialState.artifacts).length, 3);
    const browser = createGrainClient("https://grain.test/grain", {
      initialState,
      fetch: () => assert.fail("Rendering the prefetched declaration should not request artifacts"),
    });
    function Declaration() {
      const item = useApiNavigation(browser, id, { path: ["Users"] }).matches[0].symbol;
      const view = useApiSymbol(browser, id, item.id);
      return createElement("h1", {}, view.symbol.name);
    }
    assert.match(await stream(createElement(Declaration)), /<h1>Users<\/h1>/);
    function Route() {
      const view = useApiRoute(browser, id, ["Users"]);
      assert.ok(useApiOverview(browser, id).package.lookup(["Users"]).length);
      return createElement("h2", {}, view.package.lookup(["Users"])[0].symbol.name);
    }
    assert.match(await stream(createElement(Route)), /<h2>Users<\/h2>/);
  },
  "react-consumer-hooks": env => {
    const model = extractedSurface(env);
    const [pkg] = model.packages;
    const hrefFor = (_, symbol) => symbol ? `/api/${symbol.name}` : undefined;
    function Page() {
      const crawler = useGrain(model);
      const navigation = useModelNavigation(crawler, pkg.id, { path: ["Users"] });
      const users = useModelSymbol(crawler, navigation.matches[0]?.symbol?.id, hrefFor);
      const feed = useModelSymbol(crawler, crawler.lookup(pkg.id, ["Feed"])[0].symbol.id, hrefFor);
      const documentation = useApiDocumentation(crawler, users.symbol.documentation, hrefFor);
      const inherited = users.inheritedMembers.find(entry => entry.declaration.symbol.name === "find");
      const signature = useApiSignature(crawler, inherited.member.signature, hrefFor);
      const payload = useApiType(crawler, feed.events[0].event.parameters[0].type, hrefFor);
      assert.equal(navigation.entryPoints.length, 3);
      assert.equal(inherited.declaration.href, "/api/find");
      assert.equal(payload.parts[0].targets[0].symbol.name, "User");
      assert.equal(documentation.links[0].href, "/api/Base");
      assert.equal(useModelSymbol(crawler, "missing"), undefined);
      const untrusted = useApiDocumentation(crawler, { markdown: "", summary: "", content: [
        { kind: "link", text: "unsafe", reference: { url: "javascript:alert(1)" } },
        { kind: "link", text: "manual", reference: { url: "https://example.org/api" } },
        { kind: "link", text: "override", reference: { url: "https://example.org/api", link_url: "/guide#api" } },
        { kind: "link", text: "unsafe override", reference: { url: "https://example.org/api", link_url: "//other.test/api" } },
      ] });
      assert.equal(untrusted.content[0].link.href, undefined);
      assert.equal(untrusted.content[1].link.href, "https://example.org/api");
      assert.equal(untrusted.content[2].link.href, "/guide#api");
      assert.equal(untrusted.content[3].link.href, "https://example.org/api");
      return createElement("code", {}, signature.excerpt.parts.map((part, index) =>
        part.targets.length === 1 && part.targets[0].href
          ? createElement("a", { key: index, href: part.targets[0].href }, part.text)
          : part.text));
    }
    assert.match(renderToStaticMarkup(createElement(Page)), /find\(key: <a href="\/api\/User">User<\/a>/);
  },
};

function surfaceArtifacts(env) {
  return env.memo("react-client-artifacts", () => {
    const [packageData] = extractedSurface(env).packages;
    const directory = env.path("react-client-artifacts");
    env.run(["fragment", env.path("surface.api.json"), "-o", directory]);
    const { GET } = createNextHandlers({ source: createDirectorySource(directory), basePath: "/grain" });
    return { packageData, GET };
  });
}

function stream(element, onChunk) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const destination = new Writable({
      write(chunk, _, next) { chunks.push(chunk); onChunk?.(chunk.toString()); next(); },
    });
    destination.on("finish", () => resolve(Buffer.concat(chunks).toString("utf8")));
    destination.on("error", reject);
    const stream = renderToPipeableStream(createElement(Suspense, { fallback: "Loading…" }, element), {
      onShellReady: () => stream.pipe(destination),
      onError: reject,
    });
  });
}
