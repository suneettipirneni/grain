import { sqlite } from "@graindoc/client/sqlite";
import { createSession } from "@graindoc/client/session";
import { remote } from "@graindoc/client/remote";
import { sqlite as browser } from "@graindoc/client/browser";

const db = await sqlite(":memory:");
const selection = db.package("discord.js@14.28.1").exports.where({ path: ["Client", "login"] });
const query = selection.select({ declarations: { signature: { text: true, parameters: { name: true } } } });
const api = remote("https://test.example/", { login: query });
const [row] = await createSession(api).preload(query);
const text: string = row.declarations[0].signature.text;
const name: string | undefined = row.declarations[0].signature.parameters?.[0].name;
// @ts-expect-error Unselected
row.path;
// @ts-expect-error Unselected child
row.declarations[0].signature.parameters?.[0].type_text;
// @ts-expect-error Unknown field
selection.select({ declarations: { signature: { text: true, txet: true } } });
void browser;
