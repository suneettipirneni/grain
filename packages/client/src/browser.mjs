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
  let state = { status: "open" };
  try {
    const bytes = await transfer(store, name);
    file = new SQL.Database(bytes);
    // Old images are readable as-is. Build new indexes only on a committing write.
    db = database(adapter(file), { readOnly: !!bytes });
  } catch (error) {
    file?.close();
    store.close();
    throw error;
  }
  let tail = Promise.resolve();
  const lock = (job) =>
    globalThis.navigator?.locks ? navigator.locks.request("graindoc:" + name, job) : job();
  function write(method, args) {
    if (state.status !== "open") return Promise.reject(Error("Database closed"));
    const result = tail.then(() =>
      lock(async () => {
        // Read the latest image under the lock. Keep serving the current one until commit.
        const temp = new SQL.Database(await transfer(store, name));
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
    close() {
      if (state.status !== "open") return state.done;
      // Seal the queue before awaiting it. Previously accepted writes can
      // still commit, and all callers observe the same shutdown.
      const done = tail.then(() => {
        db.close();
        file.close();
        store.close();
        state = { status: "closed", done };
      });
      state = { status: "closing", done };
      return done;
    },
  };
}
