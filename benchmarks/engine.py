#!/usr/bin/env python3
"""Measure the Rust extraction CLI independently of any site renderer."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import statistics
import subprocess
import tempfile
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bin', default='target/release/grain')
    parser.add_argument('--manifest', default='fixtures/rust-api/Cargo.toml')
    parser.add_argument('--runs', type=int, default=7)
    parser.add_argument('--output', default='.grain/engine-benchmark.json')
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be positive')
    binary = Path(args.bin).resolve()
    manifest = Path(args.manifest).resolve()
    samples = {'fresh': [], 'warm': []}
    hashes = set()
    with tempfile.TemporaryDirectory(prefix='grain-engine-benchmark-') as work:
        output = Path(work) / 'model.json'
        # Do not clear or otherwise modify the user's existing compiler cache.
        env = {**os.environ, 'CARGO_TARGET_DIR': str(Path(work) / 'target')}
        command = [str(binary), 'extract', '--manifest-path', str(manifest), '--offline']

        def run(fresh=False):
            start = time.perf_counter()
            subprocess.run(command + (['--fresh'] if fresh else []) + ['-o', str(output)],
                           env=env, check=True, capture_output=True)
            elapsed = (time.perf_counter() - start) * 1000
            data = output.read_bytes()
            hashes.add(hashlib.sha256(data).hexdigest())
            if len(hashes) != 1:
                raise RuntimeError('Fresh and reused extraction models differ')
            return elapsed

        initial = run()
        # Warm process/file-system effects separately from compiler cache population.
        run(True)
        run()
        for index in range(args.runs):
            for mode in (('fresh', 'warm') if index % 2 == 0 else ('warm', 'fresh')):
                samples[mode].append(run(mode == 'fresh'))
        model = json.loads(output.read_bytes())
        medians = {mode: statistics.median(values) for mode, values in samples.items()}
        result = {
            'platform': platform.platform(),
            'binary_sha256': hashlib.sha256(binary.read_bytes()).hexdigest(),
            'manifest': str(manifest),
            'scope': 'CLI wall time: resolution, rustdoc, conversion, linking and JSON output; no site',
            'cache_policy': 'Fresh uses a new compiler target per run; warm reuses an isolated target. OS caches retained.',
            'first_population_ms': initial,
            'samples_ms': samples,
            'median_ms': medians,
            'warm_speedup': medians['fresh'] / medians['warm'],
            'model_sha256': next(iter(hashes)),
            'model_bytes': output.stat().st_size,
            'symbols': sum(len(package['symbols']) for package in model['packages']),
        }
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
