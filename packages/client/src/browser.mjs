import { database } from "./database.mjs";

// sql.js runs in the calling worker. Store a SQLite file, never a parallel JS data cache.
function adapter(file) {
  return {
    exec(text) {
      file.run(text);
    },
    prepare(text) {
      function execute(values, one) {
        const statement = file.prepare(text);
        try {
          statement.bind(values);
          const rows = [];
          while (statement.step()) {
            rows.push(statement.getAsObject());
            if (one) break;
          }
          return one ? rows[0] : rows;
        } finally {
          statement.free();
        }
      }
      return {
        get(...args) {
          return execute(args, true);
        },
        all(...args) {
          return execute(args, false);
        },
        run(...args) {
          file.run(text, args);
        },
      };
    },
  };
}

function files() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("graindoc-sqlite", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}
function transfer(store, name, bytes) {
  return new Promise((resolve, reject) => {
    const tx = store.transaction("files", bytes ? "readwrite" : "readonly");
    const files = tx.objectStore("files");
    const request = bytes ? files.put(bytes, name) : files.get(name);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

/** Supply the initialized sql.js module so the application controls WASM loading. */
export async function sqlite(name, SQL) {
  if (!name || !SQL?.Database) throw TypeError("Supply a database name and initialized sql.js");
  const store = await files();
  let file;
  let db;
  let closed = false;
  async function reload() {
    const bytes = await transfer(store, name);
    const next = new SQL.Database(bytes);
    const connection = database(adapter(next));
    file?.close();
    file = next;
    db = connection;
  }
  try {
    await reload();
  } catch (error) {
    store.close();
    throw error;
  }
  let tail = Promise.resolve();
  const lock = (job) =>
    globalThis.navigator?.locks ? navigator.locks.request("graindoc:" + name, job) : job();
  function write(method, args) {
    const result = tail.then(() =>
      lock(async () => {
        if (closed) throw Error("Database closed");
        await reload();
        // Publish the new reader only after IndexedDB has committed the new SQLite image.
        const temp = new SQL.Database(file.export());
        try {
          const writer = database(adapter(temp));
          await writer[method](...args);
          await transfer(store, name, temp.export());
          file.close();
          file = temp;
          db = writer;
        } catch (error) {
          temp.close();
          throw error;
        }
      }),
    );
    tail = result.catch(() => {});
    return result;
  }
  return {
    package: db.package,
    all: (query) => db.all(query),
    get: (query) => db.get(query),
    batch: (queries) => db.batch(queries),
    save: (model) => write("save", [model]),
    remove: (spec) => write("remove", [spec]),
    pin: (name, coordinates) => write("pin", [name, coordinates]),
    unpin: (name) => write("unpin", [name]),
    snapshots: () => db.snapshots(),
    snapshot(name) {
      db.snapshot(name);
      return {
        package: db.package,
        all: (q) => db.snapshot(name).all(q),
        get: (q) => db.snapshot(name).get(q),
        batch: (q) => db.snapshot(name).batch(q),
      };
    },
    export: () => file.export(),
    async close() {
      await tail;
      if (!closed) {
        closed = true;
        db.close();
        file.close();
        store.close();
      }
    },
  };
}
