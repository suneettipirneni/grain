"""Compare exported paths across formats. Overloads share a path."""
from collections import defaultdict
import json
from pathlib import Path
import re


def upstream_rows(rows, parent=()):
    for item in rows:
        name = item.get('n') or item['k'].lower()
        path = (*parent, name)
        yield path, item
        yield from upstream_rows(item.get('ms', []), path)


def compare(expected, observed):
    return dict(upstream=len(expected), grain=len(observed), matched=len(expected & observed),
                missing=sorted(expected - observed), extra=sorted(observed - expected))


def coverage(folder: Path, model: Path):
    upstream = json.loads((folder / 'docs/docs.api.json').read_bytes())
    grain, = json.loads(model.read_bytes())['packages']
    if upstream['n'] != grain['id']['name']:
        raise ValueError(f'Package mismatch in {folder}')
    rows = list(upstream_rows(upstream['ms'][0]['ms']))
    api = {p for p, item in rows if item['k'] != 'Event'}
    events = {p for p, item in rows if item['k'] == 'Event'}
    exports = {tuple(row['path']) for row in grain['exports'] if row['path']}
    native_events = {(*s['path'], e['name']) for s in grain['symbols'] for e in s.get('events', [])}
    top = {p for p in api if len(p) == 1}
    declared = {p for p in exports if len(p) == 1}
    sources = defaultdict(set)
    inherited = set()
    for symbol in grain['symbols']:
        path = tuple(symbol['path'])
        for member in symbol.get('inherited_members', []):
            target = member['target'].get('path')
            if target:
                inherited.add((*path, target[-1]))
        source = symbol.get('source', {}).get('file')
        if source:
            if source.startswith('dependencies/'):
                source = 'node_modules/' + source.removeprefix('dependencies/')
            sources[path].add((folder / source).resolve())
        js = symbol.get('extensions', {}).get('jsdoc', {}).get('source')
        if js:
            sources[path].add((folder / 'src' / js['file']).resolve())

    # The upstream API exposes evaluated names for computed keys. Match
    # their exact source expression under the same parent separately.
    missing = api - exports
    indirect = set()
    for path, item in rows:
        if path not in missing:
            continue
        text = ''.join(token['t'] for token in item.get('ex', []))
        match = re.match(r'\s*(?:(?:public|readonly|static)\s+)*(\[[^\]]+\])\??\s*:', text)
        if match and (*path[:-1], match[1]) in exports:
            indirect.add(path)
        elif path[-1].startswith('"') and (*path[:-1], path[-1].strip('"')) in exports:
            indirect.add(path)

    locations = {(p, item['pat']) for p, item in rows if len(p) == 1 and item.get('pat')}
    # Docgen may report repository-relative JS files alongside package-relative declarations.
    def resolve_location(file):
        base = folder.parents[1] if file.startswith(f'packages/{folder.name}/') else folder
        return (base / file).resolve()

    unmatched = sorted((p, f) for p, f in locations if resolve_location(f) not in sources[p])
    remaining = api - exports - indirect
    return dict(top=compare(top, declared), paths=compare(api, exports),
                events=compare(events, native_events), upstream_rows=len(rows),
                grain_symbols=len(grain['symbols']), grain_exports=len(grain['exports']),
                computed_or_quoted=sorted(indirect), inherited=sorted(remaining & inherited),
                unresolved=sorted(remaining - inherited), source_locations=len(locations),
                unmatched_sources=unmatched)
