#!/usr/bin/env python3
"""Session API timings and exact unlinked-package parity; no renderer/linker.
Run memory diagnostics separately: --memory includes process-tree RSS snapshots.
"""
import argparse
import hashlib
import json
import pathlib
import statistics
import subprocess
import tempfile


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Session:
    def __init__(self, binary, options, directory):
        self.directory = directory
        self.options = directory / 'options.json'
        self.options.write_text(json.dumps(options))
        self.output = directory / 'package.json'
        self.error = (directory / 'stderr.log').open('w')
        self.process = subprocess.Popen([str(binary), str(self.options)], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=self.error, text=True)

    def request(self, **kwargs):
        self.process.stdin.write(json.dumps({'output': str(self.output), **kwargs}) + '\n')
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError(f'Session exited {self.process.poll()}; see {self.directory}/stderr.log')
        result = json.loads(line)
        if 'error' in result:
            raise RuntimeError(result['error'])
        result['sha256'] = sha(self.output)
        return result

    def close(self):
        self.process.stdin.close()
        self.process.wait(timeout=20)
        self.error.close()
        if self.process.returncode:
            raise RuntimeError(f'Session exited {self.process.returncode}')


def rss_tree(pid):
    rows = subprocess.check_output(['ps', '-axo', 'pid=,ppid=,rss=,comm='], text=True).splitlines()
    processes = [line.split(None, 3) for line in rows if len(line.split(None, 3)) == 4]
    selected = {pid}
    while True:
        new = {int(p) for p, parent, _, _ in processes if int(parent) in selected} | selected
        if new == selected:
            break
        selected = new
    return [{'pid': int(p), 'rss_bytes': int(rss)*1024, 'command': command}
            for p, _, rss, command in processes if int(p) in selected]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=pathlib.Path, default=pathlib.Path('target/release/examples/session'))
    parser.add_argument('--workloads', type=pathlib.Path, required=True)
    parser.add_argument('--directory', type=pathlib.Path, required=True)
    parser.add_argument('--output', type=pathlib.Path, required=True)
    parser.add_argument('--runs', type=int, default=5)
    parser.add_argument('--memory', action='store_true')
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    report = {'binary_sha256': sha(args.binary), 'runs': args.runs,
              'method': 'Extraction API duration excludes output writing, linking and rendering; OS caches uncontrolled/warm. Cold means a new compiler worker, not cold filesystem caches.',
              'memory_note': 'Separate diagnostic request-boundary RSS; not peak RSS. No forced GC. Memory requests are not timing evidence.',
              'workloads': []}
    for workload in json.loads(args.workloads.read_text()):
        directory = args.directory / workload['name']
        directory.mkdir(exist_ok=True)
        samples = []
        reference = None
        for index in range(args.runs):
            session = Session(args.binary.resolve(), workload, directory)
            try:
                fresh = session.request(isolated=True)
                if reference is None:
                    reference = fresh['sha256']
                cold = session.request()
                unchanged = session.request()
                refresh = session.request(fresh=True)
                assert not cold['compiler_reused'] and not cold['reused']
                assert unchanged['compiler_reused'] and unchanged['reused']
                assert refresh['compiler_reused'] and not refresh['reused']
                row = {'fresh': fresh, 'session_cold': cold, 'unchanged': unchanged, 'session_refresh': refresh}
                assert all(value['sha256'] == reference for value in row.values()), workload['name']
                samples.append(row)
            finally:
                session.close()
        result = {'name': workload['name'], 'samples': samples, 'sha256': reference,
                  'median_ms': {key: statistics.median(row[key]['ms'] for row in samples) for key in samples[0]}}
        if args.memory:
            # Keep original inputs read-only; repeated real edits use an isolated
            # synthetic declaration fixture below, with parity at every iteration.
            session = Session(args.binary.resolve(), workload, directory)
            try:
                memory = []
                for index in range(66):
                    response = session.request(fresh=True)
                    assert response['sha256'] == reference
                    processes = rss_tree(session.process.pid)
                    memory.append({'iteration': index, 'compiler_reused': response['compiler_reused'], 'processes': processes,
                                   'tree_rss_bytes': sum(p['rss_bytes'] for p in processes)})
                result['memory'] = memory
            finally:
                session.close()
        report['workloads'].append(result)
        print(json.dumps({'name': workload['name'], 'median_ms': result['median_ms']}), flush=True)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
