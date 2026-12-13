import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import ts from "typescript";

// Query the editor itself. A type can reject a typo and still offer no
// suggestions at the cursor.
test("generated catalog completes package-specific public paths and rejects invalid calls", () => {
  const reader = resolve(import.meta.dirname, "..", "catalog-reader.ts");
  const source = `
    import { bindCatalog, createApiHooks, createGrainClient, loadApiQuery } from "@graindocs/react";
    import { createGrainServerClient } from "@graindocs/client/server";
    import { createApiHooks as createLocalHooks, useGrain } from "@graindocs/react/model";
    import { catalog } from "./lib/grain.gen";
    const { useApiDeclaration, useApiLookup, useApiNavigation } = createApiHooks(catalog);
    const api = bindCatalog(createGrainClient("/sample"), catalog);
    const server = bindCatalog(createGrainServerClient("https://example.com"), catalog);
    server.client.dehydrate();
    const local = createLocalHooks(catalog);
    const crawler = useGrain({});
    useApiDeclaration("/*package*/@example/catalog", "/*member*/Book.title");
    useApiLookup("@example/catalog", ["Book", "/*segment*/title"]);
    useApiNavigation("catalog-tools", { path: "normalize_title" });
    api.openDeclaration("catalog-tools", "/*python*/normalize_title");
    api.openDeclaration("@example/catalog", "findBook", { kind: "function", overload: 2 });
    local.useApiDeclaration(crawler, "@example/catalog", ["Book", "title"]);
    server.lookupDeclaration("npm:@example/catalog@1.0.0", "findBook", { overload: 1 });
    loadApiQuery(server, { package: "@example/catalog", path: "findBook", declaration: { overload: 1 } });
    // @ts-expect-error unknown name
    api.openPackage("@example/catlog");
    // @ts-expect-error wrong package
    useApiDeclaration("@example/catalog", "normalize_title");
    // @ts-expect-error invalid member
    useApiLookup("@example/catalog", ["Book", "titel"]);
    // @ts-expect-error the class is an interface
    useApiDeclaration("@example/catalog", "Book", { kind: "class" });
    // @ts-expect-error only two overloads
    api.openDeclaration("@example/catalog", ["findBook"], { overload: 3 });
    // @ts-expect-error invalid lookup
    server.lookupDeclaration("catalog-tools", "Book.title");
    // @ts-expect-error invalid stream path
    loadApiQuery(server, { package: "catalog-tools", path: "findBook", declaration: true });
    // @ts-expect-error invalid stream overload
    loadApiQuery(server, { package: "@example/catalog", path: "findBook", declaration: { overload: 3 } });
    // @ts-expect-error no untyped fallback for a local model
    local.useApiDeclaration(crawler, "catalog-tools", "Book");
  `;
  const positions = new Map();
  let removed = 0;
  const file = source.replace(/\/\*(\w+)\*\//g, (match, key, index) => {
    positions.set(key, index - removed);
    removed += match.length;
    return "";
  });
  const service = ts.createLanguageService({
    ...ts.sys,
    getCompilationSettings: () => ({
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      skipLibCheck: true,
      types: [],
    }),
    getScriptFileNames: () => [reader],
    getScriptVersion: () => "1",
    getScriptSnapshot: path => {
      const value = path === reader ? file : ts.sys.readFile(path);
      return value === undefined ? undefined : ts.ScriptSnapshot.fromString(value);
    },
    getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
  });
  try {
    const errors = [...service.getSyntacticDiagnostics(reader), ...service.getSemanticDiagnostics(reader)];
    assert.deepEqual(errors.map(error => ts.flattenDiagnosticMessageText(error.messageText, "\n")), []);
    function suggestions(key) {
      const offset = positions.get(key);
      return service.getCompletionsAtPosition(reader, offset, {})?.entries.map(item => item.name) ?? [];
    }
    assert.ok(suggestions("package").includes("@example/catalog"));
    assert.ok(suggestions("member").includes("Book.title"));
    assert.deepEqual(suggestions("segment"), ["title"]);
    assert.deepEqual(suggestions("python"), ["normalize_title"]);
  } finally {
    service.dispose();
  }
});
