#!/usr/bin/env python3
"""Compare fresh extraction before/after one Node declaration edit in an isolated TypeScript package."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('before', 'after', 'package', 'compiler'):
        parser.add_argument('--' + key, required=True)
    parser.add_argument('--runs', type=int, default=5)
    parser.add_argument('--profile-runs', type=int, default=3)
    parser.add_argument('--directory', default='.grain/typescript-source-edit')
    parser.add_argument('--output', default='benchmarks/results/typescript-source-edit.json')
    args = parser.parse_args()
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    package = Path(args.package).resolve()
    source_path = package / 'lib/typescript.d.ts'
    source = source_path.read_text()
    needle = 'interface Node {'
    if source.count(needle) != 1:
        parser.error('Expected exactly one interface Node declaration in lib/typescript.d.ts')
    edit = '\n        readonly grainBenchmarkEdit?: string;'
    result = {
        'method': 'Isolated package copy; add one optional member to Node. Each sample is a fresh process, not incremental extraction.',
        'source_package': str(package),
        'source_sha256': hashlib.sha256(source_path.read_bytes()).hexdigest(),
        'edit': {'find': needle, 'replace': needle + edit},
        'states': {},
    }
    with tempfile.TemporaryDirectory(prefix='package-', dir=directory) as temporary:
        fixture = Path(temporary)
        shutil.copy2(package / 'package.json', fixture / 'package.json')
        shutil.copytree(package / 'lib', fixture / 'lib')
        entry = fixture / 'lib/typescript.d.ts'
        workloads = directory / 'workloads.json'
        workloads.write_text(json.dumps([{
            'name': 'typescript', 'manifest': str(fixture / 'package.json'),
            'entry': str(entry), 'typescript': str(Path(args.compiler).resolve()),
        }]))
        for state, content in [('original', source), ('edited', source.replace(needle, needle + edit))]:
            entry.write_text(content)
            output = directory / (state + '.json')
            subprocess.run([
                sys.executable, str(Path(__file__).with_name('typescript-engine.py')),
                '--before', args.before, '--after', args.after, '--workloads', str(workloads),
                '--runs', str(args.runs), '--profile-runs', str(args.profile_runs), '--extract-only',
                '--directory', str(directory / state), '--output', str(output),
            ], check=True)
            result['states'][state] = json.loads(output.read_text())
        original = result['states']['original']['extraction']['typescript']
        edited = result['states']['edited']['extraction']['typescript']
        if original['output_sha256'] == edited['output_sha256']:
            raise RuntimeError('Declaration edit did not change the extracted model')
        for variant in ('before', 'after'):
            model = json.loads((directory / 'edited' / f'extract-typescript-{variant}.json').read_text())
            if not any(symbol['name'] == 'grainBenchmarkEdit' for pkg in model['packages'] for symbol in pkg['symbols']):
                raise RuntimeError(f'{variant} omitted the added member')
        if hashlib.sha256(source_path.read_bytes()).hexdigest() != result['source_sha256']:
            raise RuntimeError('Source package changed during the benchmark')
        result['edit_observed_in_both_variants'] = True
        result['source_package_unchanged'] = True
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
