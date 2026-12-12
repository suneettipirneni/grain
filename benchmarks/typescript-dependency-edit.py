#!/usr/bin/env python3
"""Check extraction/link parity after editing a shared Collection declaration in an isolated discord.js workspace."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('before', 'after', 'workspace', 'compiler'):
        parser.add_argument('--' + key, required=True)
    parser.add_argument('--directory', default='.grain/typescript-dependency-edit')
    parser.add_argument('--output', default='benchmarks/results/typescript-dependency-edit.json')
    args = parser.parse_args()
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    sources = Path(args.workspace).resolve() / 'packages'
    original = sources / 'collection/dist/index.d.ts'
    result = {'method': 'Isolated real package declarations with read-only dependency symlinks. Fresh extraction and linking in each state; no timing claim.',
              'source_workspace': str(sources.parent), 'source_sha256': digest(original), 'states': {}}
    binaries = {'before': str(Path(args.before).resolve()), 'after': str(Path(args.after).resolve())}
    result['binary_sha256'] = {key: digest(Path(value)) for key, value in binaries.items()}
    with tempfile.TemporaryDirectory(prefix='workspace-', dir=directory) as temporary:
        root = Path(temporary)
        names = ('collection', 'discord.js')
        packages = {}
        manifests = {}
        for name in names:
            source = sources / name
            destination = root / name
            destination.mkdir()
            manifest = json.loads((source / 'package.json').read_text())
            shutil.copy2(source / 'package.json', destination / 'package.json')
            folder = Path(manifest['types']).parts[0]
            shutil.copytree(source / folder, destination / folder)
            packages[manifest['name']] = destination
            manifests[name] = manifest
        for name in names:
            destination = root / name / 'node_modules'
            destination.mkdir()
            for entry in (sources / name / 'node_modules').iterdir():
                if entry.name.startswith('.'):
                    continue
                if entry.name.startswith('@'):
                    (destination / entry.name).mkdir()
                    for child in entry.iterdir():
                        target = packages.get(entry.name + '/' + child.name, child.resolve())
                        (destination / entry.name / child.name).symlink_to(target, target_is_directory=True)
                else:
                    (destination / entry.name).symlink_to(packages.get(entry.name, entry.resolve()), target_is_directory=True)
        entry = root / 'collection/dist/index.d.ts'
        source = entry.read_text()
        needle = 'declare class Collection<Key, Value> extends Map<Key, Value> {'
        if source.count(needle) != 1:
            raise RuntimeError('Expected one Collection class declaration')
        edit = '\n    readonly grainAllocationProbe: string;'
        result['edit'] = {'find': needle, 'replace': needle + edit}
        messages = directory / 'messages.json'
        messages.write_text(json.dumps({'compiler': {'default': {'severity': 'warning'}}}))
        for state, text in [('original', source), ('edited', source.replace(needle, needle + edit))]:
            entry.write_text(text)
            result['states'][state] = {}
            linked_hash = None
            for variant, binary in binaries.items():
                outputs = []
                hashes = {}
                for name in names:
                    output = directory / f'{state}-{name}-{variant}.json'
                    command = [binary, 'extract-typescript', '--manifest', str(root / name / 'package.json'),
                               '--entry', str(root / name / manifests[name]['types']),
                               '--typescript', str(Path(args.compiler).resolve()), '-o', str(output)]
                    process = subprocess.run(command, capture_output=True, text=True)
                    if process.returncode:
                        raise RuntimeError(process.stderr)
                    outputs.append(output)
                    hashes[name] = digest(output)
                output = directory / f'{state}-linked-{variant}.json'
                process = subprocess.run([binary, 'link', *map(str, outputs), '--messages', str(messages), '-o', str(output)], capture_output=True, text=True)
                if process.returncode:
                    raise RuntimeError(process.stderr)
                model = json.loads(output.read_text())
                discord = next(p for p in model['packages'] if p['id']['name'] == 'discord.js')
                limited = next(s for s in discord['symbols'] if s['name'] == 'LimitedCollection')
                inherited = [m for m in limited['inherited_members'] if m['target']['path'][-1] == 'grainAllocationProbe']
                if bool(inherited) != (state == 'edited'):
                    raise RuntimeError('Dependency edit did not propagate to LimitedCollection')
                if inherited:
                    collection = next(p for p in model['packages'] if p['id']['name'] == '@discordjs/collection')
                    member = next(s for s in collection['symbols'] if s['name'] == 'grainAllocationProbe')
                    if inherited[0]['target'].get('target') != member['id'] or inherited[0]['signature']['result'] != 'string':
                        raise RuntimeError('Edited inherited member did not resolve to its dependency declaration')
                hashes['linked'] = digest(output)
                if linked_hash is not None and hashes != result['states'][state]['before']:
                    raise RuntimeError('Before/after extraction or link parity failed')
                linked_hash = hashes['linked']
                result['states'][state][variant] = hashes
        result['dependency_edit_observed_and_linked'] = True
        if digest(original) != result['source_sha256']:
            raise RuntimeError('Original dependency changed')
        result['source_unchanged'] = True
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + '\n')
    print('Dependency edit propagated, linked correctly, and preserved before/after parity.')


if __name__ == '__main__':
    main()
