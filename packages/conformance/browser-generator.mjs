// Test exported files over an ordinary static HTTP server, independently of grain dev.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const bin = process.env.GRAIN_BIN ?? join(root, 'target/debug/grain');
const work = mkdtempSync(join(tmpdir(), 'grain-browser-'));
const output = join(work, 'docs');
const evidence = join(root,'.grain/generator-baseline/browser');
mkdirSync(evidence,{recursive:true});
const built = spawnSync(bin,['build','fixtures/generator/docs','-o',output,'--base','/docs/','--title','Grain'],{cwd:root,encoding:'utf8'});
assert.equal(built.status,0,built.stderr);
const types = {'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server = createServer((request,response) => {
  try {
    let path = decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    if (!path.startsWith('/docs/')) throw new Error('Missing');
    path = resolve(output,path.slice('/docs/'.length));
    if (path !== output && !path.startsWith(output+sep)) throw new Error('Invalid path');
    if (statSync(path).isDirectory()) path = join(path,'index.html');
    response.writeHead(200,{'Content-Type':types[extname(path)] ?? 'application/octet-stream'});
    response.end(readFileSync(path));
  } catch { response.writeHead(404,{'Content-Type':'text/html'}); response.end(readFileSync(join(output,'404.html'))); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const results = [];
try {
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function audit(label) {
    await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
    const violations = await page.evaluate(async () => (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)})));
    assert.deepEqual(violations,[],`${label}: ${JSON.stringify(violations)}`);
    results.push({check:`axe ${label}`,passed:true});
  }
  async function noOverflow(label) {
    const sizes = await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0 && r.right>innerWidth && !el.closest('pre,table');}).map(el=>el.tagName+'.'+el.className)}));
    assert.ok(sizes.width<=sizes.viewport,`${label}: ${JSON.stringify(sizes)}`);
    results.push({check:`no overflow ${label}`,passed:true,...sizes});
  }
  await page.goto(`${origin}/docs/guides/writing/`);
  await page.locator('.search-trigger').waitFor({state:'visible'});
  assert.equal(await page.locator('h1').textContent(),'Writing documentation');
  await audit('desktop');
  await page.screenshot({path:join(evidence,'desktop.png'),fullPage:true});
  const code = await page.locator('.code-block pre').first().textContent();
  await page.locator('.copy-code').first().click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),code);
  results.push({check:'copy preserves code text',passed:true});
  await page.locator('.search-trigger').focus();
  await page.keyboard.press('Enter');
  await page.locator('.search-dialog input').fill('unicode');
  await page.locator('.search-results a').first().waitFor();
  await audit('search dialog');
  await page.keyboard.press('ArrowDown');
  assert.ok(await page.locator('.search-results a').first().evaluate(el=>el===document.activeElement));
  await page.screenshot({path:join(evidence,'search.png')});
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('.search-trigger').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('/');
  await page.locator('.search-dialog input').fill('zzzznonexistentword');
  await page.getByRole('status').filter({hasText:'No matching pages'}).waitFor();
  await page.keyboard.press('Escape');
  results.push({check:'keyboard search, results, empty state, focus return',passed:true});
  await page.setViewportSize({width:320,height:800});
  await noOverflow('320px');
  await page.locator('.navigation summary').click();
  assert.ok(await page.getByRole('navigation',{name:'Documentation',exact:true}).isVisible());
  await page.locator('.navigation summary').click();
  await audit('320px');
  await page.screenshot({path:join(evidence,'mobile.png'),fullPage:true});
  await page.addStyleTag({content:':root{font-size:200%!important}'});
  await noOverflow('320px and 200% text');
  await page.screenshot({path:join(evidence,'mobile-200-text.png'),fullPage:true});
  const noScript = await browser.newContext({javaScriptEnabled:false,viewport:{width:320,height:800}});
  const staticPage = await noScript.newPage();
  await staticPage.goto(`${origin}/docs/`);
  assert.ok(await staticPage.getByRole('navigation',{name:'Documentation',exact:true}).isVisible());
  assert.equal(await staticPage.locator('.search-trigger').isVisible(),false);
  await staticPage.getByRole('navigation',{name:'Documentation',exact:true}).getByRole('link',{name:'Writing documentation'}).click();
  assert.equal(await staticPage.locator('h1').textContent(),'Writing documentation');
  assert.equal(await staticPage.locator('.copy-code').first().isVisible(),false);
  await staticPage.screenshot({path:join(evidence,'no-javascript.png'),fullPage:true});
  results.push({check:'no-JavaScript reading and nested navigation',passed:true});
  assert.equal((await page.goto(`${origin}/docs/missing/`)).status(),404);
  assert.equal(await page.locator('h1').textContent(),'Page not found');
  assert.deepEqual(errors,[]);
  results.push({check:'404 and browser runtime errors',passed:true});
  writeFileSync(join(evidence,'results.json'),JSON.stringify({browser:browser.version(),results},null,2)+'\n');
  console.log(`${results.length} browser checks passed; evidence: ${evidence}`);
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  rmSync(work,{recursive:true,force:true});
}
