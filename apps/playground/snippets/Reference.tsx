import type { Query } from "@graindoc/client/database";
import { useQuery } from "@graindoc/react/query";

type Binding = {
  symbolId: string;
  declarations: { signature: { text: string } }[];
};

export function Reference({ query }: { query: Query<Binding> }) {
  const rows = useQuery(query);
  if (!rows.length) return <p>Missing export</p>;

  return rows.map((row) => (
    <section key={row.symbolId}>
      {rows.length > 1 && <h2>{row.symbolId}</h2>}
      {row.declarations.map((item, index) => (
        <pre key={index}>{item.signature.text}</pre>
      ))}
    </section>
  ));
}
