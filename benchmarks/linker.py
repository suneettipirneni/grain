#!/usr/bin/env python3
"""Compare linker time, peak RSS and output parity across saved release binaries."""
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
    result = hashlib.sha256()
    with open(path, 'rb') as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', action='append', required=True, help='LABEL=/path/to/grain; repeat for each variant')
    parser.add_argument('--workloads', required=True, help='JSON list of {name, models: [paths], messages?: path, stdout?: bool}')
    parser.add_argument('--runs', type=int, default=7)
    parser.add_argument('--profile-runs', type=int, default=1, help='Separate instrumented rounds for stage medians')
    parser.add_argument('--directory', default='.grain/linker-benchmark')
    parser.add_argument('--output', default='.grain/linker-benchmark.json')
    args = parser.parse_args()
    if args.runs < 1 or args.profile_runs < 1:
        parser.error('--runs and --profile-runs must be positive')
    binaries = {}
    for binary in args.binary:
        label, separator, path = binary.partition('=')
        if not separator or not re.fullmatch(r'[a-zA-Z0-9_-]+', label) or label in binaries:
            parser.error('--binary requires a unique LABEL=/path/to/grain')
        binaries[label] = str(Path(path).resolve())
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    workloads = json.loads(Path(args.workloads).read_text())
    result = {
        'platform': platform.platform(), 'runs': args.runs, 'profile_runs': args.profile_runs,
        'method': 'Fresh process each run; OS caches retained. First-observed runs excluded from medians; variant order rotates and reverses. Profiles run separately. Every output hash must match.',
        'memory': 'OS maximum resident set size from /usr/bin/time, not aggregate system memory.',
        'binaries': {label: {'path': path, 'sha256': digest(path)} for label, path in binaries.items()},
        'workloads': {},
    }
    for workload in workloads:
        name = workload['name']
        if not re.fullmatch(r'[a-zA-Z0-9_-]+', name) or name in result['workloads']:
            parser.error('workload names must be unique simple labels')
        models = [str(Path(path).resolve()) for path in workload['models']]
        command = ['link', *models]
        if workload.get('messages'):
            command += ['--messages', str(Path(workload['messages']).resolve())]
        expected = None

        def run(label, profile=False):
            nonlocal expected
            output = directory / f'{name}-{label}.json'
            env = dict(os.environ)
            env.pop('GRAIN_PROFILE', None)
            if profile:
                env['GRAIN_PROFILE'] = '1'
            invocation = [binaries[label], *command]
            if not workload.get('stdout'):
                invocation += ['-o', str(output)]
            if not profile:
                invocation = ['/usr/bin/time', '-l' if platform.system() == 'Darwin' else '-v', *invocation]
            start = time.perf_counter()
            if workload.get('stdout'):
                with output.open('wb') as destination:
                    process = subprocess.run(invocation, stdout=destination, stderr=subprocess.PIPE, text=True, env=env)
            else:
                process = subprocess.run(invocation, capture_output=True, text=True, env=env)
            elapsed = (time.perf_counter() - start) * 1000
            if process.returncode:
                raise RuntimeError(f'{name}/{label}: {process.stderr}')
            actual = digest(output)
            if expected is None:
                expected = actual
            if actual != expected:
                raise RuntimeError(f'Output mismatch: {name}/{label}')
            if profile:
                return [json.loads(line.removeprefix('GRAIN_PROFILE ')) for line in process.stderr.splitlines()
                        if line.startswith('GRAIN_PROFILE ')]
            pattern = r'(\d+)\s+maximum resident set size' if platform.system() == 'Darwin' else r'Maximum resident set size \(kbytes\):\s*(\d+)'
            match = re.search(pattern, process.stderr)
            if not match:
                raise RuntimeError(f'Missing resource counters: {process.stderr}')
            return {'wall_ms': elapsed, 'peak_rss_bytes': int(match[1]) * (1 if platform.system() == 'Darwin' else 1024)}

        first = {label: run(label) for label in binaries}
        samples = {label: [] for label in binaries}
        labels = list(binaries)
        for index in range(args.runs):
            offset = index % len(labels)
            order = labels[offset:] + labels[:offset]
            if index // len(labels) % 2:
                order.reverse()
            for label in order:
                samples[label].append(run(label))
        medians = {label: {metric: statistics.median(sample[metric] for sample in rows)
                           for metric in ('wall_ms', 'peak_rss_bytes')}
                   for label, rows in samples.items()}
        profile_samples = {label: [] for label in binaries}
        for index in range(args.profile_runs):
            offset = index % len(labels)
            order = labels[offset:] + labels[:offset]
            if index // len(labels) % 2:
                order.reverse()
            for label in order:
                profile_samples[label].append(run(label, True))
        stage_medians = {}
        for label, rounds in profile_samples.items():
            stages = {}
            for records in rounds:
                sums = {}
                for record in records:
                    if 'ms' in record:
                        stage = record['stage']
                        sums[stage] = sums.get(stage, 0) + record['ms']
                for stage, elapsed in sums.items():
                    stages.setdefault(stage, []).append(elapsed)
            stage_medians[label] = {stage: statistics.median(values) for stage, values in stages.items()}
        result['workloads'][name] = {
            'destination': 'stdout' if workload.get('stdout') else 'file',
            'inputs': [{'path': path, 'bytes': Path(path).stat().st_size, 'sha256': digest(path)} for path in models],
            'messages': json.loads(Path(workload['messages']).read_text()) if workload.get('messages') else None,
            'first_observed': first, 'samples': samples, 'median': medians,
            'profiles': {label: rounds[0] for label, rounds in profile_samples.items()},
            'profile_samples': profile_samples, 'stage_median_ms': stage_medians,
            'output_sha256': expected,
        }
        print(name, json.dumps(medians), flush=True)
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
