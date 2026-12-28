const { inputs } = require('./inputs.cjs');
const tracker = inputs();
tracker.begin();
const { extract, openCompiler } = require('./bridge.cjs');
const { writeOutput } = require('./output.cjs');
const profile = require('./profile.cjs');
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const spawn = childProcess.spawn;
// Include the native executable, which lives outside the compiler JS package.
childProcess.spawn = function(command, ...args) { tracker.record('content', command); return spawn.call(this, command, ...args); };
tracker.end();
let session;

function trackResolution(filename, specifier) {
  // Node does not expose cache invalidation for require.resolve. Guard its
  // candidate package trees; restart when one changes, including symlinks
  // or a newly installed package higher in the lookup chain.
  if (specifier.startsWith('#')) { tracker.invalidate(); return; }
  tracker.protect(() => {
    if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
      const candidate = path.resolve(path.dirname(filename), specifier);
      for (const suffix of ['', '.json', '.js']) tracker.tree(candidate + suffix);
    } else {
      const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
      const from = require('node:module').createRequire(filename);
      for (const directory of from.resolve.paths(name) ?? []) {
        const candidate = path.join(directory, name);
        tracker.tree(candidate, new Set(), true);
        // Package exports cannot target node_modules. Legacy main and
        // direct subpath resolution can, so cover those explicitly.
        const subpath = specifier.slice(name.length + 1);
        if (subpath.split('/').includes('node_modules')) tracker.tree(path.join(candidate, subpath));
        try {
          const main = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8')).main;
          if (typeof main === 'string') {
            for (const suffix of ['', '.json', '.js', '.node']) {
              tracker.tree(path.resolve(candidate, main) + suffix, new Set(), !main.split('/').includes('node_modules'));
            }
          }
        } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
      }
    }
  });
}

function start(args, key) {
  tracker.begin();
  const startup = profile.phase('ts.compiler_startup');
  const compiler = openCompiler(args[1], args[3] || undefined, tracker);
  // A startup failure can occur before there is a reusable session.
  readline.once('close', () => compiler.native?.close());
  compiler.grainInputs = { trackResolution };
  tracker.tree(compiler.grainCompilerRoot);
  // Node's package resolver caches lookups internally. Track the platform
  // package candidates as well as the executable that spawn actually uses.
  let compilerManifest = {};
  try { compilerManifest = JSON.parse(fs.readFileSync(path.join(compiler.grainCompilerRoot, 'package.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (let dir = compiler.grainCompilerRoot;; dir = path.dirname(dir)) {
    for (const name of Object.keys(compilerManifest.optionalDependencies ?? {})) {
      if (!name.endsWith(`-${process.platform}-${process.arch}`)) continue;
      const candidate = path.join(dir, 'node_modules', name);
      tracker.record('realpath', candidate);
      tracker.record('content', path.join(candidate, 'package.json'));
    }
    if (path.dirname(dir) === dir) break;
  }
  // Native initialization is lazy. Force it into the startup observations.
  compiler.native?.api.createSnapshot().dispose();
  startup();
  return { compiler, key, boot: tracker.end(), executions: 0 };
}

function run(args, { compiler, boot }) {
  tracker.begin();
  // Manifests and lockfiles are inputs even when resolution is unchanged.
  for (let dir = path.dirname(args[1]);; dir = path.dirname(dir)) {
    for (const name of ['package.json', 'tsconfig.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb']) tracker.record('content', path.join(dir, name));
    if (path.dirname(dir) === dir) break;
  }
  const output = extract(args, compiler);
  if (!output) throw new Error('No declaration entry found');
  const capture = tracker.end();
  if (!boot.stable || !capture.stable || !tracker.matches(capture.observations) || !tracker.matches(boot.observations)) {
    output.input_discovery_error ??= 'Session input verification incomplete or inputs changed during extraction';
  }
  return { output, capture };
}

function close() { readline.close(); process.stdin.destroy(); }
function line(value) { writeOutput(value, undefined, '\n'); }
const readline = require('node:readline').createInterface({ input: process.stdin, crlfDelay: Infinity });
readline.on('line', message => {
  try {
    const request = JSON.parse(message);
    if (request.close) return close();
    const args = request.arguments;
    if (!Array.isArray(args) || args.length !== 9 || !args.every(value => typeof value === 'string')) throw new Error('Invalid compiler session request');
    const key = JSON.stringify([args, request.identity]);
    profile.reset();
    const validation = profile.phase('ts.session_validate');
    if (session) {
      const { boot, previous, executions } = session;
      if (key !== session.key || !tracker.matches(boot.observations) || !tracker.matches(previous.guards)) {
        validation();
        return line({ status: 'restart' });
      }
      if (!request.fresh && tracker.matches(previous.observations)) {
        validation();
        line({ status: 'reused' });
        return profile.finish();
      }
      // Recycle after 32 executions. Unchanged-result hits cost no execution.
      if (executions >= 32) {
        validation();
        return line({ status: 'restart' });
      }
    }
    validation();
    const current = session ?? start(args, key);
    const { output, capture } = run(args, current);
    session = { ...current, executions: current.executions + 1, previous: capture };
    line({ status: 'extracted' });
    const serialize = profile.phase('ts.serialize');
    line(output);
    serialize();
    profile.finish();
    // Rust drops this worker as well. Never accept another request if the
    // resolver's inputs could not be verified.
    if (output.input_discovery_error != null) close();
  } catch (error) {
    line({ status: 'error', error: error.stack ?? String(error) });
    close();
  }
});
process.on('SIGTERM', () => { close(); process.exit(0); });
