const api = db.package("discord.js@14.28.1")
const query = api.declarations
  .where({ name: "Client" })
  .select({
    id: true,
    name: true,
    signature: { text: true, references: true },
    children: { id: true, name: true, kind: true },
  })

await db.all(query)
