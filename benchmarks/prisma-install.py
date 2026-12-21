"""Compare isolated cold and warm installs of the Prisma CLI on macOS/Linux."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

VERSION = "8.0.0-rc.45"


def trial(manager, extra):
    with tempfile.TemporaryDirectory(prefix="grain-prisma-") as temp:
        root = Path(temp)
        env = dict(os.environ, HOME=temp, XDG_CACHE_HOME=str(root / "cache"),
                   XDG_DATA_HOME=str(root / "data"), XDG_STATE_HOME=str(root / "state"),
                   npm_config_cache=str(root / "npm-cache"), npm_config_update_notifier="false")
        for key in ("NODE_AUTH_TOKEN", "NPM_TOKEN"):
            env.pop(key, None)
        version = subprocess.check_output([manager, "--version"], cwd=root, env=env, text=True)
        result = {"manager": manager, "version": version.strip(), "options": extra}
        for mode in ("cold", "warm"):
            # A different project has no lockfile or installed packages to reuse.
            project = root / mode
            project.mkdir()
            (project / "package.json").write_text(json.dumps({
                "private": True, "dependencies": {"prisma": VERSION},
            }))
            command = [manager, "install", "--ignore-scripts", *extra]
            if manager == "pnpm":
                command.extend(["--store-dir", str(root / "store"), "--reporter=append-only"])
            start = time.perf_counter()
            subprocess.run(command, cwd=project, env=env, stdout=subprocess.DEVNULL, check=True)
            elapsed = time.perf_counter() - start
            package = project / "node_modules/prisma"
            manifest = json.loads((package / "package.json").read_text())
            declaration = package / manifest["exports"]["./config"]["types"]
            if manifest["version"] != VERSION or "definePrismaConfig" not in declaration.read_text():
                raise ValueError("Prisma config declaration missing")
            usage = int(subprocess.check_output(["du", "-sk", temp]).split()[0])
            result[mode] = {"seconds": round(elapsed, 3), "total_mib": round(usage / 1024, 1)}
        return result


if __name__ == "__main__":
    print(json.dumps([
        trial("pnpm", ["--no-optional"]),
        trial("npm", ["--omit=optional", "--no-audit", "--no-fund"]),
        trial("pnpm", ["--no-optional", "--package-import-method=hardlink"]),
    ], indent=2))
