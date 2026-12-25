import { gunzipSync } from "node:zlib";
import { packageQuery, type Query, type Reader } from "@graindoc/client/database";
import { readHosted } from "@graindoc/client/hosted";
import type { Statement, SelectionPlan, PackageMetadata, PackageRow } from "@graindoc/crawler/aql";
import { connectStorage, openStorage, type Storage } from "@graindoc/crawler/aql/storage";
import { createPackageView } from "@graindoc/crawler";
import { packageIndex } from "./package-index";
import { openPack } from "./pack";
import { pinnedAsset, type Pin } from "./paths";
import { fetchManifest, type ReleaseManifest } from "./manifest";
import { buildPack } from "./extract";

/** One SQLite database can hold multiple immutable releases. Keys belong to the host. */
class ReferenceStore {
  private sql: Storage["sql"];
  constructor(private storage: Storage) {
    this.sql = storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, navigation BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS symbols (
      release INTEGER NOT NULL, id TEXT NOT NULL, block INTEGER NOT NULL,
      position INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (release, id)
    );
    `);
  }

  has(key: string) {
    return this.sql.exec("SELECT 1 FROM releases WHERE key=?", key).toArray().length > 0;
  }

  index(key: string) {
    return this.sql
      .exec<{ navigation: ArrayBuffer }>("SELECT navigation FROM releases WHERE key=?", key)
      .toArray()[0]?.navigation;
  }

  import(key: string, bytes: Uint8Array<ArrayBuffer>) {
    const pack = openPack(bytes);
    const [, , summaries, width] = JSON.parse(gunzipSync(pack.index).toString());
    if (!Array.isArray(summaries) || !Number.isSafeInteger(width) || width < 1) throw Error("Invalid index");
    this.storage.transactionSync(() => {
      const { id } = this.sql
        .exec<{ id: number }>(
          "INSERT INTO releases(key,navigation) VALUES(?,?) RETURNING id",
          key,
          pack.index.slice().buffer,
        )
        .one();
      for (let block = 0; block * width < summaries.length; block++) {
        const rows = gunzipSync(pack.block(block)).toString();
        this.sql.exec(
          `INSERT INTO symbols(release,id,block,position,body)
          SELECT ?,json_extract(value,'$.id'),?,key,value FROM json_each(?)`,
          id,
          block,
          rows,
        );
        if (JSON.parse(rows).length !== Math.min(width, summaries.length - block * width))
          throw Error("Invalid declaration block");
      }
    });
  }

  select(key: string, selection: Query<unknown>) {
    this.sql.exec(
      "CREATE INDEX IF NOT EXISTS aql_routes ON aql_api_exports(snapshot,symbolId,entryPoint,conditions)",
    );
    return readHosted(this.storage, key, selection);
  }

  source(key: string) {
    return openStorage(this.storage, key, () => {
      const { meta, info } = packageIndex(
        JSON.parse(gunzipSync(new Uint8Array(this.index(key)!)).toString()),
      );
      const view = createPackageView(meta, () => {
        throw Error("Use AQL to read declarations");
      });
      return { ...view, metadata: info };
    });
  }
}

export type ReferenceQuery =
  | { pin: Pin; latest: boolean }
  | { key: string; selection: Query<unknown> }
  | { key: string; plan: SelectionPlan; count: number };
type Source = { identity: Omit<PackageRow, "alias">; metadata?: PackageMetadata; key: string };

type Options = {
  compiler: string;
  wasm: WebAssembly.Module;
  assets?: { fetch(url: URL): Promise<Response> };
};

/** One instance per package. Only accept plans built by trusted server code. */
export class PackageDatabase {
  private store: ReferenceStore;
  private latest?: { manifest: ReleaseManifest; expires: number };
  constructor(
    storage: Storage,
    private options: Options,
  ) {
    this.store = new ReferenceStore(storage);
  }
  private async manifest(name: string) {
    if (this.latest && this.latest.manifest.name === name && this.latest.expires > Date.now())
      return this.latest.manifest;
    const manifest = await fetchManifest(name, "latest");
    this.latest = { manifest, expires: Date.now() + 60000 };
    return manifest;
  }
  async query(request: ReferenceQuery): Promise<Source | unknown[]> {
    if ("selection" in request) return this.store.select(request.key, request.selection);
    if ("plan" in request) return this.store.source(request.key).query(request.plan, request.count);
    const { pin, latest } = request;
    const { compiler, wasm, assets } = this.options;
    const manifest = latest ? await this.manifest(pin.name) : undefined;
    const pkg = manifest ? { ...pin, version: manifest.version } : pin;
    const pinned = pinnedAsset(pin, compiler) + ".pack";
    const key = manifest
      ? [
          "v2",
          compiler,
          pkg.name + "@" + pkg.version,
          encodeURIComponent(manifest.integrity),
          encodeURIComponent(pkg.entry),
        ].join("/") + ".pack"
      : pinned;
    if (!this.store.has(key)) {
      let bytes: Uint8Array<ArrayBuffer>;
      if (!manifest && assets) {
        const asset = await assets.fetch(new URL(pinned, "https://docs.invalid"));
        if (!asset.ok) throw Error("Missing pinned release");
        bytes = new Uint8Array(await asset.arrayBuffer());
      } else bytes = await buildPack(wasm, pkg, manifest);
      if (!this.store.has(key)) this.store.import(key, bytes);
    }
    const { identity, metadata } = this.store.source(key);
    return { key, identity, metadata };
  }
}

/** One database for all catalog releases. Package aliases are resource paths. */
export function connectDatabase(
  site: { catalog: readonly Pin[]; pins: readonly Pin[] },
  binding: (name: string) => { query(input: ReferenceQuery): Promise<Source | unknown[]> },
): Reader {
  const releases = [
    ...site.catalog.map((pin) => ({
      name: pin.name,
      alias: "/npm/" + pin.name + "/latest",
      pin,
      latest: true,
    })),
    ...site.pins.map((pin) => ({
      name: pin.name,
      alias: "/npm/" + pin.name + "/" + pin.version,
      pin,
      latest: false,
    })),
  ];
  const relational = connectStorage(releases, async ({ pin, latest }) => {
    const server = binding(pin.name);
    const { key, identity, metadata } = (await server.query({ pin, latest })) as Source;
    return {
      identity,
      metadata,
      query: (plan, count) => server.query({ key, plan, count }) as Promise<unknown[]>,
    };
  });

  async function all<Row>(query: Query<Row> | Statement<Row>): Promise<Row[]> {
    if (!("selection" in query)) return relational.all(query);
    const release = releases.find(
      ({ pin, latest }) => query.coordinate === "npm:" + pin.name + "@" + (latest ? "latest" : pin.version),
    );
    if (!release) return [];
    const { pin, latest } = release;
    const server = binding(pin.name);
    const { key } = (await server.query({ pin, latest })) as Source;
    return server.query({ key, selection: query }) as Promise<Row[]>;
  }
  async function get<Row>(query: Query<Row> | Statement<Row>) {
    return "selection" in query ? (await all(query))[0] : relational.get(query);
  }
  return {
    package: packageQuery,
    all,
    get,
    batch(queries) {
      if (queries.every((query) => "plan" in query)) return relational.batch(queries);
      return Promise.all(queries.map((query) => get(query)));
    },
  };
}
