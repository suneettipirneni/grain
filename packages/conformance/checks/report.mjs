import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { openSync, closeSync } from "node:fs";
import { target } from "./environment.mjs";

export const checks = {
  "report-output": env => {
    env.rust();
    const { stdout } = env.run(["report", env.path("rust.json")]);
    assert.match(stdout, /## cargo:grain-fixture@1\.2\.3/);
    assert.match(stdout, /\/\/ Public::into_inner \[Public\]/);
    assert.match(stdout, /fn make<T>\(value: T\) -> Public<T>/);
    assert.doesNotMatch(stdout, /fn concealed\(/);
  },
  "report-baseline": env => {
    env.rust();
    const model = env.path("rust.json");
    const baseline = env.path("baseline.md");
    env.run(["report", model, "--baseline", baseline], 1);
    env.run(["report", model, "--baseline", baseline, "--update"]);
    env.run(["report", model, "--baseline", baseline]);
    const current = env.path("candidate.md");
    const result = env.run(["report", model, "--baseline", baseline, "-o", current, "--minimum", "public"], 1);
    assert.match(result.stderr, /report changed/);
    assert.match(env.read("baseline.md"), /fn preview\(/);
    assert.doesNotMatch(env.read("candidate.md"), /fn preview\(/);
  },
  "report-preapproval": env => {
    env.run(["extract-typescript", "--manifest", "fixtures/typescript-docs/package.json", "--typescript", env.compiler(), "-o", env.path("review-docs.json")]);
    const pkg = env.json("review-docs.json").packages[0];
    assert.ok(target(pkg, "_Approved.Example"));
    assert.ok(pkg.diagnostics.some(item => item.code === "grain-ts-invalid-preapproved"));
    const { stdout } = env.run(["report", env.path("review-docs.json")]);
    assert.doesNotMatch(stdout, /_Approved/);
    assert.match(stdout, /InvalidApproval/);
  },
  "review-documentation-presence": env => {
    const pkg = env.rust();
    const baseline = env.run(["report", env.path("rust.json")]).stdout;
    const model = env.json("rust.json");
    const make = model.packages[0].symbols.find(symbol => symbol.name === "make");
    make.documentation.markdown = "Reworded summary.";
    env.write("review-editorial.json", model);
    assert.equal(env.run(["report", env.path("review-editorial.json")]).stdout, baseline);
    make.documentation.markdown = "";
    env.write("review-undocumented.json", model);
    const report = env.run(["report", env.path("review-undocumented.json")]).stdout;
    assert.match(report, /\/\/ make \[Public\]\n\/\/ \(undocumented\)/);
    assert.notEqual(report, baseline);
    assert.ok(target(pkg, "make"));
  },
  "report-variants": env => {
    env.rust();
    const variants = ["internal", "alpha", "beta", "public"];
    const expected = [
      [true, true, true],
      [false, true, true],
      [false, false, true],
      [false, false, false],
    ];
    for (const [index, tier] of variants.entries()) {
      const { stdout } = env.run(["report", env.path("rust.json"), "--minimum", tier]);
      assert.match(stdout, /fn make</);
      assert.deepEqual(["internal", "experimental", "preview"].map(name => stdout.includes(`fn ${name}(`)), expected[index]);
    }
  },
  "forgotten-exports": env => {
    for (const [pkg, filename, declaration] of [
      [env.rust(), "rust.json", "struct Forgotten"],
      [env.typescript(), "typescript.json", "interface Hidden"],
    ]) {
      assert.ok(pkg.diagnostics.some(diagnostic => diagnostic.code === "grain-link-forgotten-export"));
      const plain = env.run(["report", env.path(filename)]).stdout;
      const detailed = env.run(["report", env.path(filename), "--include-forgotten"]).stdout;
      assert.equal(plain.includes(declaration), false);
      assert.equal(detailed.includes(declaration), true);
    }
  },
  "report-message-routing": env => {
    env.run(["extract-typescript", "--manifest", "fixtures/typescript-source-map/package.json", "--typescript", env.compiler(), "-o", env.path("diagnostic-model.json")]);
    env.rust();
    env.write("routing.json", {
      compiler: { default: { severity: "info", report: false } },
      extractor: { default: { report: true } },
      documentation: { default: { report: false } },
    });
    env.run(["link", env.path("diagnostic-model.json"), env.path("rust.json"), "--messages", env.path("routing.json"), "-o", env.path("routed.json")]);
    const model = env.json("routed.json");
    assert.equal(model.packages.find(pkg => pkg.language === "typescript").diagnostics.find(item => item.code === "ts2304").severity, "info");
    const report = env.run(["report", env.path("routed.json"), "--messages", env.path("routing.json")]).stdout;
    assert.match(report, /grain-link-forgotten-export/);
    assert.doesNotMatch(report, /ts2304|grain-link-unresolved-link/);
  },
  "deterministic-output": env => {
    env.combined();
    env.run(["extract", "--manifest-path", "fixtures/rust-api/Cargo.toml", "--offline", "-o", env.path("rust-again.json")]);
    assert.equal(env.read("rust-again.json"), env.read("rust.json"));
    env.run(["link", env.path("typescript.json"), env.path("rust.json"), "--graph", env.path("npm-resolved.json"), "--scope", env.scope, "-o", env.path("combined-again.json")]);
    assert.equal(env.read("combined-again.json"), env.read("combined.json"));
    const output = openSync(env.path("combined-stdout.json"), "w");
    try {
      const result = spawnSync(env.bin, ["link", env.path("typescript.json"), env.path("rust.json"), "--graph", env.path("npm-resolved.json"), "--scope", env.scope],
        { cwd: env.root, encoding: "utf8", stdio: ["ignore", output, "pipe"] });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
    } finally { closeSync(output); }
    assert.equal(env.read("combined-stdout.json"), env.read("combined.json"));
  },
};
