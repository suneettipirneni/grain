import assert from 'node:assert/strict';
import {cpSync,mkdirSync,readFileSync,writeFileSync,readdirSync,rmSync,renameSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';

function setup(env,key,source=false){
  const root=env.path(key);mkdirSync(root);
  const fixture=join(env.root,'fixtures/generator-api');
  cpSync(join(fixture,'docs'),join(root,'docs'),{recursive:true});
  let config={site:{content:'docs',output:'out',base:'/manual/'}};
  if(source){cpSync(join(fixture,'typescript'),join(root,'typescript'),{recursive:true});cpSync(join(fixture,'rust'),join(root,'rust'),{recursive:true});config.inputs=[{language:'typescript',manifest:'typescript/package.json',typescript:env.compiler()},{language:'rust',manifest:'rust/Cargo.toml',offline:true}];}
  else{cpSync(join(fixture,'model.json'),join(root,'model.json'));config.models=['model.json'];config.scopes=['npm:@grain/site-typescript@1.0.0=cargo:grain-site-rust@0.1.0'];}
  const configuration=join(root,'grain.json');writeFileSync(configuration,JSON.stringify(config));
  const args=['build','--config',configuration,'--cache-dir',join(root,'cache'),'--json'];
  const run=(extra=[])=>JSON.parse(env.run([...args,...extra]).stdout);
  return {root,config,configuration,args,run};
}
function files(root) {
  const out = new Map();
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.set(relative(root, path), readFileSync(path));
    }
  }
  walk(root);
  return out;
}

function parity(env, test) {
  const incremental = files(join(test.root, "out"));
  env.run([...test.args, "--no-cache", "--jobs", "1", "-o", join(test.root, "clean")]);
  const clean = files(join(test.root, "clean"));
  // Keep exact byte parity while reporting the affected paths instead of
  // dumping entire base64-encoded sites into the terminal or CI logs.
  const differences = [];
  for (const [path, bytes] of clean) {
    const previous = incremental.get(path);
    if (!previous) differences.push(`missing from incremental output: ${path}`);
    else if (!previous.equals(bytes)) differences.push(`changed: ${path}`);
  }
  for (const path of incremental.keys()) {
    if (!clean.has(path)) differences.push(`only in incremental output: ${path}`);
  }
  if (differences.length) {
    assert.fail(`Clean and incremental builds differ in ${differences.length} files\n${differences.slice(0, 20).join("\n")}`);
  }
}
export const checks={
  'incremental-source-reuse':env=>{
    const test=setup(env,'incremental-source',true);const {root,run}=test;
    assert.equal(run().extractor_runs,2);
    const original=readFileSync(join(root,'docs/index.md'),'utf8');writeFileSync(join(root,'docs/index.md'),original+'\nA new prose paragraph.\n');
    const prose=run();assert.equal(prose.extractor_runs,0);assert.equal(prose.extraction_cache_hits,1);assert.equal(prose.rendered_pages,1);assert.equal(prose.reused_pages,prose.pages-1);parity(env,test);
    const source=join(root,'typescript/index.d.ts');writeFileSync(source,readFileSync(source,'utf8')+'\n/** @public */\nexport declare function Added(): void;\n');
    assert.equal(run().extractor_runs,2);parity(env,test);
    const lock=join(root,'rust/Cargo.lock');writeFileSync(lock,readFileSync(lock,'utf8')+'\n# invalidation check\n');assert.equal(run().extractor_runs,2);
    const explanation=env.run([...test.args,'--explain'].filter(a=>a!=='--json')).stdout;assert.match(explanation,/api:publication: reused:/);assert.match(explanation,/page:index.md: reused:/);
  },
  'incremental-model-edges':env=>{
    const test=setup(env,'incremental-model');const {root,run}=test;run();
    const model=JSON.parse(readFileSync(join(root,'model.json')));const request=model.packages.flatMap(p=>p.symbols).find(s=>s.name==='Request'&&s.kind==='interface');request.signature.text+=' /* changed */';writeFileSync(join(root,'model.json'),JSON.stringify(model));
    const changed=run();assert.ok(changed.reused_pages>50);assert.ok(changed.tasks.find(t=>t.id==='page:index.md').reason.includes('reference:api:symbol:'));parity(env,test);
    const graph=JSON.parse(readFileSync(join(root,'out/.grain-build.json')));assert.equal(graph.format_version,2);assert.ok(Object.keys(graph.reverse_dependencies).some(k=>k.startsWith('reference:api:symbol:')));
    const directory=join(root,'cache/api');for(const name of readdirSync(directory))writeFileSync(join(directory,name),'partial');
    const recovered=run();assert.match(recovered.tasks[0].reason,/corrupt/);parity(env,test);
  },
  'incremental-edit-parity':env=>{
    const test=setup(env,'incremental-edits');const {root,run,config,configuration}=test;run();
    const page=join(root,'docs/extra.md');writeFileSync(page,'# Extra\n\nOriginal.\n');run();parity(env,test);
    renameSync(page,join(root,'docs/renamed.md'));run();assert.ok(!statExists(join(root,'out/extra/index.html')));parity(env,test);
    rmSync(join(root,'docs/renamed.md'));run();parity(env,test);
    config.site.base='/changed/';writeFileSync(configuration,JSON.stringify(config));assert.equal(run().reused_pages,0);parity(env,test);
    const stable=run();assert.equal(stable.written_files,0);assert.equal(stable.rendered_pages,0);
    writeFileSync(join(root,'docs/index.md'),'# Home\n\n[Broken](missing.md)\n');env.run(test.args,1);env.run(test.args,1);
    writeFileSync(join(root,'docs/missing.md'),'# Recovered\n');run();parity(env,test);
  },
};
function statExists(p){try{return statSync(p).isFile();}catch{return false;}}
