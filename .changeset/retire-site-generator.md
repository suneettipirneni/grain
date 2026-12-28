---
"grain-cli": major
---

Retire the experimental site generator and its `build`, `dev` and `check` commands. Remove `site` from project and base configs. Export a saved model with `graindoc markdown api.json -o reference`, or add `"markdown": { "path": "reference" }` under `outputs` and run `graindoc`. Move guides and inline links to your docs framework and use its HTML build, preview and link checker.

The workspace also retires `grain-site`, `grain-build` and `grain-content`. Rust hosts that use these libraries can pin their current versions while migrating to the Markdown export or a custom renderer.

Parser configurations are validated before extraction, including during `--list` and `--show-config`. Choose one module, command or built-in parser per entry. Use `documentation_only: true` only with a command.
