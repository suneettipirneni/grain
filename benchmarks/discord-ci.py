"""Run discord.js's documentation workflow in a dedicated disposable checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import statistics
import subprocess
import time

from discord_coverage import coverage

EXTRACT = 'api-extractor run --local --minify && generate-split-documentation'


def inputs(folder):
    # Resolve the active values in the upstream JSONC files, excluding examples.
    def config(path):
        # The upstream files use standalone line comments and block comments.
        text = re.sub(r'^\s*/\*.*?\*/', '', path.read_text(), flags=re.M | re.S)
        text = re.sub(r'^\s*//.*$', '', text, flags=re.M)
        return json.loads(text)

    settings = config(folder / 'api-extractor.json')
    base = config(folder / settings['extends'])
    base.update(settings)

    def path(value):
        return value.replace('<projectFolder>', str(folder))

    return dict(language='typescript', manifest=str(folder / 'package.json'),
                entry=path(base['mainEntryPointFilePath']),
                tsconfig=path(base['compiler']['tsconfigFilePath']),
                bundle=base['bundledPackages'])


def settings(folder, out):
    package = json.loads((folder / 'package.json').read_text())
    cfg = dict(input=inputs(folder), messages={k: dict(default=dict(severity='warning'))
               for k in ['compiler', 'extractor', 'documentation']},
               outputs=dict(model=dict(path=str(out / 'model.json')),
                            fragments=dict(path=str(out / 'fragments'))))
    if package['name'] == 'discord.js':
        cfg['doc_parsers'] = [dict(builtin='jsdoc', root=str(folder), options=dict(
            package='npm:discord.js@' + package['version'], source='src'))]
    return cfg


def files_digest(folder):
    files = sorted(p for root in ['src', 'dist-docs', 'typings']
                   for p in (folder / root).rglob('*') if p.is_file())
    files += [folder / 'tsconfig.docs.json', folder / 'api-extractor.json']
    files += sorted((folder / 'dist').rglob('*.d.ts'))
    if folder.name == 'discord.js':
        files += [folder / 'docs/index.json']
    bundled = []
    for package in inputs(folder)['bundle']:
        dep = folder / 'node_modules' / package
        bundled.append(dep / 'package.json')
        # Workspace dist declarations are already hashed with their package.
        if package == 'discord-api-types':
            bundled.extend(sorted(dep.rglob('*.d.ts')))
    files += bundled
    h = hashlib.sha256()
    for f in files:
        h.update(str(f.relative_to(folder)).encode() + b'\0')
        h.update(hashlib.sha256(f.read_bytes()).digest())
    for name in ['api-extractor.json', 'tsconfig.docs.json', 'tsconfig.base.json', 'pnpm-lock.yaml']:
        h.update((folder.parents[1] / name).read_bytes())
    if folder.name == 'discord.js':
        docgen = json.loads((folder / 'docs/docs.json').read_text())
        docgen['meta'].pop('date', None)
        h.update(json.dumps(docgen, sort_keys=True).encode())
    return dict(sha256=h.hexdigest(), files=len(files),
                declarations=sum(f.name.endswith('.d.ts') and 'dist' not in f.parts and 'node_modules' not in f.parts for f in files),
                external_declarations=sum(f.name.endswith('.d.ts') for f in bundled),
                js=sum(f.suffix == '.js' for f in files))


def verify_bridge(binary, compiler, packages, out, env):
    """Compare full models outside the timed workload, including diagnostics."""
    hashes = {}
    for manifest in packages:
        folder = manifest.parent
        work = out / folder.name
        config = json.loads((work / 'config.json').read_text())
        config['input']['typescript'] = str(compiler)
        model = work / 'bridge.json'
        config['outputs'] = dict(model=dict(path=str(model)))
        path = work / 'bridge-config.json'
        path.write_text(json.dumps(config, indent=2))
        model.unlink(missing_ok=True)
        with (work / 'bridge.log').open('wb') as stream:
            subprocess.run([binary, 'run', '--config', path], cwd=folder, check=True,
                           env=dict(env, GRAIN_TYPESCRIPT_BACKEND='bridge'),
                           stdout=stream, stderr=subprocess.STDOUT)
        hashes[folder.name] = dict(native=hashlib.sha256((work / 'model.json').read_bytes()).hexdigest(),
                                  bridge=hashlib.sha256(model.read_bytes()).hexdigest())
    (out / 'backends.json').write_text(json.dumps(hashes, indent=2))
    mismatch = [name for name, pair in hashes.items() if pair['native'] != pair['bridge']]
    if mismatch:
        raise RuntimeError(f'Grain model mismatch in {mismatch}')


def run(args):
    root, out, binary = args.checkout.resolve(), args.output.resolve(), args.binary.resolve()
    if not (root / '.grain-disposable').is_file() or out.is_relative_to(root):
        raise ValueError('Use a disposable clone marked .grain-disposable and an external output directory')
    env = dict(os.environ, TURBO_CACHE='local:rw', TURBO_TELEMETRY_DISABLED='1')
    env.pop('GRAIN_TYPESCRIPT_BACKEND', None)
    env.pop('GRAIN_PROFILE', None)
    if args.runs < 1:
        raise ValueError('Expected at least one round')
    if subprocess.run(['git', 'diff', '--quiet', 'HEAD', '--', 'packages'], cwd=root).returncode:
        raise ValueError('The disposable checkout must have clean package sources')
    out.mkdir(parents=True, exist_ok=True)
    marker = out / '.grain-results'
    if any(out.iterdir()) and not marker.is_file():
        raise ValueError('Use an empty directory for benchmark results')
    marker.touch()
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    (out / 'revision.txt').write_text(revision + '\n')
    originals = {}
    for path in sorted(root.glob('packages/*/package.json')):
        raw = path.read_text()
        scripts = json.loads(raw).get('scripts', {})
        if 'docs' not in scripts:
            continue
        if raw.count(EXTRACT) != 1:
            raise ValueError(f'Unsupported CI task in {path}')
        originals[path] = raw
        work = out / path.parent.name
        work.mkdir(exist_ok=True)
        (work / 'config.json').write_text(json.dumps(settings(path.parent, work), indent=2))
    if not originals:
        raise ValueError('No documentation packages')

    def select(native):
        for path, raw in originals.items():
            config = out / path.parent.name / 'config.json'
            command = shlex.join([str(binary), 'run', '--config', str(config)])
            path.write_text(raw.replace(EXTRACT, json.dumps(command)[1:-1]) if native else raw)

    def task(name, label):
        log = out / (label + '.log')
        with log.open('wb') as stream:
            start = time.perf_counter()
            with subprocess.Popen(['pnpm', 'run', name], cwd=root, env=env,
                                  stdout=stream, stderr=subprocess.STDOUT) as result:
                if args.memory and name == 'docs':
                    from discord_memory import monitor
                    rows = monitor(result, start)
                result.wait()
            elapsed = time.perf_counter() - start
        if result.returncode:
            raise RuntimeError(f'Failed {label}, see {log}')
        if args.memory and name == 'docs':
            (out / (label + '.json')).write_text(json.dumps(rows))
            print(label, 'peak physical bytes', max(row[2] for row in rows))
        return elapsed

    samples = {'upstream': [], 'grain': []}
    reference = None
    try:
        # Changing package scripts changes build hashes. Warm both build graphs.
        for native in [False, True]:
            select(native)
            task('build', 'build-' + str(native))
        if args.prepare:
            return
        for i in range(args.runs):
            for tool in (samples if i % 2 == 0 else reversed(samples)):
                select(tool == 'grain')
                for p in originals:
                    work = out / p.parent.name
                    if tool == 'grain':
                        (work / 'model.json').unlink(missing_ok=True)
                        if (work / 'fragments').exists():
                            shutil.rmtree(work / 'fragments')
                    else:
                        (p.parent / 'docs/docs.api.json').unlink(missing_ok=True)
                        for split in p.parent.glob('docs/*/split'):
                            shutil.rmtree(split)
                seconds = task('docs', f'{tool}-{i}')
                print(i, tool, seconds, flush=True)
                log = (out / f'{tool}-{i}.log').read_text()
                cached = re.search(r'Cached:\s+(\d+) cached, (\d+) total', log)
                if not cached or int(cached[2]) - int(cached[1]) != len(originals):
                    raise RuntimeError('Expected only the documentation tasks to miss Turbo cache')
                # Restore workspace manifests before hashing bundled dependencies.
                select(False)
                current = {}
                for p in originals:
                    folder = p.parent
                    work = out / folder.name
                    current[folder.name] = files_digest(folder)
                    if tool == 'grain':
                        if not (work / 'model.json').is_file() or not (work / 'fragments/manifest.json').is_file():
                            raise RuntimeError(f'Missing Grain publication for {folder.name}')
                    else:
                        if not (folder / 'docs/docs.api.json').is_file() or not any(folder.glob('docs/*/split/*.json')):
                            raise RuntimeError(f'Missing upstream publication for {folder.name}')
                if reference is None:
                    reference = current
                    (out / 'inputs.json').write_text(json.dumps(reference, indent=2))
                if reference != current:
                    raise RuntimeError('Source or emitted declaration changes between runs')
                samples[tool].append(seconds)
                (out / 'samples.json').write_text(json.dumps(samples, indent=2))
    finally:
        select(False)
    checks = {p.parent.name: coverage(p.parent, out / p.parent.name / 'model.json')
              for p in originals}
    (out / 'coverage.json').write_text(json.dumps(checks, indent=2))
    print({name: statistics.median(values) for name, values in samples.items()})
    if args.verify_bridge:
        verify_bridge(binary, args.verify_bridge.resolve(strict=True), originals, out, env)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('checkout', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--binary', type=Path, default=Path('target/release/grain'))
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--verify-bridge', type=Path, metavar='COMPILER')
    parser.add_argument('--memory', action='store_true')
    parser.add_argument('--prepare', action='store_true')
    run(parser.parse_args())
