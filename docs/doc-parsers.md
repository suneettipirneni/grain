# Custom documentation parsers

A parser can interpret project-specific comments, add structured event payloads, or replace parts of the document tree. Graindoc runs the parsers in configuration order after extraction and model loading. It then resolves any new references and writes the usual JSON and rendered outputs.

```json
{
  "input": { "language": "typescript", "manifest": "./package.json" },
  "doc_parsers": [
    { "module": "./parsers/events.mjs", "options": { "tag": "listener" } },
    { "command": "./target/release/notice-parser", "options": { "tag": "notice" } }
  ],
  "outputs": { "model": { "path": "./dist/api/model.json" } }
}
```

The same configuration works with any Graindoc input, including Rust and workspaces. To process existing Graindoc models, omit `input` and set `"models": ["./package.api.json"]`. Supply the original dependency graph through `graphs` if the parser needs Graindoc to resolve new dependency references.

## JavaScript

Set `module` to a relative file path, an absolute file path, or an installed package specifier. A module exports a default function that returns the updated model. The function may be asynchronous. CommonJS can assign the function to `module.exports`.

```js
export default function parse({ model, root, options }) {
  for (const pkg of model.packages) {
    for (const symbol of pkg.symbols) {
      // Inspect symbol.documentation.markdown or its parsed sections.
    }
  }
  return model;
}
```

The [JavaScript event parser](../examples/extensions/doc-parser/events.mjs) converts `@listener changed payload Payload` into a named event with a linked `Payload` argument. The tag name is configurable. It uses byte offsets for type links, including when a type contains non-ASCII characters.

## Rust

Build a binary that depends on `grain-extension` and pass your parser to `serve_doc_parser`. Its request is typed and contains a `grain_model::ApiModel`. Set `command` to the compiled binary path. Use `args` for literal command arguments.

```rust
use grain_extension::serve_doc_parser;

fn main() -> anyhow::Result<()> {
    serve_doc_parser(|request| {
        let mut model = request.model;
        // Update model.packages and return the model.
        Ok(model)
    })
}
```

The [Rust notice parser](../crates/extension/examples/notice_parser.rs) turns `@notice` sections into admonitions. Build it with `cargo build -p grain-extension --example notice_parser` and use `./target/debug/examples/notice_parser` as the command in a configuration at the workspace root.

## Parser contract

- Each stage receives `protocol_version`, `model_format_version`, `root`, `options`, and the current `model`. Both versions are currently `1`. JavaScript modules return the model directly. Executables receive the JSON request on standard input and return the [extension response envelope](extensions.md#implement-protocol-1) on standard output. Send diagnostic logs to standard error.
- Relative module and command paths resolve from the config file that declares them. The parser’s working directory defaults to that directory and can be set with `root`. Bare module specifiers resolve from the parser’s working directory. Bare command names resolve on `PATH`.
- Keep existing package identities and use stable symbol IDs. When adding links, supply a symbol path or target ID in the corresponding reference. When updating inherited comments in an existing linked model, use `documentation.authored` if present so the changes survive relinking.
- A parser runs with the invoking user’s permissions. A failure or invalid response stops the run before artifacts are written.

See the [portable model format](format.md) for document nodes, events, and type references.

## Documentation-only commands

For a command that only enriches comments, set `"documentation_only": true` on its entry in `doc_parsers`. This lets Graindoc keep signatures, inherited members, exports and the dependency graph in Rust. The [Discord.js example](../examples/discordjs/benchmark-generation.mjs) uses this mode with the [JSDoc parser](../examples/extensions/jsdoc/enrich.cjs).

The request keeps the usual versions, root and options. Its `documentation_only.packages` array replaces `model`. Each package contains `id` and `symbols`. Each symbol contains `id`, `name`, `kind`, `path`, `documentation` and `relations`.

Return only changed symbols on stdout. For example, a Node command can add a summary while retaining all other documentation fields.

```js
import { readFileSync } from "node:fs";

const { documentation_only } = JSON.parse(readFileSync(0, "utf8"));
const edits = [];
for (const pkg of documentation_only.packages) {
  for (const { id, documentation } of pkg.symbols) {
    if (documentation.summary || !documentation.markdown) continue;
    const summary = documentation.markdown.split("\n", 1)[0];
    edits.push({ id, documentation: { ...documentation, summary } });
  }
}
process.stdout.write(JSON.stringify({ protocol_version: 1, edits }));
```

Each edit replaces the complete documentation and may also supply an `extensions` object. Graindoc merges its top-level keys into the symbol's extensions. Duplicate or unknown IDs fail the run. Use the full parser contract for changes to declarations or dependencies.

## In-process JSDoc for declaration builds

With the `tsrs` Cargo feature, the built-in parser can fill missing documentation from local JavaScript without launching Node. Add this entry to `doc_parsers` and set the package coordinate to match the model.

```json
{
  "builtin": "jsdoc",
  "options": {
    "package": "npm:discord.js@14.16.3",
    "source": "./src"
  }
}
```

The source directory is relative to the parser root, which defaults to the configuration directory. Graindoc parses `.js`, `.cjs` and `.mjs` files without executing them. It matches classes, members and `@typedef` declarations by name. Explicit `@event Class#event` tags supplement typed events and carry through simple named class inheritance. Checker payloads take precedence. Events added from comments include source locations and summaries in `extensions.jsdoc_events`. Existing summaries take precedence. Matched comments include parameter, return and example sections and a source location in `extensions.jsdoc`.

For a single TypeScript input in `graindoc run`, placing this parser first allows Graindoc to read comments while the compiler checks declarations. Applying the comments still happens in configuration order. Use a custom parser for other naming conventions or additional tags.

## Validate a pipeline

Run `graindoc --list` to validate parser choices without starting commands or writing outputs. Each entry selects one module, one command, or the built-in JSDoc parser. Only commands accept arguments or `documentation_only: true`.

With the native TypeScript feature enabled, an entry such as `{ "builtin": "jsdoc", "options": { "source": "src", "package": "npm:widget@1.0.0" } }` reads source comments for that exact package. Parsers run in order after extraction.
