#!/usr/bin/env bash
# Build on the Linux host so native executables match the deployed Node functions.
set -euo pipefail
cd "$(dirname "$0")/.."
runtime="$PWD/.grain-runtime"
# A restored build cache can contain a partial native runtime. Stage into
# an empty directory so recursive copies cannot nest under stale packages.
if [[ -e "$runtime" ]]; then
  mv "$runtime" "$(mktemp -d)/previous-runtime"
fi
mkdir -p "$runtime"/{bin,lib,node_modules/@typescript,python/bin,python/lib}
export PATH="$HOME/.cargo/bin:$PATH"
if ! command -v cargo >/dev/null; then
  curl -fsSL --proto '=https' https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path
fi
# Keep the compiler isolated from the package being documented.
ts=$(realpath node_modules/grain-typescript)
platform=typescript-linux-$(node -p 'process.arch')
cp -LR "$ts" "$runtime/typescript"
cp -LR "$(dirname "$ts")/@typescript/$platform" "$runtime/node_modules/@typescript/"
npm_root=$(dirname "$(dirname "$(realpath "$(command -v npm)")")")
if [[ ! -f "$npm_root/bin/npm-cli.js" ]]; then
  npm_root="$(npm root -g)/npm"
fi
test -f "$npm_root/bin/npm-cli.js" || { echo "Unable to locate npm CLI in $npm_root"; exit 1; }
cp -LR "$npm_root" "$runtime/npm"
printf '%s\n' '#!/usr/bin/env node' 'import("../npm/bin/npm-cli.js")' > "$runtime/bin/npm"
chmod 755 "$runtime/bin/npm"

# The functions have a smaller system image than the build container.
install -m 755 "$(command -v curl)" "$runtime/bin/curl"
ldd "$runtime/bin/curl" | awk '/=> \// {print $3}' | while read -r lib; do
  case "$(basename "$lib")" in
    libc.so.*|libm.so.*|libpthread.so.*|libdl.so.*|librt.so.*) continue ;;
  esac
  cp -L "$lib" "$runtime/lib/"
done
if ! command -v uv >/dev/null; then
  python3 -m pip install --target /tmp/grain-build-tools uv
  export PATH="/tmp/grain-build-tools/bin:$PATH"
fi
# Vercel sets a system preference that conflicts with --managed-python.
unset UV_PYTHON_PREFERENCE
uv python install 3.13 --no-bin
py=$(uv python find --managed-python 3.13)
prefix=$("$py" -I -S -c 'import sys; print(sys.base_prefix)')
install -m 755 "$py" "$runtime/python/bin/python3.13"
cp -L "$prefix/lib/libpython3.13.so.1.0" "$runtime/python/lib/"
tar -C "$prefix/lib" --exclude='*/site-packages' --exclude='*/__pycache__' --exclude='*/test' \
  --exclude='*/tests' --exclude='*/idlelib' --exclude='*/tkinter' -cf - python3.13 |
  tar -C "$runtime/python/lib" -xf -
"$runtime/python/bin/python3.13" -I -S -c 'import ast, hashlib, zipfile, resource'
"$runtime/bin/npm" --version
node "$runtime/typescript/bin/tsc" --version
cargo build -p grain-cli -p grain-crawler-node --locked --release
install -m 755 ../../target/release/libgrain_crawler_node.so "$runtime/bin/grain-crawler.node"
strip "$runtime/bin/grain-crawler.node"
install -m 755 ../../target/release/grain "$runtime/bin/grain"
strip "$runtime/bin/grain"

VERCEL=1 node scripts/prebuild-references.mjs
du -sh "$runtime"/*
node_modules/.bin/next build

# Native subprocesses are invisible to automatic JavaScript dependency tracing.
for trace in '.next/server/app/[registry]/[...segments]/page.js.nft.json' .next/server/app/api/preview/route.js.nft.json; do
  for package in next react discord.js date-fns discord-api-types; do
    grep -Fq ".grain-runtime/references/$package@" "$trace" || { echo "Missing $package reference in $trace"; exit 1; }
  done
  grep -Fq '.grain-runtime/bin/grain-crawler.node' "$trace" || { echo "Missing native crawler in $trace"; exit 1; }
  grep -q '.grain-runtime/bin/grain' "$trace" || { echo "Missing Grain runtime in $trace"; exit 1; }
done
