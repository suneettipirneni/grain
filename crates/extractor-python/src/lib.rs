//! Static Python source and wheel extraction. No package imports or build hooks.
use anyhow::{Context, Result, ensure};
use grain_core::{Extraction, ExtractionInputs, Extractor};
use grain_model::{Ecosystem, Package, PackageId};
use std::{path::PathBuf, process::Command};

pub struct PythonExtractor;

pub struct PythonOptions {
    pub source: PathBuf,
    pub name: String,
    pub version: String,
    pub sha256: Option<String>,
}

impl Extractor for PythonExtractor {
    type Options = PythonOptions;
    fn extract(&self, options: &PythonOptions) -> Result<Extraction> {
        let id = PackageId::new(Ecosystem::Pypi, &options.name, &options.version);
        let path = options
            .source
            .canonicalize()
            .context("find Python source")?;
        let python = std::env::var_os("GRAIN_PYTHON").unwrap_or_else(|| "python3".into());
        let result = Command::new(python)
            .args(["-I", "-S", "-c", include_str!("extract.py")])
            .arg(&path)
            .arg(&id.name)
            .arg(&id.version)
            .arg(options.sha256.as_deref().unwrap_or_default())
            .output()
            .context("run Python 3.9 or newer (set GRAIN_PYTHON to select an interpreter)")?;
        ensure!(
            result.status.success(),
            "Python extraction failed: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        let mut package: Package =
            serde_json::from_slice(&result.stdout).context("read Python API")?;
        ensure!(
            package.id == id && !package.exports.is_empty(),
            "No public Python declarations found"
        );
        for symbol in &mut package.symbols {
            symbol.documentation =
                grain_core::parse_docs_for_language(&symbol.documentation.markdown, "python", &[])
                    .documentation;
        }
        Ok(Extraction {
            package,
            dependencies: Default::default(),
            inputs: ExtractionInputs {
                paths: vec![path],
                uncacheable: None,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn numpy_fields_feed_signature_docs_and_keep_examples_literal() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sample.py");
        fs::write(
            &file,
            r#"def argmax(a, axis: int = 0, keepdims=False):
    """Find the largest value's index.

    Parameters
    ----------
    a : array_like
        Input array.
    axis : integer, optional
        Axis to inspect.
    keepdims : bool, optional
        Keep the reduced axis.

        .. versionadded:: 1.22.0
            Supports broadcasting.

    Returns
    -------
    index_array : ndarray of ints
        Indices into `a`.

    See Also
    --------
    argmin, ndarray.argmax
    amax : Maximum value.

    Examples
    --------
    >>> argmax([2, 1])
    0

    ```text
    Returns
    -------
    .. versionadded:: literal
    ```
    """
"#,
        )
        .unwrap();
        let package = PythonExtractor
            .extract(&PythonOptions {
                source: file,
                name: "sample".into(),
                version: "1".into(),
                sha256: None,
            })
            .unwrap()
            .package;
        let symbol = package.symbols.iter().find(|s| s.name == "argmax").unwrap();
        let sig = &symbol.signature;
        assert_eq!(
            sig.parameters
                .iter()
                .map(|p| p.type_text.as_str())
                .collect::<Vec<_>>(),
            ["array_like", "int", "bool"]
        );
        assert_eq!(sig.result_type.as_ref().unwrap().text, "ndarray of ints");
        let docs = &symbol.documentation;
        assert_eq!(docs.summary, "Find the largest value's index.");
        assert_eq!(
            docs.sections
                .iter()
                .map(|s| (s.kind.as_str(), s.name.as_deref()))
                .collect::<Vec<_>>(),
            [
                ("param", Some("a")),
                ("param", Some("axis")),
                ("param", Some("keepdims")),
                ("returns", None),
                ("see", None),
                ("examples", Some("Examples"))
            ]
        );
        assert_eq!(docs.sections[0].markdown, "Input array.");
        assert_eq!(docs.sections[1].markdown, "Axis to inspect.");
        let keepdims = &docs.content[3].children;
        assert_eq!(keepdims.len(), 3);
        assert_eq!(keepdims[1].children[0].kind, "strong");
        assert_eq!(
            keepdims[1].children[0].children[0].text.as_deref(),
            Some("Added in version 1.22.0")
        );
        assert_eq!(
            keepdims[2].children[0].text.as_deref(),
            Some("Supports broadcasting.")
        );
        assert_eq!(
            docs.sections[3].markdown,
            "`index_array`\n\nIndices into `a`."
        );
        assert_eq!(docs.content[5].children[0].kind, "list");
        assert_eq!(docs.content[5].children[0].children.len(), 2);
        let examples = docs.examples();
        assert_eq!(examples.len(), 2);
        assert_eq!(examples[0].code, ">>> argmax([2, 1])\n0\n");
        assert_eq!(
            examples[1].code,
            "Returns\n-------\n.. versionadded:: literal\n"
        );
    }

    #[test]
    fn overloads_use_stub_types_and_implementation_docs_through_wildcard_exports() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("sample");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("__init__.py"), "from ._api import *").unwrap();
        fs::write(
            dir.join("_api.py"),
            r#"def lookup(key, other=None):
    """Find a record.

    Args:
        key: Record identifier.
        other: Only for another overload.
            More details for that overload.
    Returns:
        Matching records.
    """
"#,
        )
        .unwrap();
        fs::write(
            dir.join("_api.pyi"),
            r#"
from typing import Generic, Protocol, TypeAlias, TypeVar, overload
__all__ = ["Record", "Page", "lookup"]
class Record(Protocol):
    name: str
T = TypeVar("T", bound=Record)
_Rows: TypeAlias = list[Record]
class Page(Generic[T]):
    rows: list[T]
    def first(self) -> T | None: ...
@overload
def lookup(key: str) -> Record: ...
@overload
def lookup(key: list[str]) -> _Rows: ...
"#,
        )
        .unwrap();
        let api = PythonExtractor
            .extract(&PythonOptions {
                source: dir,
                name: "sample".into(),
                version: "1".into(),
                sha256: None,
            })
            .unwrap()
            .package;
        let overloads: Vec<_> = api.symbols.iter().filter(|s| s.name == "lookup").collect();
        assert_eq!(overloads.len(), 2);
        assert_ne!(overloads[0].id, overloads[1].id);
        assert_eq!(overloads[1].overload, Some(2));
        assert_eq!(overloads[1].documentation.summary, "Find a record.");
        let docs = &overloads[1].documentation;
        assert!(
            docs.sections
                .iter()
                .any(|s| s.name.as_deref() == Some("key"))
        );
        assert!(!docs.markdown.contains("another overload"));
        assert!(!docs.markdown.contains("More details"));
        assert_eq!(
            overloads[1]
                .signature
                .result_type
                .as_ref()
                .unwrap()
                .references[0]
                .spelling,
            "_Rows"
        );
        assert_eq!(
            api.exports.iter().filter(|e| e.path == ["lookup"]).count(),
            2
        );
        assert!(
            !api.exports
                .iter()
                .any(|e| e.path == ["_Rows"] || e.path == ["T"])
        );
        let page = api.symbols.iter().find(|s| s.name == "Page").unwrap();
        assert_eq!(page.signature.generics[0].bounds[0].text, "Record");
        assert!(api.exports.iter().any(|e| e.path == ["Page", "first"]));
    }

    #[test]
    fn stub_only_wheels_keep_import_names_and_check_integrity() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("sample.whl");
        let status = Command::new("python3")
            .args([
                "-I",
                "-S",
                "-c",
                r#"
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.writestr("sample-stubs/__init__.pyi", "from .client import fetch as fetch")
    z.writestr("sample-stubs/client.pyi", "def fetch(id: int) -> str: ...")
    z.writestr("../outside.py", "def unexpected(): ...")
"#,
            ])
            .arg(&source)
            .status()
            .unwrap();
        assert!(status.success());
        let mut options = PythonOptions {
            source,
            name: "types-sample".into(),
            version: "1".into(),
            sha256: None,
        };
        let api = PythonExtractor.extract(&options).unwrap().package;
        assert!(api.exports.iter().any(|e| e.path == ["fetch"]));
        assert!(!api.symbols.iter().any(|s| s.name == "unexpected"));
        options.sha256 = Some("0".repeat(64));
        assert!(
            PythonExtractor
                .extract(&options)
                .err()
                .unwrap()
                .to_string()
                .contains("SHA-256 mismatch")
        );
    }

    #[test]
    fn links_stdlib_imports_and_only_public_default_bindings() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sample.py");
        fs::write(
            &file,
            r#"
from typing import TYPE_CHECKING
if TYPE_CHECKING:
    import ssl
    from ssl import SSLContext as TLS
__all__ = ["get", "USE_DEFAULT"]
USE_DEFAULT = object()
PRIVATE = object()
def get(ctx: ssl.SSLContext = USE_DEFAULT, other: TLS = PRIVATE, label="USE_DEFAULT"): ...
"#,
        )
        .unwrap();
        let api = PythonExtractor
            .extract(&PythonOptions {
                source: file,
                name: "sample".into(),
                version: "1".into(),
                sha256: None,
            })
            .unwrap()
            .package;
        let sig = &api
            .symbols
            .iter()
            .find(|s| s.name == "get")
            .unwrap()
            .signature;
        let links = &sig.excerpt_references;
        assert_eq!(
            links
                .iter()
                .map(|l| l.spelling.as_str())
                .collect::<Vec<_>>(),
            ["ssl.SSLContext", "USE_DEFAULT", "TLS"]
        );
        assert_eq!(
            links[0].reference.url.as_deref(),
            Some("https://docs.python.org/3/library/ssl.html#ssl.SSLContext")
        );
        assert_eq!(links[0].reference.url, links[2].reference.url);
        assert!(links[1].reference.target.is_some());
    }

    #[test]
    fn preserves_headers_and_links_qualified_annotations_inside_type_checking() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("sample");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("__init__.py"), "from .api import Client").unwrap();
        fs::write(dir.join("_types.py"), "class Options:\n    timeout: int\n").unwrap();
        fs::write(
            dir.join("api.py"),
            r#"
from typing import TYPE_CHECKING
if TYPE_CHECKING:
    from . import _types as _t
    from typing_extensions import Unpack
class Client:
    @staticmethod
    async def fetch(
        café: str = "a:b",
        **kwargs: Unpack[_t.Options],
    ) -> _t.Options: ...
"#,
        )
        .unwrap();
        let model = PythonExtractor
            .extract(&PythonOptions {
                source: dir,
                name: "sample".into(),
                version: "1".into(),
                sha256: None,
            })
            .unwrap()
            .package;
        let options = model.symbols.iter().find(|s| s.name == "Options").unwrap();
        let sig = &model
            .symbols
            .iter()
            .find(|s| s.name == "fetch")
            .unwrap()
            .signature;
        assert_eq!(
            sig.text,
            "async def fetch(\n    café: str = \"a:b\",\n    **kwargs: Unpack[_t.Options],\n) -> _t.Options:"
        );
        assert_eq!(sig.excerpt_references.len(), 3);
        for link in &sig.excerpt_references {
            let [start, end] = link.span.unwrap();
            assert_eq!(sig.text[start..end], link.spelling);
            if link.spelling == "Unpack" {
                assert!(
                    link.reference
                        .url
                        .as_deref()
                        .unwrap()
                        .ends_with("#typing.Unpack")
                );
            } else {
                assert_eq!(link.reference.target.as_ref(), Some(&options.id));
            }
        }
        assert_eq!(options.relations[0].kind, "member");
        assert_eq!(
            sig.result_type.as_ref().unwrap().references[0]
                .reference
                .target
                .as_ref(),
            Some(&options.id)
        );
        assert!(!model.exports.iter().any(|e| e.path[0] == "_types"));
    }

    #[test]
    fn local_package_is_never_imported_and_keeps_links_and_doc_fields() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("sample");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("__init__.py"), "from .api import fetch, Client\n__all__ = ['Client', 'fetch']\nraise RuntimeError('do not import')").unwrap();
        fs::write(
            dir.join("api.py"),
            r#"
class Client:
    def run(self, *, retry=False): pass

async def fetch(client: Client, limit: int = 2) -> Client:
    """Load a client.

    :param client: Existing client
    :returns: The client
    """
    pass

def _private(): pass
"#,
        )
        .unwrap();
        let model = PythonExtractor
            .extract(&PythonOptions {
                source: root.path().into(),
                name: "sample".into(),
                version: "1.0".into(),
                sha256: None,
            })
            .unwrap()
            .package;
        let fetch = model.symbols.iter().find(|s| s.name == "fetch").unwrap();
        assert_eq!(fetch.signature.excerpt_references.len(), 2);
        assert!(fetch.signature.parameters[1].optional);
        assert_eq!(fetch.documentation.summary, "Load a client.");
        assert!(
            fetch
                .documentation
                .sections
                .iter()
                .any(|s| s.name.as_deref() == Some("client"))
        );
        assert!(model.exports.iter().any(|e| e.path == ["Client", "run"]));
        assert!(
            !model
                .exports
                .iter()
                .any(|e| e.path[0] == "api" || e.path[0] == "_private")
        );
    }
}
