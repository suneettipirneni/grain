//! Encode the fields independent of chunk placement while the declarations
//! are being packed. Every view can reuse a full export by its canonical row.
use std::ops::Range;

use grain_model::Package;
use serde_json::to_writer;

use super::{PackageIndex, digest, extend_digest};

pub(super) struct Prefix {
    bytes: Vec<u8>,
    hash: u64,
    exports: Vec<Range<usize>>,
    diagnostics: Range<usize>,
}

impl Prefix {
    pub(super) fn encode(package: &Package) -> serde_json::Result<Self> {
        let _time = crate::profile::phase("fragments.prefix");
        let mut bytes = Vec::with_capacity(package.exports.len() * 256);
        bytes.extend_from_slice(br#"{"id":"#);
        to_writer(&mut bytes, &package.id)?;
        bytes.extend_from_slice(br#","language":"#);
        to_writer(&mut bytes, &package.language)?;
        bytes.extend_from_slice(br#","exports":["#);
        let mut exports = Vec::with_capacity(package.exports.len());
        for export in &package.exports {
            if !exports.is_empty() {
                bytes.push(b',');
            }
            let start = bytes.len();
            to_writer(&mut bytes, export)?;
            exports.push(start..bytes.len());
        }
        bytes.extend_from_slice(br#"],"diagnostics":"#);
        let start = bytes.len();
        to_writer(&mut bytes, &package.diagnostics)?;
        let diagnostics = start..bytes.len();
        bytes.extend_from_slice(br#","extensions":"#);
        to_writer(&mut bytes, &package.extensions)?;
        let hash = digest(&bytes);
        Ok(Self {
            bytes,
            hash,
            exports,
            diagnostics,
        })
    }

    pub(super) fn export(&self, row: usize) -> &[u8] {
        &self.bytes[self.exports[row].clone()]
    }

    pub(super) fn diagnostics(&self) -> &[u8] {
        &self.bytes[self.diagnostics.clone()]
    }

    pub(super) fn metadata(&self, index: &PackageIndex<'_>) -> serde_json::Result<(Vec<u8>, u64)> {
        let mut bytes = Vec::with_capacity(self.bytes.len() + index.symbols.len() * 256);
        bytes.extend_from_slice(&self.bytes);
        bytes.extend_from_slice(br#","symbols":"#);
        to_writer(&mut bytes, &index.symbols)?;
        bytes.extend_from_slice(br#","chunks":"#);
        to_writer(&mut bytes, &index.chunks)?;
        bytes.push(b'}');
        let hash = extend_digest(self.hash, &bytes[self.bytes.len()..]);
        debug_assert_eq!(bytes, serde_json::to_vec(index)?);
        debug_assert_eq!(hash, digest(&bytes));
        Ok((bytes, hash))
    }
}
