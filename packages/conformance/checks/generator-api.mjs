import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiPreview } from './generator-api-preview.mjs';

function fixture(env) { return join(env.root,'fixtures/generator-api'); }
function setup(env,key) {
  const root=env.path(key);mkdirSync(root);
  cpSync(join(fixture(env),'docs'),join(root,'docs'),{recursive:true});
  cpSync(join(fixture(env),'model.json'),join(root,'model.json'));
  const configuration={site:{title:'API test',content:'docs',output:'out',base:'/manual/'},models:['model.json']};
  writeFileSync(join(root,'grain.json'),JSON.stringify(configuration));
  return {root,configuration};
}
export const checks={
  'api-site-source-extraction': env=>env.memo('mixed-site-source',()=>{
    const out=env.path('mixed-live');
    const report=JSON.parse(env.run(['build','--config',join(fixture(env),'grain.json'),'-o',out,'--json']).stdout);
    const routes=JSON.parse(readFileSync(join(out,'_grain/api-routes.json')));
    assert.ok(routes.some(r=>r.package==='npm:@grain/site-typescript@1.0.0'));
    assert.ok(routes.some(r=>r.package==='cargo:grain-site-rust@0.1.0'));
    assert.equal(routes.filter(r=>r.title==='parse'&&r.kind==='function').length,2);
    const page=title=>{const r=routes.find(r=>r.title===title);return readFileSync(join(out,r.route,'index.html'),'utf8');};
    assert.match(page('send'),/<a href="\/manual\/api\//);
    assert.match(page('Request'),/href="\/manual\/guides\/start\/#usage"/);
    assert.match(page('TextContainer'),/api-inherited-members/);
    assert.doesNotMatch(page('send'),/This secret implementation note/);
    assert.ok(!routes.some(r=>r.title==='hidden'));
    assert.equal(report.pages,routes.length+2);
    return {out,report,routes};
  }),
  'api-site-compiler-free-parity':env=>{
    const source=checks['api-site-source-extraction'](env);
    const out=env.path('mixed-import');const noTools=env.path('no-tools');mkdirSync(noTools);
    const process=spawnSync(env.bin,['build','--config',join(fixture(env),'imported.json'),'-o',out,'--json'],{cwd:env.root,encoding:'utf8',env:{...globalThis.process.env,PATH:noTools}});
    assert.equal(process.status,0,process.stderr);
    assert.equal(JSON.parse(process.stdout).pages,source.report.pages);
    for(const route of source.routes) assert.equal(readFileSync(join(out,route.route,'index.html'),'utf8'),readFileSync(join(source.out,route.route,'index.html'),'utf8'),route.title);
    assert.equal(readFileSync(join(out,'_grain/search.json'),'utf8'),readFileSync(join(source.out,'_grain/search.json'),'utf8'));
  },
  'api-site-authored-diagnostics':env=>{
    const {root}=setup(env,'api-errors');mkdirSync(join(root,'docs/_includes'));
    writeFileSync(join(root,'docs/index.md'),'# Home\n<!-- grain:include _includes/note.md -->\n');
    writeFileSync(join(root,'docs/_includes/note.md'),'A note.\n{@link npm:@grain/site-typescript@1.0.0#Absent}\n');
    assert.match(env.run(['check','--config',join(root,'grain.json')],1).stderr,/_includes\/note.md:2:/);
    writeFileSync(join(root,'docs/_includes/note.md'),'{@link npm:@grain/site-typescript@1.0.0#Request}\n');
    env.run(['check','--config',join(root,'grain.json')]);
    writeFileSync(join(root,'docs/_includes/note.md'),'{@link npm:@grain/site-typescript@1.0.0#parse}\n');
    assert.match(env.run(['check','--config',join(root,'grain.json')],1).stderr,/multiple matching/);
    writeFileSync(join(root,'docs/_includes/note.md'),'{@link npm:@grain/site-typescript@1.0.0#(parse:2)}\n');
    env.run(['check','--config',join(root,'grain.json')]);
  },
  'api-site-missing-toolchain':env=>{
    const {root,configuration}=setup(env,'api-toolchain');delete configuration.models;
    configuration.inputs=[{language:'typescript',manifest:join(fixture(env),'typescript/package.json'),typescript:join(root,'missing-compiler')}];
    writeFileSync(join(root,'grain.json'),JSON.stringify(configuration));
    const error=env.run(['build','--config',join(root,'grain.json')],1).stderr;
    assert.match(error,/configured Rust\/TypeScript toolchain/);assert.match(error,/pre-extracted models/);
  },
  'api-site-watch-models':env=>apiPreview(env,'model'),
  'api-site-watch-source':env=>apiPreview(env,'source'),
};
