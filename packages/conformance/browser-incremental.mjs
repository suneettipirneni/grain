import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,cpSync,readFileSync,writeFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('../../',import.meta.url));
const work=mkdtempSync(join(tmpdir(),'grain-m3-browser-'));
cpSync(join(root,'fixtures/generator-api'),join(work,'fixture'),{recursive:true,filter:p=>!p.split('/').includes('target')});
const config=join(work,'fixture/grain.json');const value=JSON.parse(readFileSync(config));value.site.output='out';writeFileSync(config,JSON.stringify(value));
const child=spawn(process.env.GRAIN_BIN??join(root,'target/release/grain'),['dev','--config',config,'--cache-dir',join(work,'cache'),'--port','0'],{cwd:root,stdio:['ignore','ignore','pipe']});
let logs='',failure;child.stderr.on('data',chunk=>{logs+=chunk;});child.on('error',error=>{failure=error;});
async function until(check){const deadline=Date.now()+30000;while(Date.now()<deadline){if(failure||child.exitCode!==null)throw failure??new Error(logs);if(await check())return;await delay(50);}throw new Error('Preview timed out: '+logs);}
let browser;
try{
  await until(()=>/http:\/\/127\.0\.0\.1:\d+/.test(logs));const origin=logs.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/manual/');
  const source=join(work,'fixture/docs/index.md'),original=readFileSync(source,'utf8');const rows=[];
  const status=async()=> (await fetch(origin+'/_grain/status')).json();
  // Allow discovery of compiler watch inputs from the initial successful extraction to settle.
  await delay(1200);
  for(let n=0;n<5;n++){
    const token=`M3Update${n}`;const revision=(await status()).revision;const start=performance.now();writeFileSync(source,original+`\n${token} proves current search results.\n`);
    await page.getByText(`${token} proves current search results.`,{exact:true}).waitFor();const visible=performance.now()-start;
    await until(async()=>{const s=await status();return s.revision>revision&&!s.error;});const work=(await status()).work;
    assert.equal(work.extractor_runs,0);assert.equal(work.extraction_cache_hits,1);assert.ok(work.reused_pages>100);
    const searchStart=performance.now();await page.getByRole('button',{name:'Search documentation'}).click();
    await page.getByRole('searchbox').fill(token);await page.locator('.search-results').getByRole('link',{name:/Build with TypeScript and Rust/}).waitFor();
    rows.push({edit_to_visible_ms:visible,search_ready_ms:performance.now()-searchStart,edit_to_search_ms:performance.now()-start,work});
    await page.getByRole('searchbox').press('Escape');
  }
  assert.deepEqual(errors,[]);const evidence=join(root,'.grain/m3-evidence');mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:join(evidence,'incremental-preview.png'),fullPage:true});
  writeFileSync(join(evidence,'browser-latency.json'),JSON.stringify({browser:browser.version(),method:'Five local source-site prose edits; preview polling and browser live reload included. Search measured on the freshly reloaded page. OS/compiler caches retained. No concurrent benchmark.',rows},null,2)+'\n');
  console.log('Five source-site edits reached the browser and search with zero extractor calls.');
}finally{
  await browser?.close();if(child.exitCode===null&&child.pid){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}rmSync(work,{recursive:true,force:true});
}
