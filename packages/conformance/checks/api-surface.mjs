import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createCrawler } from "@graindocs/crawler";

export function extractedSurface(env) {
  return env.memo("api-surface", () => {
    env.write("surface-package.json", { name: "grain-surface", version: "1.0.0", types: "surface.d.ts" });
    writeFileSync(env.path("surface.d.ts"), `
      export interface User { id: string }
      export interface Options { enabled: boolean }
      export declare class Base<T> {
        /** Finds the item by key. */
        find(key: T): T | undefined;
        protected value: T;
        private secret: T;
      }
      declare class EventEmitter<Events> {}
      interface UserEvents {
        received: [payload: User, verbose?: boolean, ...rest: User[]];
      }
      export declare class Feed extends EventEmitter<UserEvents> {}
      export declare class LegacyFeed {
        on<Event extends keyof UserEvents>(event: Event, listener: (...args: UserEvents[Event]) => void): this;
      }
      /** A concrete view of {@link Base}. */
      export declare class Users extends Base<User> {}
      export declare class Names extends Base<string> {}
      /** @param [enabled=false] Controls the feed. */
      export declare function configure(enabled?: boolean): User;
    `);
    writeFileSync(env.path("browser.d.ts"), `
      export { User } from "./surface";
      export interface Browser { window: string }
      export interface Options { window: string }
      export { Browser as Platform };
    `);
    writeFileSync(env.path("server.d.ts"), `
      export { User } from "./surface";
      export interface Server { process: string }
      export interface Options { process: string }
      export { Server as Platform };
    `);
    env.write("surface-grain.json", {
      input: {
        language: "typescript", manifest: "surface-package.json", typescript: env.compiler(),
        entry_points: [
          { path: "./platform", conditions: ["browser", "import"], file: "browser.d.ts" },
          { path: "./platform", conditions: ["node"], file: "server.d.ts" },
        ],
      },
      outputs: { model: { path: "surface.api.json", include_referenced: true }, markdown: { path: "surface-docs" } },
    });
    env.run(["run", "--config", env.path("surface-grain.json")]);
    return env.json("surface.api.json");
  });
}

export const checks = {
  "conditional-entry-points": env => {
    const model = extractedSurface(env);
    const crawler = createCrawler(model);
    const [pkg] = model.packages;
    const entryPoint = { path: "./platform", conditions: ["import", "browser"] };
    assert.equal(crawler.entryPoints(pkg.id).length, 3);
    assert.equal(crawler.lookup(pkg.id, ["Platform"]).length, 0);
    assert.equal(crawler.lookup(pkg.id, ["Platform"], { entryPoint })[0].symbol.name, "Browser");
    assert.equal(crawler.lookup(pkg.id, ["Platform"], { entryPoint: { path: "./platform" } }).length, 2);
    const [root] = crawler.lookup(pkg.id, ["User"]);
    const [alternate] = crawler.lookup(pkg.id, ["User"], { entryPoint });
    assert.equal(alternate.symbol.id, root.symbol.id);
    assert.equal(crawler.exportsOf(root.symbol.id).length, 3);
    const primary = crawler.lookup(pkg.id, ["Options"])[0].symbol;
    const options = crawler.lookup(pkg.id, ["Options"], { entryPoint: { path: "./platform" } })
      .map(route => route.symbol);
    assert.equal(primary.id, "npm:grain-surface@1.0.0#Options:interface");
    assert.equal(new Set([primary.id, ...options.map(symbol => symbol.id)]).size, 3);
    assert.ok(options.every(symbol => symbol.overload === undefined));
    assert.ok(crawler.children(pkg.id, [], { entryPoint }).some(entry => entry.export.path[0] === "Platform"));
    assert.ok([...crawler.walk(pkg.id, { entryPoint })].every(entry => entry.export.entry_point.path === "./platform"));
  },
  "entry-point-link-ambiguity": env => {
    const model = extractedSurface(env);
    const pkg = model.packages[0].id;
    const id = "pypi:portable-docs@1.0#entry:function";
    const selector = (path, conditions) => ({
      package: pkg, path: [path], entry_point: { path: "./platform", conditions }, absolute: true,
    });
    env.write("portable-entry.api.json", {
      format_version: 1,
      packages: [{
        id: { ecosystem: "pypi", name: "portable-docs", version: "1.0" },
        language: "python",
        exports: [{ path: ["entry"], target: { target: id } }],
        symbols: [{
          id, name: "entry", path: ["entry"], kind: "function", release: "public", visibility: "public",
          signature: {
            text: "def entry()",
            references: [selector("Platform"), selector("Platform", ["import", "browser"]), selector("User")],
          },
          documentation: { markdown: "", summary: "" },
          inherited_members: [{ target: selector("Platform", ["node"]) }],
          events: [{
            name: "render", parameters: [{
              name: "value", type_text: "User", default: { text: "None", origin: "source" },
              type: { text: "User", references: [{ spelling: "User", span: [0, 4], reference: selector("User") }] },
            }],
          }],
        }],
      }],
    });
    env.run(["link", env.path("portable-entry.api.json"), env.path("surface.api.json"), "-o", env.path("surface-linked.json")]);
    const crawler = createCrawler(env.json("surface-linked.json"));
    const [ambiguous, exact, shared] = crawler.symbol(id).signature.references;
    assert.equal(ambiguous.target, undefined);
    assert.equal(crawler.resolve(exact).name, "Browser");
    assert.equal(crawler.resolve(shared).name, "User");
    assert.equal(crawler.inheritedMembers(id)[0].symbol.name, "Server");
    const [parameter] = crawler.events(id)[0].event.parameters;
    assert.equal(parameter.default.text, "None");
    assert.equal(crawler.resolveType(parameter.type).parts[0].targets[0].symbol.name, "User");
  },
  "inherited-member-signatures": env => {
    const model = extractedSurface(env);
    const crawler = createCrawler(model);
    const users = model.packages[0].symbols.find(symbol => symbol.name === "Users");
    const members = crawler.inheritedMembers(users.id);
    const names = model.packages[0].symbols.find(symbol => symbol.name === "Names");
    const siblings = crawler.inheritedMembers(names.id);
    assert.equal(siblings.find(view => view.symbol?.name === "value").member.signature.result, "string");
    assert.equal(members.find(view => view.symbol?.name === "value").member.signature.result, "User");
    assert.equal(siblings.find(view => view.symbol?.name === "find").member.signature.parameters[0].type_text, "string");
    assert.ok(!members.some(view => view.symbol?.name === "secret"));
    assert.ok(members.some(view => view.symbol?.name === "value"));
    const { member, symbol } = members.find(view => view.symbol?.name === "find");
    assert.equal(symbol.documentation.summary, "Finds the item by key.");
    assert.equal(member.signature.parameters[0].type_text, "User");
    assert.match(member.signature.result_type.text, /^User(?: \| undefined)?$/);
    const linked = crawler.resolveSignature(member.signature).parts.flatMap(part => part.targets);
    assert.deepEqual(linked.flatMap(({ symbol }) => symbol ? [symbol.name] : []), ["User", "User"]);
    if (member.signature.result_type.text.endsWith(" | undefined")) {
      assert.ok(linked.some(({ reference }) => reference.kind === "builtin" && reference.path[0] === "undefined"));
    }
    assert.ok(!model.packages[0].symbols.some(symbol => symbol.path.join(".") === "Users.find"));
  },
  "structured-default-values": env => {
    const [pkg] = extractedSurface(env).packages;
    const configure = pkg.symbols.find(symbol => symbol.name === "configure");
    assert.deepEqual(configure.signature.parameters[0].default, { text: "false", origin: "documentation" });
  },
  "event-payload-types": env => {
    const model = extractedSurface(env);
    const crawler = createCrawler(model);
    const feed = model.packages[0].symbols.find(symbol => symbol.name === "Feed");
    const [{ event, symbol }] = crawler.events(feed.id);
    assert.equal(event.name, symbol.name);
    assert.deepEqual(event.parameters.map(parameter => parameter.name), ["payload", "verbose", "rest"]);
    assert.equal(event.parameters[1].optional, true);
    assert.equal(event.parameters[2].variadic, true);
    const { parts } = crawler.resolveType(event.parameters[2].type);
    assert.equal(parts.find(part => part.text === "User").targets[0].symbol.name, "User");
    const legacy = model.packages[0].symbols.find(symbol => symbol.name === "LegacyFeed");
    assert.deepEqual(crawler.events(legacy.id)[0].event, event);
  },
};
