# Build a Grain language extension

A Grain language extension is an executable that reads a JSON request on standard input and writes a JSON response on standard output. It can use any implementation language and any compiler or package manager. Grain links the result and passes it to the same reports, renderers, and consumer packages as its built-in extractors.

Use [custom documentation parsers](doc-parsers.md) to interpret bespoke comments or events on top of an extracted model.

## Run the Python example

The example uses Python 3.9 or later and its standard library AST. It reads one stub and models public top-level classes and functions, including links from return annotations to local declarations.

```sh
cargo run -p grain-cli -- run --config examples/extensions/python/grain.json
cargo run -p grain-cli -- markdown .grain/python-extension/example.api.json -o .grain/python-extension/docs
```

Open `.grain/python-extension/docs/index.md` and follow the package link. In the return type of `make_pair`, each `Widget` links to the class declaration. See the [example implementation](../examples/extensions/python/extract.py), [input stub](../examples/extensions/python/example.pyi), and [Grain configuration](../examples/extensions/python/grain.json).

## Configure your executable

```json
{
  "input": {
    "language": "extension",
    "command": "python3",
    "args": ["tools/extract.py"],
    "root": ".",
    "options": { "entry": "src/api.pyi" }
  },
  "models": ["./dependencies.api.json"],
  "outputs": {
    "model": { "path": "./dist/project.api.json" },
    "graph": "./dist/project.graph.json"
  }
}
```

The example assumes the command and additional model already exist. A bare command is found on `PATH`. Command paths such as `./tools/extract` and an explicit `root` are relative to the configuration file that declares them. If `root` is omitted, the project root is the directory of the configuration passed to `grain run`. Grain starts the executable directly with `args` as literal arguments and sets its working directory to the project root. The executable runs with the invoking user's permissions. Paths inside `args` and `options` are interpreted by the executable.

Use the same `graphs`, `models`, `scopes`, message policy, model trimming, and API report settings as other inputs. `outputs.graph` writes the combined graph from the extension and any configured graph files. A consumer can pass it to a later `grain link --graph` command when additional package models become available.

## Implement protocol 1

Read one UTF-8 JSON object from stdin. Grain writes the request to completion before launching the process, so an extension can read stdin to EOF. The request contains these fields.

| Field | Meaning |
| --- | --- |
| `protocol_version` | Version of this request and response envelope. Currently `1`. |
| `model_format_version` | Version of the Grain model expected in the response. Currently `1`. |
| `root` | Absolute project root, also used as the process working directory. |
| `options` | The JSON value from `input.options`. Defaults to `{}`. |

Check both versions before extracting. Write exactly one UTF-8 JSON object to stdout and exit zero. Send progress and fatal error details to stderr, and exit nonzero when extraction cannot produce a response. Include diagnostics about successfully extracted packages in their `diagnostics` arrays so Grain's message settings can process them.

This is a valid minimal response for a class exported from a Python package.

```json
{
  "protocol_version": 1,
  "model": {
    "format_version": 1,
    "packages": [{
      "id": { "ecosystem": "pypi", "name": "demo", "version": "1.0.0" },
      "language": "python",
      "symbols": [{
        "id": "pypi:demo@1.0.0#Widget:class",
        "name": "Widget",
        "kind": "class",
        "path": ["Widget"],
        "visibility": "public",
        "release": "public",
        "signature": { "text": "class Widget" },
        "documentation": { "markdown": "A widget.", "summary": "A widget." }
      }],
      "exports": [{
        "path": ["Widget"],
        "target": { "target": "pypi:demo@1.0.0#Widget:class" }
      }]
    }]
  }
}
```

`model` follows the [Grain model schema](../packages/model/schema-v1.json) and can contain multiple packages for a workspace. Omit `graph` when there are no dependencies. Otherwise add `"graph": {"dependencies": [...]}` to the response. Each edge has `from` and `to` exact package IDs, the dependency `alias` used by the source package, and an optional `condition`. The extension can obtain these edges from its package manager or lockfile.

## Make the output easy to navigate

1. Use the package's registry identity and exact version. Set `language` independently of `ecosystem`. For example, `python` is a language and `pypi` is a registry identity. Custom ecosystem identifiers use lowercase ASCII letters, numbers, and hyphens, beginning with a letter.
2. Give each declaration a stable, globally unique ID. Include its package coordinate and canonical path, and disambiguate overloads or declarations that share those fields. Put aliases in `exports`, and record members' containing declarations with `parent`.
3. Use exact symbol IDs for resolved declaration links. When your compiler can identify an external package or public symbol, emit its selector with `package` and `path`. Include the exact version when available, or supply a corresponding dependency edge for Grain to select it.
4. Include links in structured return types, parameter types, bounds, and other type expressions. When the compiler can locate a spelling precisely, record a half-open UTF-8 byte span relative to the expression text. Downstream consumers can use `resolveType` to render links in the right places.
5. Use package-relative source paths, preserve docs and release tiers, and store language-specific fields under a key you own in `extensions`.

Extensions can return parsed prose as `documentation.content` and inline declaration links as `signature.excerpt_references`. Use `exports[].entry_point` for public import paths and their conditions. If the language supports inherited members, emit their original declaration links in `inherited_members` and include signatures when the compiler can specialize them. Use `events` for named events with typed payloads and `parameters[].default` for explicit default spellings.

The [Sphinx HTML importer](../examples/extensions/sphinx/extract.py) shows how to retain an existing documentation site's overloaded signatures, source links, version annotations, and field lists. The [JSDoc enrichment example](../examples/extensions/jsdoc/enrich.cjs) adds authored runtime comments to a TypeScript model without changing its compiler-derived signatures.

Use `grain run` to test protocol compatibility and linking. Read the produced model with `@graindocs/model`, follow a local and an external reference with `@graindocs/crawler`, and generate Markdown from the linked result. The [format guide](format.md) documents the remaining model fields.

Rust tools that embed Grain can reuse the `grain_extension::Request` and `grain_extension::Response` types or call `grain_extension::extract` to run an extension. An in-process adapter can implement `grain_core::Extractor` and optionally `grain_core::PackageResolver`.
