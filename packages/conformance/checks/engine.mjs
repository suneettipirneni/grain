import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,readdirSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';

function fixture(env,key){
  const root=env.path(key);mkdirSync(join(root,'src'),{recursive:true});mkdirSync(join(root,'dep/src'),{recursive:true});
  writeFileSync(join(root,'Cargo.toml'),'[package]\nname="engine-fixture"\nversion="1.0.0"\nedition="2024"\n[workspace]\n[features]\nextra=[]\n[dependencies]\nengine-dep={path="dep"}\n');
  writeFileSync(join(root,'dep/Cargo.toml'),'[package]\nname="engine-dep"\nversion="1.0.0"\nedition="2024"\n');
  const dependency=type=>`#[macro_export]\nmacro_rules! make_api { () => { pub fn dependency_value() -> ${type} { 1 } }; }\n`;
  writeFileSync(join(root,'dep/src/lib.rs'),dependency('u32'));
  const source='engine_dep::make_api!();\n#[cfg(feature="extra")]\npub struct Extra;\n';writeFileSync(join(root,'src/lib.rs'),source);
  const args=['extract','--manifest-path',join(root,'Cargo.toml'),'--unlocked','--offline'];
  const processEnv={...process.env,CARGO_TARGET_DIR:join(root,'target')};
  let sequence=0;
  const extract=(flags=[])=>{const output=join(root,`api-${sequence++}.json`);const result=spawnSync(env.bin,[...args,...flags,'-o',output],{cwd:env.root,env:processEnv,encoding:'utf8'});if(result.error)throw result.error;assert.equal(result.status,0,result.stderr);return readFileSync(output,'utf8');};
  const parity=(flags=[])=>{const cached=extract(flags);assert.equal(cached,extract([...flags,'--fresh']));return JSON.parse(cached).packages[0];};
  return{root,args,extract,parity,source,dependency,processEnv};
}
export const checks={
  'engine-typescript-bridge-output':env=>{
    const {writeOutput,writeRecords}=createRequire(import.meta.url)(join(env.root,'crates/extractor-typescript/src/compiler/output.cjs'));
    const value={omitted:undefined,empty:[],nil:null,number:-0,scalar:'🌾\ud800\n\t"\\',
      nodes:Array.from({length:2000},(_,i)=>({id:i,text:'é🌾'.repeat(80),missing:undefined,values:[undefined,null,NaN,Infinity]})),
      sparse:[,undefined,'tail'],large:['🌾'.repeat(40000)]};
    const parts=[];let writes=0;
    writeOutput(value,buffer=>{const n=Math.min(4093,buffer.length);parts.push(Buffer.from(buffer.subarray(0,n)));writes++;return n;});
    assert.equal(Buffer.concat(parts).toString(),JSON.stringify(value));assert.ok(writes>10);
    for(const code of ['EINTR','EAGAIN']){
      let calls=0;const chunks=[];
      writeOutput({nodes:['é🌾','next']},buffer=>{if(!calls++)throw Object.assign(new Error(code),{code});chunks.push(Buffer.from(buffer.subarray(0,3)));return Math.min(3,buffer.length);});
      assert.equal(Buffer.concat(chunks).toString(),JSON.stringify({nodes:['é🌾','next']}));
    }
    assert.throws(()=>writeOutput({nodes:[]},()=>0),/no progress/);
    const framed=[];
    writeOutput({nodes:['line\nbreak']},buffer=>{framed.push(Buffer.from(buffer.subarray(0,1)));return 1;},'\n');
    assert.equal(Buffer.concat(framed).toString(),JSON.stringify({nodes:['line\nbreak']})+'\n');
    const blocks=[];
    const rows={...value,exports:[{path:['line\nbreak','🌾']} ]};
    writeRecords(rows,buffer=>{const n=Math.min(1097,buffer.length);blocks.push(Buffer.from(buffer.subarray(0,n)));return n;});
    const lines=Buffer.concat(blocks).toString().split('\n');
    assert.equal(lines.pop(),'');
    const [nodes,exports,header]=JSON.parse(lines.shift());
    assert.equal(nodes,rows.nodes.length);
    assert.equal(exports,rows.exports.length);
    assert.deepEqual({...header,nodes:lines.splice(0,nodes).map(JSON.parse),exports:lines.map(JSON.parse)},JSON.parse(JSON.stringify(rows)));
    const failure=Object.assign(new Error('closed pipe'),{code:'EPIPE'});
    assert.throws(()=>writeOutput({nodes:[]},()=>{throw failure;}),error=>error===failure);
  },
  'engine-typescript-scanner-reuse':env=>{
    const root=env.path('engine-scanner');mkdirSync(root,{recursive:true});
    const manifest=join(root,'package.json');writeFileSync(manifest,JSON.stringify({name:'scanner-reuse',version:'1.0.0',types:'index.d.ts'}));
    writeFileSync(join(root,'index.d.ts'),`export class Derived extends Base<Café> {}
      declare class Base<T> { first: ["🌾", T, string]; second: { "🌾": T; value: number }; third: readonly T[]; }
      export interface Café { label: string }
      export function make(value: string): Café;
      export function make(value: number): Café;
      export const pair: ["🌾", Café, typeof make, Café];
      export class Other extends Base<number> {}`);
    env.run(['extract-typescript','--manifest',manifest,'--typescript',env.compiler(),'-o',join(root,'model.json')]);
    const pkg=JSON.parse(readFileSync(join(root,'model.json'))).packages[0];
    const cafe=pkg.symbols.find(s=>s.name==='Café').id;
    const pair=pkg.symbols.find(s=>s.name==='pair').signature;
    assert.ok(pair.text.startsWith('const pair:'));
    for(const [text,links] of [[pair.text,pair.excerpt_references],[pair.declared_type.text,pair.declared_type.references]]){
      assert.deepEqual(links.map(link=>link.spelling),['Café','make','make','Café']);
      assert.deepEqual(links[1].span,links[2].span);
      assert.notEqual(links[1].reference.target,links[2].reference.target);
      assert.notDeepEqual(links[0].span,links[3].span);
      for(const link of links)assert.equal(Buffer.from(text).subarray(...link.span).toString(),link.spelling);
    }
    const derived=pkg.symbols.find(s=>s.name==='Derived').inherited_members;
    assert.equal(derived.length,3);
    for(const member of derived){
      const type=member.signature.declared_type;
      assert.match(type.text,/Café/);
      if(!member.signature.text.startsWith('second:'))assert.ok(type.references.some(link=>link.spelling==='Café'&&link.reference.target===cafe));
      for(const link of type.references){if(link.span)assert.equal(Buffer.from(type.text).subarray(...link.span).toString(),link.spelling);}
    }
    for(const member of pkg.symbols.find(s=>s.name==='Other').inherited_members){
      assert.ok(!member.signature.declared_type.references.some(link=>link.reference.target===cafe));
    }
  },
  'engine-typescript-batched-signatures':env=>{
    const root=env.path('engine-rendering');mkdirSync(root,{recursive:true});
    const manifest=join(root,'package.json');
    writeFileSync(manifest,JSON.stringify({name:'batched-rendering',version:'1.0.0',types:'index.d.ts'}));
    writeFileSync(join(root,'tsconfig.json'),JSON.stringify({compilerOptions:{strict:true}}));
    // Unique tuples, methods and events cross every semantic batch boundary.
    // Include private members and generic constraints/defaults in the same base.
    const source=type=>`export class Base<T> {
      ${Array.from({length:300},(_,i)=>`field${i}: [T, "${i}"]; method${i}(value: T, label: "${i}"): "${i}"; overload(value: "${i}"): [T, "${i}"];`).join('\n')}
      private hidden: T;
      generic<U extends T = T>(value: U, ...rest: T[]): U;
    }
    export class Left extends Base<number> {}
    export class Right extends Base<${type}> {}
    export interface Events { ${Array.from({length:300},(_,i)=>`event${i}: [value: "${i}", count?: number];`).join('\n')} }
    export class EventEmitter<T> {}
    export class Emitter extends EventEmitter<Events> {}`;
    let previous;
    for(const type of ['boolean','bigint']){
      writeFileSync(join(root,'index.d.ts'),source(type));
      env.run(['extract-typescript','--manifest',manifest,'--tsconfig',join(root,'tsconfig.json'),'--typescript',env.compiler(),'-o',join(root,'model.json')]);
      const text=readFileSync(join(root,'model.json'),'utf8');
      if(previous)assert.notEqual(text,previous,'a declaration edit must change the model');previous=text;
      const pkg=JSON.parse(text).packages[0];
      for(const [name,expected] of [['Left','number'],['Right',type]]){
        const members=pkg.symbols.find(s=>s.name===name).inherited_members;
        assert.equal(members.length,901);
        const overloads=members.filter(m=>m.signature.text.startsWith('overload('));
        assert.equal(overloads.length,300);
        for(let i=0;i<300;i++){
          const field=members.find(m=>m.signature.text.startsWith(`field${i}:`));
          assert.equal(field.signature.result,`[${expected}, "${i}"]`);
          const method=members.find(m=>m.signature.text.startsWith(`method${i}(`));
          assert.equal(method.signature.result,`"${i}"`);
          assert.deepEqual(method.signature.parameters.map(p=>p.type_text),[expected,`"${i}"`]);
          assert.equal(overloads[i].signature.result,`[${expected}, "${i}"]`);
          assert.equal(overloads[i].signature.parameters[0].type_text,`"${i}"`);
        }
        const generic=members.find(m=>m.signature.text.startsWith('generic<'));
        assert.equal(generic.signature.text,`generic<U extends ${expected} = ${expected}>(value: U, ...rest: ${expected}[]): U`);
      }
      const events=pkg.symbols.find(s=>s.name==='Emitter').events;
      assert.equal(events.length,300);
      for(let i=0;i<300;i++){
        const event=events.find(e=>e.name===`event${i}`);
        assert.deepEqual(event.parameters.map(p=>p.type_text),[`"${i}"`,'number | undefined']);
        assert.equal(event.parameters[1].optional,true);
      }
    }
  },
  'engine-typescript-scoped-types':env=>{
    const root=env.path('engine-typescript');mkdirSync(root,{recursive:true});
    const manifest=join(root,'package.json');
    writeFileSync(manifest,JSON.stringify({name:'scoped-types',version:'1.0.0',types:'index.d.ts'}));
    // Cross the native query batch boundary, reuse types within a declaration,
    // and instantiate the same base members differently in separate scopes.
    const source=type=>`export interface Base<T> {
      ${Array.from({length:300},(_,i)=>`field${i}: T;`).join('\n')}
      call(value: T): T;
      call(value: T, count: number): T[];
    }
    export interface Left extends Base<string> {}
    export interface Right extends Base<${type}> {}`;
    const extract=type=>{
      writeFileSync(join(root,'index.d.ts'),source(type));
      env.run(['extract-typescript','--manifest',manifest,'--typescript',env.compiler(),'-o',join(root,'model.json')]);
      return JSON.parse(readFileSync(join(root,'model.json'))).packages[0];
    };
    for(const type of ['number','boolean']){
      const pkg=extract(type);
      for(const [name,expected] of [['Left','string'],['Right',type]]){
        const members=pkg.symbols.find(s=>s.name===name).inherited_members;
        assert.equal(members.length,302);
        const fields=members.filter(m=>m.signature.text.startsWith('field'));
        assert.equal(fields.length,300);
        assert.ok(fields.every(m=>m.signature.result===expected));
        const calls=members.filter(m=>m.signature.text.startsWith('call('));
        assert.deepEqual(calls.map(m=>m.signature.result),[expected,expected+'[]']);
        assert.ok(calls.every(m=>m.signature.parameters[0].type_text===expected));
      }
    }
  },
  'engine-rust-compiler-reuse':env=>{
    const {root,extract,parity,source,dependency}=fixture(env,'engine-reuse');const first=extract();
    const deps=join(root,'target/grain-rustdoc/debug');
    const compilerFiles=()=>Object.fromEntries(readdirSync(deps,{recursive:true}).filter(n=>/[/\\]libengine_dep[^/\\]*\.(rmeta|rlib)$/.test(n)).map(n=>[n,statSync(join(deps,n)).mtimeMs]));
    const original=compilerFiles();assert.ok(Object.keys(original).length);assert.equal(extract(),first);assert.deepEqual(compilerFiles(),original,'dependency compiler outputs must be reused');
    parity();
    writeFileSync(join(root,'src/lib.rs'),source+'pub fn Added() {}\n');assert.ok(parity().symbols.some(s=>s.name==='Added'));
    writeFileSync(join(root,'src/lib.rs'),source);assert.ok(!parity().symbols.some(s=>s.name==='Added'));
    assert.ok(parity(['--features','extra']).symbols.some(s=>s.name==='Extra'));assert.ok(!parity().symbols.some(s=>s.name==='Extra'));
    writeFileSync(join(root,'dep/src/lib.rs'),dependency('u64'));assert.match(parity().symbols.find(s=>s.name==='dependency_value').signature.text,/u64/);assert.notDeepEqual(compilerFiles(),original);
    rmSync(join(root,'target/grain-rustdoc/doc/engine_fixture.json'));assert.match(parity().symbols.find(s=>s.name==='dependency_value').signature.text,/u64/);
  },
  'engine-rust-concurrent-features':async env=>{
    const {root,args,processEnv}=fixture(env,'engine-concurrent');
    const run=(key,flags)=>new Promise((resolve,reject)=>{const output=join(root,key+'.json');const child=spawn(env.bin,[...args,...flags,'-o',output],{cwd:env.root,env:processEnv,stdio:['ignore','ignore','pipe']});let error='';child.stderr.on('data',s=>error+=s);child.on('error',reject);child.on('exit',code=>code===0?resolve(JSON.parse(readFileSync(output)).packages[0]):reject(new Error(error)));});
    const [normal,extra]=await Promise.all([run('normal',[]),run('extra',['--features','extra'])]);
    assert.ok(!normal.symbols.some(s=>s.name==='Extra'));assert.ok(extra.symbols.some(s=>s.name==='Extra'));
  },
};
