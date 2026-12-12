#!/usr/bin/env python3
"""Compare two release CLIs on local TypeScript packages and identical link inputs."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import statistics
import subprocess
import time


def digest(path):
    value = hashlib.sha256()
    with open(path, 'rb') as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()


def profiles(stderr):
    return [json.loads(line.removeprefix('GRAIN_PROFILE '))
            for line in stderr.splitlines() if line.startswith('GRAIN_PROFILE ')]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--before', required=True)
    parser.add_argument('--after', required=True)
    parser.add_argument('--workloads', required=True, help='JSON array: name, manifest, entry, typescript, optional tsconfig')
    parser.add_argument('--runs', type=int, default=5)
    parser.add_argument('--profile-runs', type=int, default=1)
    parser.add_argument('--extract-only', action='store_true', help='Skip the separate linker workloads')
    parser.add_argument('--directory', default='.grain/typescript-benchmark')
    parser.add_argument('--output', default='.grain/typescript-benchmark.json')
    args = parser.parse_args()
    if args.runs < 1 or args.profile_runs < 1:
        parser.error('--runs and --profile-runs must be positive')
    binaries = {key: str(Path(getattr(args, key)).resolve()) for key in ('before', 'after')}
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    workloads = json.loads(Path(args.workloads).read_text())
    result = {
        'platform': platform.platform(), 'runs': args.runs, 'profile_runs': args.profile_runs,
        'binary_sha256': {key: digest(value) for key, value in binaries.items()},
        'method': 'Fresh process per run, no Grain result cache; OS caches retained. Warmup followed by alternating before/after rounds. Profiling runs separate from timing runs.',
        'memory': 'OS maximum resident set size from /usr/bin/time; not summed concurrent process-tree memory. An unreferenced Go child can be omitted depending on reaping timing; use separate Node/Go diagnostics for small compiler-dominated workloads.',
        'extraction': {}, 'linking': {},
    }

    def run(variant, command, output, profile=False):
        env = dict(os.environ)
        env.pop('GRAIN_PROFILE', None)
        if profile:
            env['GRAIN_PROFILE'] = '1'
        executable = [binaries[variant], *command, '-o', str(output)]
        if not profile:
            executable = ['/usr/bin/time', '-l' if platform.system() == 'Darwin' else '-v', *executable]
        start = time.perf_counter()
        process = subprocess.run(executable, env=env, capture_output=True, text=True)
        elapsed = (time.perf_counter() - start) * 1000
        if process.returncode:
            raise RuntimeError(f'{variant} failed: {process.stderr}')
        if profile:
            return profiles(process.stderr)
        pattern = r'(\d+)\s+maximum resident set size' if platform.system() == 'Darwin' else r'Maximum resident set size \(kbytes\):\s*(\d+)'
        match = re.search(pattern, process.stderr)
        if not match:
            raise RuntimeError(f'Missing OS memory measurement: {process.stderr}')
        rss = int(match[1]) * (1 if platform.system() == 'Darwin' else 1024)
        return {'wall_ms': elapsed, 'peak_rss_bytes': rss}

    def compare(name, command):
        outputs = {variant: directory / f'{name}-{variant}.json' for variant in binaries}
        first = {}
        expected = None

        def measured(variant, profile=False):
            nonlocal expected
            sample = run(variant, command, outputs[variant], profile)
            actual = digest(outputs[variant])
            if expected is None:
                expected = actual
            if actual != expected:
                raise RuntimeError(f'Output parity failed for {name}: {variant}')
            return sample

        for variant in binaries:
            first[variant] = measured(variant)
        samples = {variant: [] for variant in binaries}
        for index in range(args.runs):
            order = ('before', 'after') if index % 2 == 0 else ('after', 'before')
            for variant in order:
                samples[variant].append(measured(variant))
        medians = {variant: {key: statistics.median(sample[key] for sample in rows)
                             for key in ('wall_ms', 'peak_rss_bytes')}
                   for variant, rows in samples.items()}
        profile_samples = {variant: [] for variant in binaries}
        for index in range(args.profile_runs):
            order = ('before', 'after') if index % 2 == 0 else ('after', 'before')
            for variant in order:
                profile_samples[variant].append(measured(variant, True))
        summary = {
            'first_observed': first, 'samples': samples, 'median': medians,
            'speedup': medians['before']['wall_ms'] / medians['after']['wall_ms'],
            'profiles': {variant: samples[0] for variant, samples in profile_samples.items()},
            'profile_samples': profile_samples, 'output_sha256': expected,
            'output_bytes': outputs['before'].stat().st_size,
        }
        print(name, json.dumps(medians), flush=True)
        return summary, outputs['before']

    models = []
    for workload in workloads:
        name = workload['name']
        command = ['extract-typescript']
        for key in ('manifest', 'entry', 'typescript', 'tsconfig'):
            if workload.get(key):
                command += ['--' + key, str(Path(workload[key]).resolve())]
        summary, model_path = compare('extract-' + name, command)
        manifest = json.loads(Path(workload['manifest']).read_text())
        model = json.loads(model_path.read_text())
        summary.update({
            'package': f"{manifest['name']}@{manifest['version']}",
            'workload': workload,
            'manifest_sha256': digest(workload['manifest']),
            'entry_sha256': digest(workload['entry']),
            'symbols': sum(len(package['symbols']) for package in model['packages']),
            'diagnostics': sum(len(package['diagnostics']) for package in model['packages']),
        })
        result['extraction'][name] = summary
        models.append(model_path)

    if args.extract_only:
        destination = Path(args.output)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(json.dumps(result, indent=2) + '\n')
        return

    # Keep existing compiler diagnostics visible, but don't let pre-existing
    # errors prevent the linker benchmark from producing a comparable model.
    messages = directory / 'messages.json'
    messages.write_text(json.dumps({'compiler': {'default': {'severity': 'warning'}}}))
    for name, paths in [('combined', models)]:
        summary, _ = compare('link-' + name, ['link', *map(str, paths), '--messages', str(messages)])
        result['linking'][name] = summary

    # A separate stress case forces symbolic resolution instead of merely
    # retaining compiler-resolved targets. It is not an extraction workload.
    def clear_targets(value):
        if isinstance(value, dict):
            if 'path' in value and isinstance(value.get('target'), str):
                del value['target']
            for item in value.values():
                clear_targets(item)
        elif isinstance(value, list):
            for item in value:
                clear_targets(item)

    unresolved = []
    for index, path in enumerate(models):
        value = json.loads(path.read_text())
        clear_targets(value)
        destination = directory / f'unresolved-{index}.json'
        destination.write_text(json.dumps(value, indent=2) + '\n')
        unresolved.append(destination)
    summary, _ = compare('link-unresolved', ['link', *map(str, unresolved), '--messages', str(messages)])
    result['linking']['unresolved'] = summary
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
