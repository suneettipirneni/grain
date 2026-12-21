"""Compare fresh tsrs and bridge extraction with the same discord.js bundle."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import statistics
import subprocess
import tempfile
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('checkout', type=Path)
    parser.add_argument('--binary', type=Path, default=Path('target/throughput/examples/discord'))
    parser.add_argument('--compiler', type=Path, default=Path('node_modules/grain-typescript'))
    parser.add_argument('--runs', type=int, default=10)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be positive')
    package = args.checkout.resolve() / 'packages/discord.js'
    binary = args.binary.resolve(strict=True)
    compiler = args.compiler.resolve(strict=True)
    env = os.environ.copy()
    env.pop('GRAIN_PROFILE', None)
    samples = {'tsrs': [], 'bridge': []}
    expected = None
    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory) / 'package.json'
        for i in range(args.runs + 1):
            for backend in (samples if i % 2 else reversed(samples)):
                env['GRAIN_TYPESCRIPT_BACKEND'] = 'tsrs' if backend == 'tsrs' else 'bridge'
                command = [binary, output]
                if backend == 'bridge':
                    command.append(compiler)
                output.unlink(missing_ok=True)
                start = time.perf_counter()
                subprocess.run(command, cwd=package, env=env, check=True)
                elapsed = (time.perf_counter() - start) * 1000
                digest = hashlib.sha256(output.read_bytes()).hexdigest()
                if expected is None:
                    expected = digest
                if digest != expected:
                    raise RuntimeError(f'{backend} round {i} produced {digest}, expected {expected}')
                if i:
                    samples[backend].append(round(elapsed, 3))
    medians = {k: statistics.median(v) for k, v in samples.items()}
    print(json.dumps(dict(sha256=expected, samples_ms=samples, median_ms=medians,
                          speedup=medians['bridge'] / medians['tsrs']), indent=2))


if __name__ == '__main__':
    main()
