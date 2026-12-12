#!/usr/bin/env python3
"""Separate Node/Go RSS, live heap, and allocation samples; diagnostic timings are not benchmarks."""
import argparse
import gzip
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import time


def varint(data, offset):
    value = 0
    for shift in range(0, 70, 7):
        byte = data[offset]
        offset += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, offset
    raise ValueError('Invalid protobuf varint')


def fields(data):
    offset = 0
    while offset < len(data):
        tag, offset = varint(data, offset)
        wire = tag & 7
        if wire == 0:
            value, offset = varint(data, offset)
        elif wire == 2:
            length, offset = varint(data, offset)
            value = data[offset:offset + length]
            offset += length
        elif wire in (1, 5):
            length = 8 if wire == 1 else 4
            value = data[offset:offset + length]
            offset += length
        else:
            raise ValueError(f'Unsupported protobuf wire type {wire}')
        if offset > len(data):
            raise ValueError('Truncated protobuf')
        yield tag >> 3, value


def integers(values):
    result = []
    for value in values:
        if isinstance(value, int):
            result.append(value)
        else:
            offset = 0
            while offset < len(value):
                item, offset = varint(value, offset)
                result.append(item)
    return result


def go_heap(filename):
    # Standard pprof profile.proto: decode only sample types, values and names.
    data = list(fields(gzip.decompress(Path(filename).read_bytes())))
    strings = [value.decode() for field, value in data if field == 6]
    types = [dict(fields(value)) for field, value in data if field == 1]
    names = [strings[value[1]] for value in types]
    totals = dict.fromkeys(names, 0)
    functions = {value[1]: strings[value[2]] for value in
                 (dict(fields(raw)) for field, raw in data if field == 5)}
    locations = {}
    for field, raw in data:
        if field == 4:
            location = list(fields(raw))
            identity = next(value for key, value in location if key == 1)
            lines = [dict(fields(value)) for key, value in location if key == 4]
            locations[identity] = functions.get(lines[0].get(1), '') if lines else ''
    by_function = {}
    for field, raw in data:
        if field != 2:
            continue
        sample = list(fields(raw))
        values = integers(value for key, value in sample if key == 2)
        stack = integers(value for key, value in sample if key == 1)
        function = locations.get(stack[0], '') if stack else ''
        row = by_function.setdefault(function, dict.fromkeys(names, 0))
        for name, value in zip(names, values):
            totals[name] += value
            row[name] += value
    return {'totals': totals, 'top_live': sorted(
        [{'function': key, **value} for key, value in by_function.items()],
        key=lambda row: -row.get('inuse_space', 0))[:20]}


def node_allocations(filename):
    profile = json.loads(Path(filename).read_text())
    totals = {}

    def walk(node):
        frame = node['callFrame']
        key = (frame['functionName'], frame['url'], frame['lineNumber'] + 1)
        totals[key] = totals.get(key, 0) + node.get('selfSize', 0)
        for child in node.get('children', []):
            walk(child)
    walk(profile['head'])
    return {'estimated_bytes': sum(totals.values()), 'top_allocations': [
        {'function': key[0], 'file': key[1], 'line': key[2], 'bytes': size}
        for key, size in sorted(totals.items(), key=lambda item: -item[1])[:30]]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--variant', action='append', required=True, help='label=/path/to/compiler/bridge.cjs')
    parser.add_argument('--workloads', required=True)
    parser.add_argument('--workload', default='typescript')
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--directory', default='.grain/typescript-memory')
    parser.add_argument('--output', default='benchmarks/results/typescript-memory.json')
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be positive')
    variants = {}
    for value in args.variant:
        label, separator, bridge = value.partition('=')
        if not separator or not re.fullmatch(r'[a-zA-Z0-9_-]+', label) or label in variants:
            parser.error('--variant requires a unique label=/path/to/bridge.cjs')
        variants[label] = bridge
    workload = next((w for w in json.loads(Path(args.workloads).read_text()) if w['name'] == args.workload), None)
    if workload is None:
        parser.error('Requested workload is absent from the workload manifest')
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    preload = str(Path(__file__).with_suffix('.cjs').resolve())
    result = {
        'method': 'Separate diagnostic runs: natural GC, forced Node GC plus Go heap profiles, and sampled Node allocations including collected objects. Do not use these timings as performance results.',
        'rss': 'ps RSS sampled for this Node process and its Go descendants; sampled peaks can miss short bursts. Tree peak is a simultaneous sample, not the sum of independent peaks.',
        'workload': workload, 'runs': args.runs, 'variants': {},
    }
    for label, bridge in variants.items():
        bridge = Path(bridge).resolve()
        result['variants'][label] = {'source_sha256': {
            file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in sorted(bridge.parent.glob('*.cjs'))
        }, 'modes': {}}
    for mode in ('natural', 'gc', 'allocations'):
        for index in range(args.runs):
            order = list(variants.items())
            if index % 2:
                order.reverse()
            for label, bridge in order:
                work = directory / f'{label}-{mode}-{index}'
                work.mkdir(parents=True, exist_ok=True)
                env = {**os.environ, 'GRAIN_PROFILE': '1', 'GRAIN_MEMORY_DIR': str(work),
                       'GRAIN_MEMORY_GC': '1' if mode == 'gc' else '0',
                       'GRAIN_MEMORY_GO_HEAP': '1' if mode == 'gc' else '0',
                       'GRAIN_MEMORY_ALLOCATIONS': '1' if mode == 'allocations' else '0'}
                request = [workload['entry'], workload['manifest'], workload.get('tsconfig', ''),
                           workload['typescript'], '[]', 'null', '[]', 'null', 'false']
                # Current bridges read stdin. Keep argv for historical baseline variants.
                command = ['node', '--expose-gc', '--require', preload, str(Path(bridge).resolve()), *request]
                request_file = work / 'request.json'
                request_file.write_text(json.dumps(request))
                peaks = {'node_bytes': 0, 'go_bytes': 0, 'tree_bytes': 0, 'samples': 0}
                with (directory / 'bridge-output.json').open('w') as output, (work / 'stderr').open('w') as stderr:
                    with request_file.open() as source:
                        process = subprocess.Popen(command, stdin=source, stdout=output, stderr=stderr, env=env)
                    while process.poll() is None:
                        listing = subprocess.run(['ps', '-axo', 'pid=,ppid=,rss='], capture_output=True, text=True, check=True)
                        rows = [tuple(map(int, line.split())) for line in listing.stdout.splitlines() if line.strip()]
                        children = {process.pid}
                        while True:
                            found = {pid for pid, parent, _ in rows if parent in children}
                            if found <= children:
                                break
                            children |= found
                        node = sum(rss * 1024 for pid, _, rss in rows if pid == process.pid)
                        go = sum(rss * 1024 for pid, _, rss in rows if pid in children and pid != process.pid)
                        peaks['node_bytes'] = max(peaks['node_bytes'], node)
                        peaks['go_bytes'] = max(peaks['go_bytes'], go)
                        peaks['tree_bytes'] = max(peaks['tree_bytes'], node + go)
                        peaks['samples'] += 1
                        time.sleep(0.02)
                if process.returncode:
                    raise RuntimeError((work / 'stderr').read_text())
                records = [json.loads(line.removeprefix('GRAIN_PROFILE ')) for line in (work / 'stderr').read_text().splitlines() if line.startswith('GRAIN_PROFILE ')]
                row = {'sampled_rss': peaks, 'output_bytes': (directory / 'bridge-output.json').stat().st_size,
                       'memory': [record for record in records if record['stage'].startswith('memory.') or record['stage'] == 'ts.node_memory']}
                if mode == 'gc':
                    row['go_heap'] = {record['stage']: go_heap(record['file']) for record in records if record['stage'].startswith('memory.go.')}
                if mode == 'allocations':
                    row['node_allocations'] = node_allocations(work / 'node.heapprofile')
                result['variants'][label]['modes'].setdefault(mode, []).append(row)
                print(label, mode, index, json.dumps(peaks), flush=True)
    destination = Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2) + '\n')


if __name__ == '__main__':
    main()
