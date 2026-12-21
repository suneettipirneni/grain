"""Full fresh-process HTTP fragment generation from installed Discord, date-fns and Prisma sources."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    return json.loads(path.read_text())


def entries(directory, manifest):
    for route, export in manifest["exports"].items():
        if not isinstance(export, dict) or "types" not in export:
            continue
        pattern = export["types"].removeprefix("./")
        for file in sorted(directory.glob(pattern)):
            path = route
            if "*" in pattern:
                prefix, suffix = pattern.split("*")
                name = file.relative_to(directory).as_posix()
                path = route.replace("*", name.removeprefix(prefix).removesuffix(suffix))
            yield {"path": path, "conditions": ["types"], "file": str(file)}


def config(directory, dest, native):
    manifest = directory / "package.json"
    package = load(manifest)
    source = {"language": "typescript", "manifest": str(manifest)}
    settings = {"input": source, "messages": {"compiler": {"default": {"severity": "warning"}}}}
    compiler = str(ROOT / "node_modules/grain-typescript")
    if not native:
        source["typescript"] = compiler
    if package["name"] == "discord-api-types":
        source["entry_points"] = sorted(entries(directory, package), key=lambda e: e["path"])
        minimum = "public"
    elif package["name"] == "prisma":
        source["entry_points"] = list(entries(directory, package))
        minimum = "public"
    elif package["name"] == "date-fns":
        # Use the ESM declaration graph and all named import subpaths.
        source["entry"] = str(directory / package["exports"]["."]["import"]["types"])
        source["entry_points"] = [
            {"path": path, "conditions": ["import", "types"], "file": str(directory / export["import"]["types"])}
            for path, export in package["exports"].items()
            if path != "." and isinstance(export, dict) and "types" in export.get("import", {})
        ]
        minimum = "public"
    elif package["name"] == "discord.js":
        source.update(entry=str(directory / "typings/index.d.ts"),
                      tsconfig=str(directory / "tsconfig.docs.json"),
                      bundle=load(directory / "api-extractor.json")["bundledPackages"])
        options = {"package": f"npm:discord.js@{package['version']}", "source": str(directory / "src")}
        if native:
            parser = {"builtin": "jsdoc"}
        else:
            options["typescript"] = compiler
            parser = {"command": "node", "args": [str(ROOT / "examples/extensions/jsdoc/enrich.cjs")]}
        settings["doc_parsers"] = [dict(parser, root=str(ROOT), options=options)]
        minimum = "beta"
    else:
        raise ValueError(f"Unexpected package {package['name']}")
    settings["outputs"] = {"fragments": {"path": str(dest), "minimum": minimum, "include_referenced": True}}
    return settings


def sample(binary, directory, native):
    with tempfile.TemporaryDirectory(dir=ROOT / "target") as temp:
        dest = Path(temp) / "fragments"
        settings = Path(temp) / "grain.json"
        settings.write_text(json.dumps(config(directory, dest, native)))
        command = [str(binary), "run", "--config", str(settings)]
        if sys.platform == "darwin":
            command = ["/usr/bin/time", "-lp", *command]
        env = dict(os.environ, GRAIN_PROFILE="1", GRAIN_TYPESCRIPT_BACKEND="tsrs" if native else "bridge")
        if native:
            env["PATH"] = ""
        start = time.perf_counter()
        result = subprocess.run(command, capture_output=True, text=True, env=env)
        ms = round((time.perf_counter() - start) * 1000, 1)
        if result.returncode:
            raise RuntimeError(result.stderr)
        row = {"ms": ms}
        for line in result.stderr.splitlines():
            if line.startswith("GRAIN_PROFILE "):
                stage = json.loads(line.removeprefix("GRAIN_PROFILE "))
                if "ms" in stage:
                    row[stage["stage"]] = round(stage["ms"], 1)
            elif "maximum resident set size" in line:
                row["rss_mib"] = round(int(line.split()[0]) / 1048576, 1)
        # Hash every published file outside the timer. Report diagnostics separately
        # so variations in compiler diagnostics cannot hide declaration differences.
        manifest = load(dest / "manifest.json")["packages"][0]
        meta = load(dest / manifest["meta"])
        if meta["id"]["name"] == "prisma":
            # A module-only result is not a successful Prisma extraction.
            target = next(e["target"]["target"] for e in meta["exports"]
                          if e["path"] == ["definePrismaConfig"] and e["entry_point"]["path"] == "./config")
            symbol = next(s for s in meta["symbols"] if s["id"] == target)
            chunk = load(dest / meta["chunks"][symbol["chunk"]])
            declaration = next(s for s in chunk if s["id"] == target)
            if "ServiceConfig" not in declaration["signature"]["text"]:
                raise ValueError("Incomplete prisma/config signature")
        diagnostics = meta.pop("diagnostics")
        row["diagnostics"] = len(diagnostics)
        unique = sorted({json.dumps(d, sort_keys=True) for d in diagnostics})
        row["distinct_diagnostics"] = len(unique)
        row["diagnostic_set"] = hashlib.sha256(json.dumps(unique).encode()).hexdigest()
        row["symbols"] = len(meta["symbols"])
        row["exports"] = len(meta["exports"])
        digest = hashlib.sha256(json.dumps(meta, sort_keys=True).encode())
        digest.update(json.dumps(manifest.get("prefetch"), sort_keys=True).encode())
        for file in [*meta["chunks"], *manifest.get("routes", {}).values(), manifest.get("overview")]:
            if file:
                digest.update((dest / file).read_bytes())
        row["content"] = digest.hexdigest()
        digest = hashlib.sha256()
        for file in sorted(dest.rglob("*.json")):
            digest.update(file.relative_to(dest).as_posix().encode())
            digest.update(file.read_bytes())
        row["publication"] = digest.hexdigest()
        return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("types", nargs="?", type=Path, help="installed discord-api-types directory")
    parser.add_argument("checkout", nargs="?", type=Path, help="discord.js monorepo with built dependencies")
    parser.add_argument("--prisma", type=Path, help="installed Prisma 8 CLI package directory")
    parser.add_argument("--date-fns", type=Path, help="installed date-fns directory")
    parser.add_argument("--baseline", type=Path, help="CLI with the Node backend")
    parser.add_argument("--native", type=Path, action="append", required=True)
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    builds = [(p.resolve(), True) for p in args.native]
    if args.baseline:
        builds.insert(0, (args.baseline.resolve(), False))
    results = {}
    if bool(args.types) != bool(args.checkout):
        parser.error("pass both Discord directories or neither")
    directories = []
    if args.types:
        directories.extend([args.types.resolve(), args.checkout.resolve() / "packages/discord.js"])
    if args.date_fns:
        directories.append(args.date_fns.resolve())
    if args.prisma:
        directories.append(args.prisma.resolve())
    if not directories:
        parser.error("supply at least one workload")
    for directory in directories:
        package = load(directory / "package.json")
        name = f"{package['name']}@{package['version']}"
        rows = results[name] = [[] for _ in builds]
        for i in range(args.runs):
            for j in range(len(builds))[::1 if i % 2 == 0 else -1]:
                binary, native = builds[j]
                run = sample(binary, directory, native)
                rows[j].append(run)
                print(name, j, run["ms"], file=sys.stderr, flush=True)
        if len({r["content"] for group in rows for r in group}) != 1:
            raise ValueError(f"Different declaration, metadata or route output for {name}")
        if len({r["publication"] for group in rows for r in group}) != 1:
            print(name, "complete publication hashes differ", file=sys.stderr)
        if len({r["diagnostic_set"] for group in rows for r in group}) != 1:
            print(name, "distinct diagnostic sets differ", file=sys.stderr)
        print(name, "median ms", [statistics.median(r["ms"] for r in group) for group in rows], file=sys.stderr)
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
