#!/usr/bin/env python3
"""Real local/dependency edits in isolated copies, with fresh-result parity.
Use --memory for a separate 66-edit process-tree RSS diagnostic.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import statistics
import tempfile
import time
import subprocess
import threading

spec = importlib.util.spec_from_file_location('sessions', Path(__file__).with_name('typescript-incremental.py'))
sessions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sessions)


def exercise(binary, options, entry, original, needle, insertion, directory, runs, memory, prose=False, memory_runs=66):
    session = sessions.Session(binary, options, directory)
    samples = []
    worker_pids = set()
    reference_session = None
    if memory:
        reference_directory = directory / 'reference'
        reference_directory.mkdir(exist_ok=True)
        reference_session = sessions.Session(binary, options, reference_directory)
    baseline = session.request()
    assert not baseline['reused']
    try:
        for index in range(memory_runs if memory else runs):
            # Every edit is distinct, so reuse of an earlier result cannot pass.
            if prose:
                probe = f'Grain benchmark description {index:03}'
                text = original.replace(needle, f'/** {probe} */')
            else:
                probe = 'grainIncremental' + str(index)
                text = original.replace(needle, needle + insertion.replace('ITERATION', str(index)))
            entry.write_text(text)
            if memory:
                # Independent diagnostics sample while extracting and at the
                # request boundary. ps samples can miss brief RSS spikes.
                stop = threading.Event()
                peaks = []
                def sample():
                    while not stop.is_set():
                        tree = sessions.rss_tree(session.process.pid)
                        peaks.append(sum(item['rss_bytes'] for item in tree))
                        if stop.wait(0.05):
                            break
                sampler = threading.Thread(target=sample)
                sampler.start()
                try:
                    updated = session.request()
                finally:
                    stop.set()
                    sampler.join()
                assert peaks, 'Missing in-flight RSS samples'
            else:
                updated = session.request()
            if memory:
                processes = sessions.rss_tree(session.process.pid)
                worker_pids.update(item['pid'] for item in processes if item['pid'] != session.process.pid)
                updated['processes'] = processes
                updated['tree_rss_bytes'] = sum(item['rss_bytes'] for item in processes)
                updated['sampled_peak_tree_rss_bytes'] = max(updated['tree_rss_bytes'], *peaks)
            assert not updated['reused']
            package = json.loads(session.output.read_text())
            if prose:
                assert any(symbol['documentation']['markdown'] == probe for symbol in package['symbols'])
            else:
                assert any(symbol['name'] == probe or any(member.get('target', {}).get('path', [None])[-1] == probe for member in symbol.get('inherited_members', [])) for symbol in package['symbols'])
            del package
            assert updated['sha256'] != baseline['sha256']
            unchanged = session.request()
            assert unchanged['reused']
            assert updated['sha256'] == unchanged['sha256']
            # A fresh extractor in the same harness does not use the session or
            # filesystem tracker; its compiler always runs in a separate process.
            fresh = (reference_session or session).request(isolated=True)
            assert updated['sha256'] == fresh['sha256']
            samples.append({'edit': updated, 'unchanged': unchanged, 'fresh': fresh})
            if memory and (index + 1) % 16 == 0:
                print(json.dumps({'workload': directory.name, 'completed_edits': index + 1, 'tree_rss_mib': updated['tree_rss_bytes'] / 1048576}), flush=True)
    finally:
        session.close()
        if reference_session:
            reference_session.close()
    if memory:
        for _ in range(100):
            alive = {int(value) for value in subprocess.check_output(['ps', '-axo', 'pid='], text=True).split()}
            if not alive.intersection(worker_pids):
                break
            time.sleep(0.05)
        assert not alive.intersection(worker_pids), 'Compiler descendants survived session closure'
    return {'samples': samples, 'median_ms': {key: statistics.median(row[key]['ms'] for row in samples) for key in ['edit', 'unchanged', 'fresh']}, 'all_fresh_parity': True, 'compiler_descendants_reaped': True if memory else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ['package', 'workspace', 'compiler', 'directory', 'output']:
        parser.add_argument('--'+key, type=Path, required=True)
    parser.add_argument('--binary', type=Path, default=Path('target/release/examples/session'))
    parser.add_argument('--runs', type=int, default=5)
    parser.add_argument('--memory', action='store_true')
    parser.add_argument('--memory-runs', type=int, default=66)
    parser.add_argument('--local-only', action='store_true', help='Skip the shared dependency fixture')
    parser.add_argument('--prose', action='store_true', help='Measure position-preserving prose edits in TypeScript alongside structural dependency edits')
    args = parser.parse_args()
    args.directory = args.directory.resolve()
    args.directory.mkdir(parents=True, exist_ok=True)
    binary = args.binary.resolve()
    compiler = str(args.compiler.resolve())
    original_ts = args.package / 'lib/typescript.d.ts'
    original_dep = args.workspace / 'packages/collection/dist/index.d.ts'
    fingerprints = [sessions.sha(original_ts), sessions.sha(original_dep)]
    result = {'binary_sha256': sessions.sha(binary), 'diagnostic_memory': args.memory, 'prose_workload': args.prose,
              'prose_reuse_enabled': os.environ.get('GRAIN_EXPERIMENTAL_PROSE_REUSE') == '1',
              'method': 'Unique edits in isolated copies; every result byte-matched to fresh extraction; timings exclude linking and writing. Memory is sampled at 50 ms intervals and request boundaries without forced GC. Memory runs use a separate Rust client for fresh-reference extraction so its allocations are excluded from the measured session tree.'}
    with tempfile.TemporaryDirectory(prefix='inputs-', dir=args.directory) as temporary:
        root = Path(temporary)
        package = root / 'typescript'
        package.mkdir()
        shutil.copy2(args.package / 'package.json', package / 'package.json')
        shutil.copytree(args.package / 'lib', package / 'lib')
        entry = package / 'lib/typescript.d.ts'
        directory = args.directory / 'local'
        directory.mkdir(exist_ok=True)
        original = entry.read_text()
        needle = 'interface Node {'
        if args.prose:
            needle = '/** Grain benchmark description 999 */'
            namespace = 'declare namespace ts {'
            assert original.count(namespace) == 1
            original = original.replace(namespace, ';\n' + needle + '\n' + namespace)
            entry.write_text(original)
        result['local_edit'] = exercise(binary, {'manifest': str(package / 'package.json'), 'entry': str(entry), 'typescript': compiler},
            entry, original, needle, '\n        readonly grainIncrementalITERATION?: string;', directory, args.runs, args.memory, args.prose, args.memory_runs)
        if not args.local_only:
            packages = {}
            manifests = {}
            for name in ['collection', 'discord.js']:
                source = args.workspace / 'packages' / name
                destination = root / name
                destination.mkdir()
                manifest = json.loads((source / 'package.json').read_text())
                shutil.copy2(source / 'package.json', destination / 'package.json')
                folder = Path(manifest['types']).parts[0]
                shutil.copytree(source / folder, destination / folder)
                packages[manifest['name']] = destination
                manifests[name] = manifest
            for name in ['collection', 'discord.js']:
                target = root / name / 'node_modules'
                target.mkdir()
                for child in (args.workspace / 'packages' / name / 'node_modules').iterdir():
                    if child.name.startswith('.'):
                        continue
                    if child.name.startswith('@'):
                        (target / child.name).mkdir()
                        for scoped in child.iterdir():
                            (target / child.name / scoped.name).symlink_to(packages.get(child.name + '/' + scoped.name, scoped.resolve()), target_is_directory=True)
                    else:
                        (target / child.name).symlink_to(packages.get(child.name, child.resolve()), target_is_directory=True)
            directory = args.directory / 'dependency'
            directory.mkdir(exist_ok=True)
            entry = root / 'collection/dist/index.d.ts'
            result['dependency_edit'] = exercise(binary,
                {'manifest': str(root / 'discord.js/package.json'), 'entry': str(root / 'discord.js' / manifests['discord.js']['types']), 'typescript': compiler},
                entry, entry.read_text(), 'declare class Collection<Key, Value> extends Map<Key, Value> {',
                '\n    readonly grainIncrementalITERATION: string;', directory, args.runs, args.memory, memory_runs=args.memory_runs)
        assert fingerprints == [sessions.sha(original_ts), sessions.sha(original_dep)]
        result['original_inputs_unchanged'] = True
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2)+'\n')
    print(json.dumps({key: value['median_ms'] for key, value in result.items() if isinstance(value, dict) and 'median_ms' in value}))


if __name__ == '__main__':
    main()
