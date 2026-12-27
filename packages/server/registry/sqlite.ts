import { parseApiModel, type ApiModel } from "@graindoc/model";
import { packageQuery, type Query } from "@graindoc/client/database";
import { hostedReader } from "@graindoc/client/hosted";
import type { Statement, SelectionPlan, PackageMetadata, PackageRow } from "@graindoc/crawler/aql";
import { connectStorage, openStorage, type Storage } from "@graindoc/crawler/aql/storage";
import { createPackageView } from "@graindoc/crawler";
import { type Pin } from "./paths";
import { fetchManifest, type ReleaseManifest } from "./manifest";
import { extractPackage } from "./extract";

/** One SQLite database can hold multiple immutable releases. Keys belong to the host. */
class ReferenceStore {
  private sql: Storage["sql"];
  readonly select: ReturnType<typeof hostedReader>;
  constructor(private storage: Storage) {
    this.sql = storage.sql;
    this.select = hostedReader(storage);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, navigation BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS symbols (
      release INTEGER NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (release, id)
    );
    `);
  }

  has(key: string) {
    return this.sql.exec("SELECT 1 FROM releases WHERE key=?", key).toArray().length > 0;
  }

  import(key: string, input: ApiModel, pin: Pin) {
    const { packages } = parseApiModel(input);
    const [pkg] = packages;
    if (packages.length !== 1 || pkg.id.ecosystem !== "npm" || pkg.id.name !== pin.name || pkg.id.version !== pin.version)
      throw Error("Unexpected package identity");
    const { symbols, ...meta } = pkg;
    const summaries = symbols.map(({ id, name, kind, path, parent, visibility, release, hidden, overload }) =>
      ({ id, name, kind, path, parent, visibility, release, hidden, overload }));
    const navigation = JSON.stringify({ ...meta, symbols: summaries });
    this.storage.transactionSync(() => {
      const { id } = this.sql.exec<{ id: number }>(
        "INSERT INTO releases(key,navigation) VALUES(?,?) RETURNING id", key, navigation,
      ).one();
      for (const row of symbols) {
        this.sql.exec("INSERT INTO symbols(release,id,body) VALUES(?,?,?)", id, row.id, JSON.stringify(row));
      }
    });
  }

  source(key: string) {
    return openStorage(this.storage, key, () => {
      const { navigation } = this.sql.exec<{ navigation: string }>(
        "SELECT navigation FROM releases WHERE key=?", key,
      ).one();
      const view = createPackageView(navigation, () => { throw Error("Use AQL to read declarations"); });
      return { ...view, metadata: view.meta.extensions?.["grain.npm"] as PackageMetadata | undefined };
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
  wasm?: WebAssembly.Module;
  load?: (pin: Pin) => Promise<ApiModel>;
};

/** One instance per package. Only accept plans built by trusted server code. */
export class PackageDatabase {
  private store: ReferenceStore;
  private readonly importing = new Map<string, Promise<void>>();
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
    const { compiler, wasm, load } = this.options;
    const manifest = latest ? await this.manifest(pin.name) : undefined;
    const pkg = manifest ? { ...pin, version: manifest.version } : pin;
    const key = JSON.stringify([compiler, pkg.name, pkg.version, pkg.entry, manifest?.integrity]);
    // A published row is ready. Otherwise join the in-flight import or start
    // one. Failure removes only this key so the next request can try again.
    if (!this.store.has(key)) {
      const pending = this.importing.get(key);
      if (pending) await pending;
      else {
        if (!load && !wasm) throw Error("Expected a package loader or compiler");
        const task = (load ? load(pkg) : extractPackage(wasm!, pkg, manifest))
          .then(model => { if (!this.store.has(key)) this.store.import(key, model, pkg); })
          .finally(() => this.importing.delete(key));
        this.importing.set(key, task);
        await task;
      }
    }
    const { identity, metadata } = this.store.source(key);
    return { key, identity, metadata };
  }
}

/** One database for all catalog releases. Package aliases are resource paths. */
export function connectDatabase(
  site: { catalog: readonly Pin[]; pins: readonly Pin[] },
  binding: (name: string) => { query(input: ReferenceQuery): Promise<Source | unknown[]> },
) {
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

  // Share one resolved snapshot for the lifetime of a route reader. Even
  // when the latest alias expires, its member reads belong to the same key.
  function forRelease(coordinate: string) {
    const release = releases.find(
      ({ pin, latest }) => coordinate === "npm:" + pin.name + "@" + (latest ? "latest" : pin.version),
    );
    if (!release) return { package: packageQuery, all: async () => [] };
    const { pin, latest } = release;
    const server = binding(pin.name);
    type Snapshot =
      | { status: "idle" }
      | { status: "resolving"; promise: Promise<string> }
      | { status: "ready"; key: string };
    let snapshot: Snapshot = { status: "idle" };
    function resolve() {
      if (snapshot.status === "ready") return snapshot.key;
      if (snapshot.status === "resolving") return snapshot.promise;
      const promise = server.query({ pin, latest }).then(value => {
        const { key } = value as Source;
        snapshot = { status: "ready", key };
        return key;
      }, error => {
        snapshot = { status: "idle" };
        throw error;
      });
      snapshot = { status: "resolving", promise };
      return promise;
    }
    return {
      package: packageQuery,
      async all<Row>(selection: Query<Row>) {
        if (selection.coordinate !== coordinate) throw Error("Package outside selected release");
        const key = await resolve();
        return server.query({ key, selection }) as Promise<Row[]>;
      },
    };
  }

  async function all<Row>(query: Query<Row> | Statement<Row>): Promise<Row[]> {
    if (!("selection" in query)) return relational.all(query);
    return forRelease(query.coordinate).all(query);
  }
  async function get<Row>(query: Query<Row> | Statement<Row>) {
    return "selection" in query ? (await all(query))[0] : relational.get(query);
  }
  return {
    package: packageQuery,
    forRelease,
    all,
    get,
    batch<Row>(queries: readonly (Query<Row> | Statement<Row>)[]) {
      if (queries.every((query) => "plan" in query)) return relational.batch(queries);
      return Promise.all(queries.map((query) => get(query)));
    },
  };
}
