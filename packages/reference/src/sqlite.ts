import { gunzipSync } from "node:zlib";
import { connect, type Plan, type Statement } from "@graindoc/crawler/aql";
import { openStorage, type Storage } from "@graindoc/crawler/aql/storage";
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
    if (!Array.isArray(summaries) || !Number.isSafeInteger(width) || width < 1)
      throw Error("Invalid index");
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
        const result = this.sql.exec(
          `INSERT INTO symbols(release,id,block,position,body)
          SELECT ?,json_extract(value,'$.id'),?,key,value FROM json_each(?)`,
          id,
          block,
          rows,
        );
        if (result.rowsWritten !== Math.min(width, summaries.length - block * width))
          throw Error("Invalid declaration block");
      }
    });
  }

  async all(key: string, plan: Plan) {
    const db = connect();
    const source = openStorage(this.storage, key, () => {
      const { meta, info } = packageIndex(
        JSON.parse(gunzipSync(new Uint8Array(this.index(key)!)).toString()),
      );
      const view = createPackageView(meta, () => {
        throw Error("Use AQL to read declarations");
      });
      return { ...view, metadata: info };
    });
    db.attach(source, key);
    return db.all({ plan } as Statement<unknown>, key);
  }
}

export type ReferenceQuery = { pin: Pin; latest: boolean; snapshot?: string; plan: Plan };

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
  async query({ pin, latest, snapshot, plan }: ReferenceQuery) {
    const { compiler, wasm, assets } = this.options;
    const manifest = latest && !snapshot ? await this.manifest(pin.name) : undefined;
    const pkg = manifest ? { ...pin, version: manifest.version } : pin;
    const pinned = pinnedAsset(pin, compiler) + ".pack";
    const key =
      snapshot ??
      (manifest
        ? [
            "v2",
            compiler,
            pkg.name + "@" + pkg.version,
            encodeURIComponent(manifest.integrity),
            encodeURIComponent(pkg.entry),
          ].join("/") + ".pack"
        : pinned);
    if (!this.store.has(key)) {
      if (snapshot && snapshot !== pinned) throw Error("Unknown release");
      let bytes: Uint8Array<ArrayBuffer>;
      if (!manifest && assets) {
        const asset = await assets.fetch(new URL(pinned, "https://docs.invalid"));
        if (!asset.ok) throw Error("Missing pinned release");
        bytes = new Uint8Array(await asset.arrayBuffer());
      } else bytes = await buildPack(wasm, pkg, manifest);
      if (!this.store.has(key)) this.store.import(key, bytes);
    }
    return this.store.all(key, plan);
  }
}

/** AQL builders stay in the server. Only their structured-cloneable plans cross RPC. */
export function connectPackage(
  database: { query(input: ReferenceQuery): Promise<unknown[]> },
  pin: Pin,
  latest: boolean,
  snapshot?: string,
) {
  return {
    async get<Row>({ plan }: Statement<Row>): Promise<Row | undefined> {
      if (plan.count === 0) return;
      const result = await database.query({ pin, latest, snapshot, plan: { ...plan, count: 1 } });
      return result[0] as Row | undefined;
    },
    async all<Row>({ plan }: Statement<Row>): Promise<Row[]> {
      return (await database.query({ pin, latest, snapshot, plan })) as Row[];
    },
  };
}
