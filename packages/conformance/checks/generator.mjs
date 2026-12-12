import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { previewCheck } from './generator-preview.mjs';

export const checks = {
  'markdown-preview-recovery': previewCheck,
  'markdown-static-site': env => {
    const out = env.path('site');
    const report = JSON.parse(env.run(['build', 'fixtures/generator/docs', '-o', out, '--base', '/docs/', '--json']).stdout);
    assert.equal(report.pages, 4);
    const home = readFileSync(join(out, 'index.html'), 'utf8');
    assert.match(home, /href="\/docs\/guides\/writing\/"/);
    assert.ok(existsSync(join(out, '_grain/search-worker.mjs')));
    assert.equal(JSON.parse(readFileSync(join(out, '_grain/search.json'))).length, 4);
    assert.ok(!existsSync(join(out, 'draft/index.html')));
    assert.ok(report.tasks.some(task => task.inputs.includes('_includes/preview.md')));
  },
  'markdown-config-inheritance': env => {
    const root = env.path('configured'); mkdirSync(join(root, 'source'), {recursive:true}); mkdirSync(join(root, 'child'));
    writeFileSync(join(root, 'source/index.md'), '# Inherited\n');
    writeFileSync(join(root, 'base.json'), JSON.stringify({site:{title:'Parent',content:'source',output:'out'}}));
    writeFileSync(join(root, 'child/grain.json'), JSON.stringify({extends:'../base.json',site:{title:'Child',base:'/guide/'}}));
    env.run(['build','--config',join(root,'child/grain.json')]);
    const home = readFileSync(join(root,'out/index.html'),'utf8');
    assert.match(home, /Inherited · Child/); assert.match(home.replaceAll('&#x2f;', '/'),/\/guide\/_grain\/theme.css/);
  },
  'markdown-source-diagnostics': env => {
    const root = env.path('links'); mkdirSync(join(root,'_includes'),{recursive:true});
    writeFileSync(join(root,'index.md'),'# Home\n<!-- grain:include _includes/note.md -->\n');
    writeFileSync(join(root,'_includes/note.md'),'A note.\n[Missing](../missing.md)\n');
    const result = env.run(['check',root,'-o',env.path('links-out')],1);
    assert.match(result.stderr, /_includes\/note.md:2:/);
    assert.ok(!existsSync(env.path('links-out')));
    writeFileSync(join(root,'missing.md'),'# Missing\n');
    env.run(['check',root,'-o',env.path('links-out')]);
  },
  'markdown-output-ownership': env => {
    const root = env.path('owned-source'); mkdirSync(root);
    writeFileSync(join(root,'index.md'),'# Home\n'); writeFileSync(join(root,'old.md'),'# Old\n');
    const out = env.path('owned-out'); env.run(['build',root,'-o',out]);
    writeFileSync(join(out,'CNAME'),'docs.example.com'); rmSync(join(root,'old.md'));
    env.run(['build',root,'-o',out]);
    assert.ok(!existsSync(join(out,'old/index.html')));
    assert.equal(readFileSync(join(out,'CNAME'),'utf8'),'docs.example.com');
    writeFileSync(join(out,'index.html'),'User edit');
    assert.match(env.run(['build',root,'-o',out],1).stderr,/modified outside Grain/);
    assert.equal(readFileSync(join(out,'index.html'),'utf8'),'User edit');
  },
};
