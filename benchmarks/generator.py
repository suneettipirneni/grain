#!/usr/bin/env python3
"""Reproducible standalone publishing benchmark; no Python dependencies."""
import argparse
import hashlib
import json
import pathlib
import platform
import re
import statistics
import subprocess
import tempfile
import time


def output_hash(root):
    hashes = {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(root.rglob('*')) if p.is_file()}
    return hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(), len(hashes)


def corpus(root, count):
    root.mkdir()
    paragraph = ('Documentation should explain the workflow, give a concrete example, and help the reader '
                 'understand the next step. This corpus exercises Markdown parsing, navigation, highlighting, '
                 'local links, source includes, search data, and static publication.\n\n')
    (root / '_includes').mkdir()
    (root / '_includes' / 'note.md').write_text('> [!NOTE]\n> A shared publishing note.\n')
    for n in range(count):
        folder = root / f'section-{n // 25:04d}'
        folder.mkdir(exist_ok=True)
        text = f'---\ntitle: Page {n}\n---\n# Page {n}\n\n## Overview\n\n' + paragraph * 4
        text += '<!-- grain:include ../_includes/note.md -->\n\n'
        text += '| Input | Output |\n| --- | --- |\n| Markdown | HTML |\n\n'
        text += f'[Next page](../section-{((n+1)%count)//25:04d}/page-{(n+1)%count:05d}.md)\n'
        if n % 5 == 0:
            text += f'\n```rust\nfn example_{n}() {{\n    println!("Page {n}");\n}}\n```\n'
        (folder / f'page-{n:05d}.md').write_text(text)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--binary', default='target/release/grain')
    parser.add_argument('--pages', type=int, nargs='+', default=[1000, 10000])
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--output', default='.grain/generator-benchmark.json')
    args = parser.parse_args()
    if args.runs < 1 or any(p < 1 for p in args.pages):
        parser.error('pages and runs must be positive')
    binary = pathlib.Path(args.binary).resolve()
    result = {'platform': platform.platform(), 'machine': platform.machine(),
              'binary_sha256': hashlib.sha256(binary.read_bytes()).hexdigest(),
              'version': subprocess.check_output([str(binary), '--version'], text=True).strip(),
              'method': 'Fresh output directory per cold run; OS filesystem caches are not flushed. '
                        '20% unique Rust code blocks; shared includes, tables, linked pages; no extraction or network.',
              'corpora': []}
    for count in args.pages:
        with tempfile.TemporaryDirectory(prefix='grain-benchmark-') as work:
            work = pathlib.Path(work)
            source = work / 'docs'
            corpus(source, count)
            rows = []
            for run in range(args.runs):
                output = work / f'out-{run}'
                command = [str(binary), 'build', str(source), '-o', str(output), '--json', '--no-cache']
                darwin = platform.system() == 'Darwin'
                command = ['/usr/bin/time', '-l' if darwin else '-v'] + command
                start = time.perf_counter()
                process = subprocess.run(command, capture_output=True, text=True)
                elapsed = time.perf_counter() - start
                if process.returncode:
                    raise RuntimeError(process.stderr)
                report = json.loads(process.stdout)
                match = re.search(r'(\d+)\s+maximum resident set size', process.stderr) if darwin else re.search(r'Maximum resident set size \(kbytes\):\s*(\d+)', process.stderr)
                peak = int(match[1]) * (1 if darwin else 1024) if match else None
                digest, files = output_hash(output)
                rows.append({'wall_seconds': elapsed, 'peak_rss_bytes': peak, 'stages_ms': report['stages_ms'],
                             'output_bytes': report['bytes'], 'output_files': files, 'output_sha256': digest,
                             'page_tasks': len(report['tasks']), 'timing_stderr': process.stderr})
                print(f'{count} pages, run {run+1}: {elapsed:.3f}s, RSS {peak}', flush=True)
            # An edit/no-change rebuild still executes the complete M1 pipeline; measure honestly.
            output = work / 'out-0'
            repeated = subprocess.run([str(binary), 'build', str(source), '-o', str(output), '--json', '--no-cache'], capture_output=True, text=True, check=True)
            no_change = json.loads(repeated.stdout)
            repeated_hash, _ = output_hash(output)
            assert repeated_hash == rows[0]['output_sha256'], 'No-change output was not deterministic'
            edit = source / 'section-0000/page-00000.md'
            edit.write_text(edit.read_text() + '\nAn isolated prose edit.\n')
            started = time.perf_counter()
            changed = subprocess.run([str(binary), 'build', str(source), '-o', str(output), '--json', '--no-cache'], capture_output=True, text=True, check=True)
            edit_seconds = time.perf_counter()-started
            entry = {'pages': count, 'source_bytes': sum(p.stat().st_size for p in source.rglob('*') if p.is_file()),
                     'runs': rows, 'median_seconds': statistics.median(r['wall_seconds'] for r in rows),
                     'no_change_stages_ms': no_change['stages_ms'], 'no_change_identical': True,
                     'single_edit_seconds': edit_seconds, 'single_edit_stages_ms': json.loads(changed.stdout)['stages_ms']}
            result['corpora'].append(entry)
    destination = pathlib.Path(args.output)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, indent=2)+'\n')


if __name__ == '__main__':
    main()
