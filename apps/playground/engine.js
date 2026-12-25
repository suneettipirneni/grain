import { parse } from "acorn";
import * as aql from "@graindoc/aql";
import { sqlite } from "@graindoc/client/browser";
import { packageQuery } from "@graindoc/client/database";
import { viewInput } from "./view-input.js";

const { Package, select } = aql;
let database, ready, library;
const searchIndex = new Map();
async function reload() {
  const packages = [];
  const releases = await database.all(
    select({
      name: Package.name,
      version: Package.version,
      ecosystem: Package.ecosystem,
      language: Package.language,
      alias: Package.alias,
      metadata: Package.metadata,
    }).from(Package),
  );
  const pins = database.snapshots();
  for (const p of releases) {
    const coordinate = p.ecosystem + ":" + p.name + "@" + p.version;
    const entry = p.metadata?.entry ?? ".";
    const alias =
      coordinate === "npm:discord.js@14.28.1" && entry === "."
        ? "djs"
        : coordinate === "npm:discord-api-types@0.38.63" && entry === "./v10"
          ? "types"
          : p.alias;
    packages.push({
      name: p.name,
      version: p.version,
      language: p.language,
      ecosystem: p.ecosystem,
      alias,
      key: p.alias,
      coordinate,
      entry,
      pinned: pins.some((r) => r.coordinate === coordinate),
    });
  }
  const snapshots = pins.flatMap((r) =>
    packages.filter((p) => p.coordinate === r.coordinate).map((p) => ({ name: r.name, alias: p.alias })),
  );
  library = { packages, snapshots, saved: true };
  searchIndex.clear();
}
async function open(filename, wasmBinary) {
  const SQL = await initSqlJs({ wasmBinary });
  database = await sqlite(filename, SQL);
  await reload();
}
async function search({ alias, term, limit }) {
  const matches = [],
    needle = term.toLowerCase().trim();
  for (const p of library.packages) {
    if (alias && p.alias !== alias) continue;
    if (!searchIndex.has(p.alias)) {
      const query = database
        .package(p.coordinate, p.entry)
        .exports.select({ path: true, declarations: { kind: true } });
      const rows = await database.all(query);
      const paths = new Map();
      for (const { path, declarations } of rows) {
        if (!path.length) continue;
        const kind = declarations[0]?.kind ?? "export";
        paths.set(JSON.stringify([path, kind]), {
          alias: p.alias,
          path,
          kind,
          label: path.join(".").toLowerCase(),
        });
      }
      searchIndex.set(p.alias, [...paths.values()]);
    }
    for (const row of searchIndex.get(p.alias)) if (row.label.includes(needle)) matches.push(row);
  }
  const rank = (r) => (r.label === needle ? 0 : r.label.startsWith(needle) ? 1 : 2);
  matches.sort(
    (a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.label.localeCompare(b.label),
  );
  return { rows: matches.slice(0, limit), count: matches.length };
}
async function execute(statement, method) {
  if (statement?.selection) {
    if (method !== "all") throw Error("Use db.all to preserve every matching row.");
    const pkg = library.packages.find(
      (p) => p.coordinate === statement.coordinate && (statement.allEntries || p.entry === statement.entryPoint),
    );
    if (!pkg) throw Error("Package unavailable. Open Packages and save the release first.");
    // The table displays 100 rows. Bound body reads before sending results
    // to the UI, while keeping ID slots and exact binding groups intact.
    const filter = statement.declarations;
    if (filter && !filter.ids && (filter.limit === undefined || filter.limit > 101))
      statement = { ...statement, declarations: { ...filter, limit: 101 } };
    if (!statement.path || statement.allEntries)
      return { kind: "rows", rows: await database.all(statement) };
    const rows = await database.all(statement);
    return {
      kind: "selection",
      alias: pkg.alias,
      path: statement.path,
      name: pkg.name,
      version: pkg.version,
      entry: pkg.entry,
      rows,
    };
  }
  if (!statement?.plan) throw Error("Expected an AQL statement.");
  const { plan } = statement;
  if (plan.join && !plan.left.joinKeys.some((k) => k.key === "symbolId" || k.key === "id"))
    throw Error("For this playground, join on symbolId or id.");
  const value = await database[method](statement.limit(Math.min(plan.count ?? 101, 101)));
  const rows = method === "get" ? (value ? [value] : []) : value;
  return { kind: "rows", rows };
}
// Interpret an allowlist of statement builders. No JavaScript execution.
async function evaluate(code) {
  if (code.length > 14000) throw Error("Keep queries under 14,000 characters.");
  const ast = parse(code, { ecmaVersion: 2022, sourceType: "module", locations: true });
  const names = new Map(Object.entries({ ...aql }));
  const builders = new Set([
    aql.select,
    aql.eq,
    aql.ne,
    aql.asc,
    aql.desc,
    aql.inArray,
    aql.on,
    aql.membersOf,
  ]);
  const chain = new Set([
    "where",
    "select",
    "from",
    "orderBy",
    "limit",
    "membersOf",
    "innerJoin",
    "leftJoin",
  ]);
  const db = {};
  names.set("db", db);
  let line,
    ran = false;
  const safe = (key) => !["__proto__", "constructor", "prototype"].includes(key);
  function step(n) {
    line = n.loc.start.line;
    switch (n.type) {
      case "AwaitExpression":
        return step(n.argument);
      case "Literal":
        if (!n.regex && !n.bigint) return n.value;
        break;
      case "ArrayExpression":
        return n.elements.map(step);
      case "ObjectExpression":
        return Object.fromEntries(
          n.properties.map((p) => {
            const key = p.key?.name ?? p.key?.value;
            if (p.computed || p.kind !== "init" || !safe(key)) throw Error("Use simple named properties.");
            return [key, step(p.value)];
          }),
        );
      case "Identifier":
        if (names.has(n.name)) return names.get(n.name);
        throw Error("Unknown name “" + n.name + "”. See Examples for the available queries.");
      case "MemberExpression": {
        const obj = step(n.object),
          key = n.property.name;
        if (!n.computed && safe(key) && Object.hasOwn(obj, key) && typeof obj[key] !== "function")
          return obj[key];
        throw Error("Unknown column or property “" + key + "”.");
      }
      case "CallExpression": {
        const args = n.arguments.map(step),
          c = n.callee;
        if (c.type === "Identifier" && builders.has(names.get(c.name))) return names.get(c.name)(...args);
        if (c.type === "MemberExpression" && !c.computed) {
          const parent = step(c.object),
            key = c.property.name;
          if (parent === db && key === "package") return packageQuery(...args);
          if (parent === db && ["all", "get"].includes(key) && !ran) {
            ran = true;
            return { statement: args[0], method: key };
          }
          if (chain.has(key) && Object.hasOwn(parent, key) && typeof parent[key] === "function")
            return parent[key](...args);
        }
        throw Error("Only AQL builders and one db.get or db.all call are supported.");
      }
    }
    throw Error("Use const declarations and AQL expressions. Arbitrary JavaScript is disabled.");
  }
  try {
    let result;
    for (const node of ast.body) {
      line = node.loc.start.line;
      if (node.type === "ImportDeclaration" && node.source.value === "@graindoc/aql") {
        for (const s of node.specifiers) {
          if (!names.has(s.imported?.name)) throw Error("Unknown AQL import.");
          names.set(s.local.name, names.get(s.imported.name));
        }
      } else if (node.type === "VariableDeclaration" && node.kind === "const") {
        for (const d of node.declarations) {
          if (d.id.type !== "Identifier" || !d.init) throw Error("Use const name = expression.");
          result = step(d.init);
          names.set(d.id.name, result);
        }
      } else if (node.type === "ExpressionStatement") result = step(node.expression);
      else if (node.type !== "EmptyStatement") throw Error("Use const declarations and a final query.");
    }
    if (!ran || !result?.method)
      throw Error("Finish with await db.get(statement) or await db.all(statement).");
    const reply = await execute(result.statement, result.method);
    if (reply.kind === "rows" && reply.rows.length > 100) {
      reply.rows.length = 100;
      reply.capped = true;
    }
    return reply;
  } catch (e) {
    throw Error("Line " + (line || 1) + " · " + e.message);
  }
}
function coordinate(alias) {
  const pkg = library.packages.find((p) => p.alias === alias);
  if (!pkg) throw Error("Unknown stored package");
  return pkg.coordinate;
}
async function operation(data) {
  switch (data.op) {
    case "status":
      return;
    case "view":
      return viewInput(
        database,
        library.packages.find((p) => p.alias === data.alias),
        data,
      );
    case "search":
      return search(data);
    case "export":
      return database.export();
    case "add": {
      await database.save(data.model);
      await reload();
      return data.model.packages.map(
        (p) =>
          library.packages.find(
            (r) =>
              r.name === p.id.name &&
              r.version === p.id.version &&
              r.entry === (p.exports[0]?.entry_point?.path ?? "."),
          )?.alias,
      );
    }
    case "save":
      await database.pin(data.name, data.aliases.map(coordinate));
      break;
    case "remove":
      await database.remove(coordinate(data.alias));
      break;
    case "unpin":
      await database.unpin(data.name);
      break;
    default:
      throw Error("Unknown action");
  }
  await reload();
}
self.onmessage = async ({ data }) => {
  const { id } = data;
  if (data.wasm) {
    ready = open(data.filename, data.wasm);
    return;
  }
  try {
    await ready;
    if (data.op) {
      const reply = await operation(data);
      self.postMessage({ id, reply, library });
      return;
    }
    const start = performance.now();
    const result = await evaluate(data.code);
    const stats = { rowBytes: new TextEncoder().encode(JSON.stringify(result.rows)).length };
    self.postMessage({ id, result, library, stats, ms: Math.max(1, Math.round(performance.now() - start)) });
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
