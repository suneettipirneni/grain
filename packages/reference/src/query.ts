import type { FragmentPackage } from "@graindoc/crawler";
import { connect, eq, select, Declaration, type SymbolRow } from "@graindoc/crawler/aql";

// React.use must see the same promise on retries. A view owns its rows and
// releases the connection when the request or browser cache drops that view.
const readers = new WeakMap<FragmentPackage, (id: string) => Promise<SymbolRow | undefined>>();

export function querySymbol(view: FragmentPackage, id: string) {
  let read = readers.get(view);
  if (!read) {
    const db = connect();
    db.attach(view);
    const rows = new Map<string, Promise<SymbolRow | undefined>>();
    read = (key) => {
      const existing = rows.get(key);
      if (existing) return existing;
      const row = db.get(select(Declaration).where(eq(Declaration.id, key)));
      rows.set(key, row);
      row.catch(() => rows.delete(key));
      return row;
    };
    readers.set(view, read);
  }
  return read(id);
}
