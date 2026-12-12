use std::io;

use anyhow::{Context, Result, ensure};
use grain_model::{ApiModel, FORMAT_VERSION};

use crate::{DocParserRequest, PROTOCOL_VERSION, Response};

/// Run a typed documentation parser executable over Grain's stdin/stdout protocol.
pub fn serve_doc_parser(parse: impl FnOnce(DocParserRequest) -> Result<ApiModel>) -> Result<()> {
    let request: DocParserRequest = serde_json::from_reader(io::stdin().lock())
        .context("read Grain documentation parser request")?;
    ensure!(
        request.request.protocol_version == PROTOCOL_VERSION,
        "unsupported Grain documentation parser protocol {}",
        request.request.protocol_version
    );
    ensure!(
        request.request.model_format_version == FORMAT_VERSION
            && request.model.format_version == FORMAT_VERSION,
        "unsupported Grain documentation parser model format"
    );
    let response = Response {
        protocol_version: PROTOCOL_VERSION,
        model: parse(request)?,
        graph: Default::default(),
    };
    serde_json::to_writer(io::stdout().lock(), &response)
        .context("write Grain documentation parser response")
}
