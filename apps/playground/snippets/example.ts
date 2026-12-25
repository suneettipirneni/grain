import { sqlite } from "@graindoc/client/sqlite";
import { extract } from "@graindoc/npm";

// Run once to populate the database.
const db = await sqlite("grain.sqlite");
const model = await extract("npm:discord.js@14.28.1");
await db.save(model);

// These reads also work offline after reopening the database.
const query = db
  .package("discord.js@14.28.1")
  .exports.where({ path: ["Client", "login"] })
  .select({
    declarations: { signature: { text: true } },
  });

const rows = await db.all(query);
export { rows };
