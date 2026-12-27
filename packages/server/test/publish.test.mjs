import assert from "node:assert/strict";
import test from "node:test";
import { publishApiChanges } from "@graindoc/client/publish";
import { createCloudflareWorker } from "@graindoc/server/cloudflare";

test("Worker publishing validates models and atomically rejects stale updates", async () => {
  const worker = createCloudflareWorker({ publishTokenBinding: "TOKEN" });
  let saved, revision = 0;
  const env = { TOKEN: "secret", GRAIN_DOCS: {
    get(key) {
      assert.equal(key, "model.json");
      if (saved) return { body: new Response(saved).body, httpEtag: '"'+revision+'"' };
    },
    put(key, text, { onlyIf }) {
      if (saved ? onlyIf.get("if-match") !== '"'+revision+'"' : onlyIf.get("if-none-match") !== "*") return;
      saved = text;
      return { httpEtag: '"'+(++revision)+'"' };
    },
  } };
  const url = "https://grain.test/";
  const fetch = (url, init) => worker.fetch(new Request(url, init), env);
  const model = JSON.stringify({ format_version: 1, packages: [] });
  const publish = token => publishApiChanges(url, async () => model, { token, fetch });
  await assert.rejects(publish("wrong"), /401/);
  assert.equal((await publish("secret")).changed, 1);
  assert.equal((await publish("secret")).changed, 0);
  const send = (body, tag) => fetch(url+"publish", { method: "POST", body,
    headers: { Authorization: "Bearer secret", "If-Match": tag } });
  assert.equal((await send("{}", '"1"')).status, 400);
  assert.equal((await send(model, '"0"')).status, 409);
  assert.equal(revision, 1);
  assert.equal(saved, model);
});
