import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function previewCheck(env) {
  const root = env.path('preview');
  mkdirSync(join(root, 'docs'), { recursive: true });
  const write = (file, text) => writeFileSync(join(root, file), text);
  const configuration = base => JSON.stringify({site:{title:'Preview',content:'docs',base}});
  write('grain.json', configuration('/docs/'));
  write('docs/index.md', '# Home\nOriginal generation.\n');
  const child = spawn(env.bin, ['dev', '--config', join(root, 'grain.json'), '--port', '0'], { cwd: root, stdio: ['ignore','ignore','pipe'] });
  let stderr = '', failure;
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', error => { failure = error; });
  async function until(check) {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (failure || child.exitCode !== null) throw failure ?? new Error(stderr);
      if (await check()) return;
      await delay(100);
    }
    throw new Error(`Preview condition timed out\n${stderr}`);
  }
  try {
    await until(() => /http:\/\/127\.0\.0\.1:\d+/.test(stderr));
    const origin = stderr.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const get = path => fetch(origin + path, {signal:AbortSignal.timeout(3000)});
    const status = async () => (await get('/_grain/status')).json();
    assert.match(await (await get('/docs/')).text(), /Original generation/);
    assert.equal((await get('/docs/.grain-build.json')).status,404);
    write('docs/index.md', '# Home\n[Missing](added.md)\n');
    await until(async () => Boolean((await status()).error));
    assert.match(await (await get('/docs/')).text(), /Original generation/);
    write('docs/added.md', '# Added\nNew page.\n');
    await until(async () => (await status()).revision >= 2);
    assert.equal((await status()).error,null);
    assert.equal((await get('/docs/added/')).status,200);
    write('docs/index.md', '# Home\nAfter deletion.\n');
    rmSync(join(root,'docs/added.md'));
    await until(async () => (await get('/docs/added/')).status === 404);
    write('grain.json', '{invalid');
    await until(async () => Boolean((await status()).error));
    assert.match(await (await get('/docs/')).text(), /After deletion/);
    write('grain.json', configuration('/guide/'));
    await until(async () => (await status()).base === '/guide/');
    assert.equal((await status()).error,null);
    assert.match(await (await get('/guide/')).text(), /After deletion/);
    assert.equal((await get('/docs/')).status,404);
  } finally {
    if (child.exitCode === null && child.pid) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
  }
}
