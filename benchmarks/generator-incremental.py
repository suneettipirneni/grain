#!/usr/bin/env python3
"""M3 clean/cold-cache/warm-cache measurements and deterministic artifact parity."""
import argparse,hashlib,json,pathlib,platform,re,shutil,statistics,subprocess,tempfile,time
from generator import corpus,output_hash

def run(binary,args):
    command=['/usr/bin/time','-l' if platform.system()=='Darwin' else '-v',str(binary),*args,'--json']
    start=time.perf_counter();p=subprocess.run(command,capture_output=True,text=True);
    if p.returncode: raise RuntimeError(p.stderr)
    elapsed=(time.perf_counter()-start)*1000
    report=json.loads(p.stdout)
    match=re.search(r'(\d+)\s+maximum resident set size',p.stderr) if platform.system()=='Darwin' else re.search(r'Maximum resident set size \(kbytes\):\s*(\d+)',p.stderr)
    keys=['pages','rendered_pages','reused_pages','extractor_runs','extraction_cache_hits','written_files','reused_files','removed_files','workers','bytes','stages_ms']
    return {'wall_ms':elapsed,'peak_rss_bytes':int(match[1])*(1 if platform.system()=='Darwin' else 1024) if match else None,**{k:report[k] for k in keys}}

def measure(binary,root,args,edit,runs):
    output=root/'out';cache=root/'cache';base=['build',*args,'-o',str(output),'--cache-dir',str(cache)]
    clean=[run(binary,[*base,'--no-cache']) for _ in range(runs)]
    cold=run(binary,base);reference=output_hash(output)[0]
    warm=[run(binary,base) for _ in range(runs)];assert output_hash(output)[0]==reference
    before=json.loads((output/'_grain/search.json').read_text())
    edits=[]
    for n in range(runs):edit(n);edits.append(run(binary,base))
    incremental=output_hash(output)[0];after=json.loads((output/'_grain/search.json').read_text())
    clean_after=run(binary,[*base,'--no-cache']);assert output_hash(output)[0]==incremental
    candidate=root/'search-candidate.json';candidate.write_text(json.dumps({'before':before,'after':after}))
    search=json.loads(subprocess.check_output(['node','benchmarks/search-update.mjs',str(candidate)],text=True))
    return {'uncached':clean,'empty_grain_cache':cold,'warm_cache':warm,'prose_edits':edits,'clean_after_edit':clean_after,'parity':True,'search':search}

def main():
    p=argparse.ArgumentParser();p.add_argument('--binary',default='target/release/grain');p.add_argument('--pages',nargs='+',type=int,default=[1000,10000]);p.add_argument('--runs',type=int,default=3);p.add_argument('--output',default='benchmarks/results/generator-m3-timing.json');a=p.parse_args();binary=pathlib.Path(a.binary).resolve()
    result={'platform':platform.platform(),'binary_sha256':hashlib.sha256(binary.read_bytes()).hexdigest(),'method':'Sequential release processes, three samples per mode by default. OS and compiler caches retained; empty Grain cache explicitly measured. Wall time includes publication; browser and installation excluded. No-op and final edit artifacts compared byte for byte with clean builds. Search candidate CPU measured separately in Node, not browser latency.','markdown':[]}
    for count in a.pages:
        with tempfile.TemporaryDirectory(prefix='grain-m3-bench-') as temp:
            root=pathlib.Path(temp);corpus(root/'docs',count);page=root/'docs/section-0000/page-00000.md';original=page.read_text()
            row=measure(binary,root,[str(root/'docs')],lambda n:page.write_text(original+f'\nUpdated prose {n}.\n'),a.runs);row['pages']=count;result['markdown'].append(row)
            print(count,'pages:',{name:round(statistics.median(r['wall_ms'] for r in row[name]),1) for name in ['uncached','warm_cache','prose_edits']},flush=True)
    result['mixed']={}
    for mode in ['imported','source']:
        with tempfile.TemporaryDirectory(prefix='grain-m3-api-') as temp:
            root=pathlib.Path(temp);shutil.copytree('fixtures/generator-api',root/'fixture',ignore=shutil.ignore_patterns('target','.grain'));guide=root/'fixture/docs/index.md';original=guide.read_text()
            config=root/'fixture'/('imported.json' if mode=='imported' else 'grain.json')
            row=measure(binary,root,['--config',str(config)],lambda n:guide.write_text(original+f'\nUpdated prose {n}.\n'),a.runs);result['mixed'][mode]=row
            assert all(r['extractor_runs']==0 for r in row['prose_edits']);print(mode,{name:round(statistics.median(r['wall_ms'] for r in row[name]),1) for name in ['uncached','warm_cache','prose_edits']},flush=True)
    pathlib.Path(a.output).write_text(json.dumps(result,indent=2)+'\n')
if __name__=='__main__':main()
