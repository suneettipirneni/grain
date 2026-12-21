const { version } = require("../package.json");

const name = `@graindoc/cli-${process.platform}-${process.arch}`;
const executable = process.platform === "win32" ? "grain.exe" : "grain";
module.exports = function resolveBinary() {
  try {
    const binary = require.resolve(`${name}/bin/${executable}`);
    if (require(`${name}/package.json`).version === version) return binary;
  } catch {
    // Missing or inaccessible optional dependency.
  }
  throw new Error(`Graindoc needs ${name}@${version}. Reinstall @graindoc/cli with optional dependencies enabled on a supported platform.`);
};
