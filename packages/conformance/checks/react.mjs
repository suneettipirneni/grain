import {storedReact} from "./stored-react.mjs";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { Writable } from "node:stream";
import { createElement, Suspense } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { createGrainServerClient } from "@graindoc/client/server";
import { bindCatalog, createApiHooks, createGrainClient, useApiNavigation, useApiOverview, useApiPackages, useApiReference, useApiRoute, useApiSymbol } from "@graindoc/react";
import { useApiLookup, useApiDeclaration, useApiPackage, useApiReferenceSummaries, GrainProvider, useGrainClient, defineApiView, useApiView, usePreloadedApiQuery } from "@graindoc/react";
import { ApiStream, createApiRenderer } from "@graindoc/react/stream";
import { loadApiQuery } from "@graindoc/react/preload";
import {
  createApiHooks as createModelHooks, useApiDeclaration as useModelDeclaration, useApiLookup as useModelLookup, useApiDocumentation, useApiNavigation as useModelNavigation, useApiSignature,
  useApiSymbol as useModelSymbol, useApiType, useGrain,
} from "@graindoc/react/model";
import { createDirectorySource } from "@graindoc/server/node";
import { createNextHandlers } from "@graindoc/server/next";
import { extractedSurface } from "./api-surface.mjs";

export const checks = {
  "react-stored-query":storedReact,
  "react-suspense-declaration": async env => {
    const { GET, packageData: { id } } = surfaceArtifacts(env);
    const server = createGrainServerClient(GET, { basePath: "/grain" });
    const record = await server.openDeclaration(id, ["Users"]);
    const initialState = JSON.parse(JSON.stringify(server.dehydrate()));
    function Read() {
      const view = useApiDeclaration(id, ["Users"], {
        hrefFor: (_, symbol) => symbol && "/" + symbol.name,
      });
      assert.equal(view.documentation.links[0].href, "/Base");
      assert.equal(view.signature.text, record.symbol.signature.text);
      assert.equal(view.documentation.summary, record.symbol.documentation.summary);
      assert.equal(useApiSymbol(id, view.symbol.id).symbol, view.symbol);
      assert.equal(useApiNavigation(id, { path: ["Users"] }).matches.length, 1);
      assert.equal(useApiPackage(id), useApiRoute(id, ["Users"]).package);
      assert.ok(useApiOverview(id).package);
      assert.equal(useApiReferenceSummaries(id, { path: ["Users"] })[0].symbol.id, view.symbol.id);
      assert.equal(useApiReference(id, { target: view.symbol.id }), view.symbol);
      return createElement("strong", null, view.symbol.name);
    }
    const page = createElement(GrainProvider, {
      baseUrl: "https://grain.test/grain", initialState, fallback: "Pending",
      fetch: () => assert.fail("Hydration requested an artifact"),
    }, createElement(Read));
    assert.match(await stream(page), /<strong>Users<\/strong>/);
    assert.throws(() => renderToStaticMarkup(createElement(Read)), /GrainProvider/);
    const skipped = createGrainClient("https://grain.test", { fetch: () => assert.fail("Skipped selection fetched") });
    function Empty() {
      assert.equal(useApiSymbol(id), undefined);
      assert.equal(useApiReference(id), undefined);
      return "Empty";
    }
    assert.equal(renderToStaticMarkup(createElement(GrainProvider, { client: skipped }, createElement(Empty))), "Empty");
    const relative = createElement(GrainProvider, { baseUrl: "/grain", fallback: "Opening" }, createElement(Read));
    assert.equal(renderToStaticMarkup(relative), "Opening");
  },
  "typed-catalog": async env => {
    const { GET, packageData: { id } } = surfaceArtifacts(env);
    const file = env.path("grain.gen.ts");
    env.run(["typegen", env.path("react-client-artifacts"), "-o", file]);
    env.run(["typegen", env.path("surface.api.json"), "-o", file, "--check"]);
    const { catalog } = await import(pathToFileURL(file));
    assert.deepEqual(Object.keys(catalog), ["packages"]);
    assert.equal(catalog.packages[id.name], "npm:grain-surface@1.0.0");
    const server = createGrainServerClient(GET, { basePath: "/grain" });
    const api = bindCatalog(server, catalog);
    assert.throws(() => api.openPackage("constructor"), /Unknown or ambiguous/);
    assert.equal(api.openDeclaration(id.name, "Users"), server.openDeclaration(id, ["Users"]));
    const browser = { entryPoint: { path: "./platform", conditions: ["browser", "import"] } };
    assert.equal((await api.openDeclaration(id.name, "Platform", browser)).symbol.name, "Browser");
    const hooks = createApiHooks(catalog);
    const explicit = createApiHooks(catalog, server);
    const local = createModelHooks(catalog);
    function Page() {
      const crawler = useGrain(extractedSurface(env));
      const view = hooks.useApiDeclaration(id.name, "User.id");
      assert.equal(view.symbol.id, local.useApiDeclaration(crawler, id.name, ["User", "id"]).symbol.id);
      assert.equal(explicit.useApiLookup(id.name, "Users").status, "found");
      assert.equal(hooks.useApiNavigation(id.name, { path: "User.id" }).matches[0].symbol.id, view.symbol.id);
      return createElement("b", null, view.symbol.name);
    }
    assert.match(await stream(createElement(GrainProvider, { client: server }, createElement(Page))), /<b>id<\/b>/);
    const query = loadApiQuery(api, { package: id.name, path: "User.id", declaration: true });
    const html = await stream(createElement(ApiStream, { query, children: view => createElement("i", null, view.symbol.name) }));
    assert.match(html, /<i>id<\/i>/);
  },
  "react-path-query": async env => {
    const { GET, packageData: { id } } = surfaceArtifacts(env);
    const requests = [];
    const server = createGrainServerClient(request => {
      requests.push(new URL(request.url).pathname);
      return GET(request);
    }, { basePath: "/grain" });
    const { openDeclaration, lookupDeclaration, subscribe, getRevision, ...legacy } = server;
    for (const client of [server, legacy]) {
      function Choices() {
        const result = useApiLookup(id, ["Platform"], { entryPoint: { path: "./platform" } });
        assert.equal(result.status, "ambiguous");
        assert.equal(result.matches.length, 2);
        assert.equal(useApiLookup(id, ["Unknown"]).status, "missing-export");
        assert.equal(useApiLookup("npm:missing@1", ["Unknown"]).status, "missing-package");
        return "Choose";
      }
      function Reader() {
        const found = useApiLookup(client, id, ["Users"]);
        assert.equal(found.status, "found");
        assert.equal(found.view.symbol, useApiDeclaration(client, id, ["Users"]).symbol);
        return found.view.symbol.name;
      }
      server.refresh();
      requests.length = 0;
      assert.match(await stream(createElement(GrainProvider, { client }, createElement(Choices))), /Choose/);
      assert.ok(!requests.some(path => path.includes("/chunks/")));
      const query = loadApiQuery(client, { package: id, path: ["Users"], declaration: { kind: "class" } });
      const html = await stream(createElement(ApiStream, {
        query, navigation: nav => createElement("nav", null, nav.matches[0].symbol.name),
        children: view => createElement("code", null, view.symbol.name),
      }));
      assert.match(html, /<nav>Users<\/nav>/);
      assert.match(html, /<code>Users<\/code>/);
      assert.match(await stream(createElement(Reader)), /Users/);
      assert.equal(requests.filter(path => path.includes("/chunks/")).length, 1);
    }
  },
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
      const [id] = useApiPackages();
      assert.equal(useApiPackages(shared)[0], id);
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
      assert.equal(useModelDeclaration(crawler, pkg.id, ["Users"]).signature.text, users.signature.text);
      assert.equal(useModelDeclaration(crawler, pkg.id, ["Platform"], { entryPoint: { path: "./platform" } }), undefined);
      const platform = useModelLookup(crawler, pkg.id, ["Platform"], { entryPoint: { path: "./platform" } });
      assert.equal(platform.status, "ambiguous");
      assert.equal(platform.matches.length, 2);
      assert.equal(useModelLookup(crawler, pkg.id, ["Missing"]).status, "missing-export");
      assert.equal(useModelLookup(crawler, "test:missing@1", ["Users"]).status, "missing-package");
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
