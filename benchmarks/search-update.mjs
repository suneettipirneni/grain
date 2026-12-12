import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import MiniSearch from '../crates/site/assets/vendor/minisearch.mjs';
const {before,after}=JSON.parse(readFileSync(process.argv[2]));
const options={fields:['title','headings','text'],storeFields:['title','url','description','text','kind','package']};
const rows=[];
for(let n=0;n<3;n++){
  const full=new MiniSearch(options);let started=performance.now();full.addAll(after);const fullMs=performance.now()-started;
  const old=new Map(before.map(d=>[d.id,d]));const changed=after.filter(d=>JSON.stringify(old.get(d.id))!==JSON.stringify(d));const ids=new Set(after.map(d=>d.id));const removed=before.filter(d=>!ids.has(d.id));
  const incremental=new MiniSearch(options);incremental.addAll(before);started=performance.now();
  for(const d of removed)incremental.discard(d.id);
  for(const d of changed){if(old.has(d.id))incremental.replace(d);else incremental.add(d);}
  const replaceMs=performance.now()-started;
  const query='Updated';const result=index=>index.search(query).map(r=>r.id).sort();
  if(JSON.stringify(result(full))!==JSON.stringify(result(incremental)))throw new Error('search candidate mismatch');
  rows.push({full_index_ms:fullMs,replace_changed_ms:replaceMs,full_json_bytes:Buffer.byteLength(JSON.stringify(after)),changed_json_bytes:Buffer.byteLength(JSON.stringify(changed)),changed_records:changed.length});
}
process.stdout.write(JSON.stringify({environment:'Node '+process.version,records:after.length,candidate:'Full lazy index versus changed-record replacement in an already resident index',runs:rows}));
