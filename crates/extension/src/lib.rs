//! Host and wire types for extractor and documentation parser processes.

mod doc_edits;
mod doc_parser;
pub use doc_edits::parse_doc_edits;

use std::{
    io::{BufReader, BufWriter, Seek, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use anyhow::{Context, Result, ensure};
use grain_model::{ApiModel, DependencyGraph, FORMAT_VERSION};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use doc_parser::serve_doc_parser;

pub const PROTOCOL_VERSION: u32 = 1;

/// One JSON document written to the extension's standard input.
#[derive(Debug, Serialize, Deserialize)]
pub struct Request {
    pub protocol_version: u32,
    pub model_format_version: u32,
    pub root: PathBuf,
    pub options: Value,
}

/// Documentation parsers receive the extracted model before final linking.
#[derive(Debug, Serialize, Deserialize)]
pub struct DocParserRequest {
    #[serde(flatten)]
    pub request: Request,
    pub model: ApiModel,
}

/// One JSON document read from the extension's standard output.
#[derive(Debug, Serialize, Deserialize)]
pub struct Response {
    pub protocol_version: u32,
    pub model: ApiModel,
    #[serde(default, skip_serializing_if = "graph_is_empty")]
    pub graph: DependencyGraph,
}

fn graph_is_empty(graph: &DependencyGraph) -> bool {
    graph.dependencies.is_empty()
}

/// Run an explicitly selected extension, using the project root as its working directory.
/// A program path relative to the project is accepted, and a bare name is looked up on PATH.
pub fn extract(program: &Path, args: &[String], root: &Path, options: Value) -> Result<Response> {
    let request = request(root, options)?;
    invoke(program, args, &request.root, &request)
}

pub fn parse_docs(
    program: &Path,
    args: &[String],
    root: &Path,
    options: Value,
    model: ApiModel,
) -> Result<Response> {
    let request = DocParserRequest {
        request: request(root, options)?,
        model,
    };
    invoke(program, args, &request.request.root, &request)
}

fn request(root: &Path, options: Value) -> Result<Request> {
    let root = root
        .canonicalize()
        .with_context(|| format!("locate extension project root {}", root.display()))?;
    ensure!(root.is_dir(), "extension project root must be a directory");
    Ok(Request {
        protocol_version: PROTOCOL_VERSION,
        model_format_version: FORMAT_VERSION,
        root,
        options,
    })
}

fn invoke(
    program: &Path,
    args: &[String],
    root: &Path,
    request: &impl Serialize,
) -> Result<Response> {
    let response: Response = exchange(program, args, root, request)?;
    ensure!(
        response.protocol_version == PROTOCOL_VERSION,
        "unsupported Grain extension protocol version {} from {} (expected {PROTOCOL_VERSION})",
        response.protocol_version,
        program.display()
    );
    ensure!(
        response.model.format_version == FORMAT_VERSION,
        "unsupported Grain model format {} from {} (expected {FORMAT_VERSION})",
        response.model.format_version,
        program.display()
    );
    ensure!(
        !response.model.packages.is_empty(),
        "Grain extension {} returned no packages",
        program.display()
    );
    Ok(response)
}

/// Whether a program was given as a path instead of as an executable name.
pub fn is_program_path(program: &Path) -> bool {
    program.to_string_lossy().contains(['/', '\\']) || program.components().count() > 1
}

fn exchange<T: serde::de::DeserializeOwned>(
    program: &Path,
    args: &[String],
    root: &Path,
    request: &impl Serialize,
) -> Result<T> {
    let program = if program.is_absolute() || !is_program_path(program) {
        program.to_owned()
    } else {
        root.join(program)
    };
    let mut input = tempfile::tempfile().context("prepare Grain extension input")?;
    {
        let mut buffered = BufWriter::new(&mut input);
        serde_json::to_writer(&mut buffered, request).context("write Grain extension request")?;
        buffered.flush().context("flush Grain extension request")?;
    }
    input.rewind()?;
    let mut output = tempfile::tempfile().context("prepare Grain extension output")?;
    let status = Command::new(&program)
        .args(args)
        .current_dir(root)
        .stdin(input)
        .stdout(output.try_clone()?)
        .stderr(Stdio::inherit())
        .status()
        .with_context(|| format!("run Grain extension {}", program.display()))?;
    ensure!(
        status.success(),
        "Grain extension {} failed ({status})",
        program.display()
    );
    output.rewind()?;
    let response = serde_json::from_reader(BufReader::new(output)).with_context(|| {
        format!(
            "read Grain extension response from {} (expected one JSON document on stdout)",
            program.display()
        )
    })?;
    Ok(response)
}
