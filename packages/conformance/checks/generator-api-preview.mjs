import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function apiPreview(env,mode){
  const root=env.path(`api-preview-${mode}`);mkdirSync(join(root,'docs/guides'),{recursive:true});
  writeFileSync(join(root,'docs/guides/start.md'),'# Guide\n## Usage\n');
  const guide='# Home\n{@link npm:@grain/site-typescript@1.0.0#Added}\n';
  writeFileSync(join(root,'docs/index.md'),'# Home\nBefore edits.\n');
  const config={site:{title:'Preview',content:'docs',base:'/manual/'}};
  if(mode==='model'){
    cpSync(join(env.root,'fixtures/generator-api/model.json'),join(root,'model.json'));
    config.models=['model.json'];
  }else{
    cpSync(join(env.root,'fixtures/generator-api/typescript'),join(root,'typescript'),{recursive:true});
    config.inputs=[{language:'typescript',manifest:'typescript/package.json',typescript:env.compiler()}];
  }
  writeFileSync(join(root,'grain.json'),JSON.stringify(config));
  const child=spawn(env.bin,['dev','--config',join(root,'grain.json'),'--port','0'],{cwd:root,stdio:['ignore','ignore','pipe']});
  let stderr='',failure;child.stderr.on('data',chunk=>{stderr+=chunk;});child.on('error',error=>{failure=error;});
  async function until(check){const deadline=Date.now()+20_000;while(Date.now()<deadline){if(failure||child.exitCode!==null)throw failure??new Error(stderr);if(await check())return;await delay(100);}throw new Error(`Preview timed out: ${stderr}`);}
  try{
    await until(()=>/http:\/\/127\.0\.0\.1:\d+/.test(stderr));
    const origin=stderr.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const get=path=>fetch(origin+path,{signal:AbortSignal.timeout(3000)});
    const status=async()=> (await get('/_grain/status')).json();
    // A successful prose edit must use the already extracted API publication.
    const initialRevision=(await status()).revision;
    writeFileSync(join(root,'docs/index.md'),'# Home\nBefore edits, with new prose.\n');
    await until(async()=>{const state=await status();return state.revision>initialRevision&&!state.error&&state.work.extractor_runs===0;});
    const prose=await status();assert.equal(prose.work.extraction_cache_hits,1);assert.ok(prose.work.reused_pages>0);
    writeFileSync(join(root,'docs/index.md'),guide);
    await until(async()=>Boolean((await status()).error));
    assert.match(await (await get('/manual/')).text(),/Before edits/);
    let original,source;
    if(mode==='model'){
      source=join(root,'model.json');original=readFileSync(source,'utf8');const model=JSON.parse(original);
      const pkg=model.packages.find(p=>p.language==='typescript');const declaration=structuredClone(pkg.symbols.find(s=>s.name==='Request'));
      declaration.id=declaration.id.replace('#Request:', '#Added:');declaration.name='Added';declaration.path=['Added'];
      const exported=structuredClone(pkg.exports.find(e=>e.path.join('.')==='Request'));exported.path=['Added'];exported.target.target=declaration.id;
      pkg.symbols.push(declaration);pkg.exports.push(exported);writeFileSync(source,JSON.stringify(model));
    }else{source=join(root,'typescript/index.d.ts');original=readFileSync(source,'utf8');writeFileSync(source,original+'\n/** @public */\nexport declare function Added(): void;\n');}
    await until(async()=>!(await status()).error&&(await status()).revision>1);
    const routes=await (await get('/manual/_grain/api-routes.json')).json();const added=routes.find(r=>r.title==='Added');assert.ok(added);
    assert.equal((await get(added.url)).status,200);
    assert.match(await (await get('/manual/')).text(),new RegExp(added.url));
    const revision=(await status()).revision;
    writeFileSync(join(root,'docs/index.md'),'# Home\nAfter deletion.\n');writeFileSync(source,original);
    await until(async()=>(await status()).revision>revision&&!(await status()).error);
    assert.equal((await get(added.url)).status,404);
    const search=await (await get('/manual/_grain/search.json')).json();assert.ok(!search.some(r=>r.title==='Added'));
  }finally{if(child.exitCode===null&&child.pid){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}}
}
