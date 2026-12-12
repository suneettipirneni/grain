mod pretty;

use std::{
    fs,
    io::{self, Read, Seek, Write},
    path::Path,
};

use anyhow::{Context, Result};
use serde::{Serialize, de::DeserializeOwned};

const JSON_BUFFER_LIMIT: u64 = 64 * 1024 * 1024;

pub fn read<T: DeserializeOwned>(path: &Path) -> Result<T> {
    JsonReader::default().read(path)
}

/// Reuse one input allocation across a batch of models. Reserve address space
/// up front, but only the bytes read from the current file are initialized.
#[derive(Default)]
pub struct JsonReader {
    buffer: Vec<u8>,
}

impl JsonReader {
    pub fn batch() -> Self {
        Self {
            buffer: Vec::with_capacity(JSON_BUFFER_LIMIT as usize + 1),
        }
    }
}

impl JsonReader {
    pub fn read<T: DeserializeOwned>(&mut self, path: &Path) -> Result<T> {
        let _timing = grain_core::profile::phase("json.read");
        let file = fs::File::open(path).with_context(|| format!("open {}", path.display()))?;
        read_json(file, JSON_BUFFER_LIMIT, &mut self.buffer)
            .with_context(|| format!("parse {}", path.display()))
    }
}

fn read_json<T: DeserializeOwned>(
    mut file: fs::File,
    limit: u64,
    bytes: &mut Vec<u8>,
) -> Result<T> {
    bytes.clear();
    let length = file.metadata()?.len();
    if length <= limit {
        bytes.reserve_exact(length as usize + 1);
        Read::by_ref(&mut file).take(limit + 1).read_to_end(bytes)?;
        if bytes.len() as u64 <= limit {
            return Ok(serde_json::from_slice(bytes)?);
        }
        // A file can grow after metadata is read. Fall back to streaming.
        bytes.clear();
        file.rewind()?;
    }
    Ok(serde_json::from_reader(io::BufReader::new(file))?)
}

pub fn write_json<T: Serialize>(path: Option<&Path>, model: &T) -> Result<()> {
    let _timing = grain_core::profile::phase("json.write");
    write_with(path, |output| {
        let mut serializer =
            serde_json::Serializer::with_formatter(&mut *output, pretty::Formatter::default());
        model.serialize(&mut serializer)?;
        output.write_all(b"\n")?;
        Ok(())
    })
}

pub fn write(path: Option<&Path>, contents: &[u8]) -> Result<()> {
    write_with(path, |output| Ok(output.write_all(contents)?))
}

fn write_with(
    path: Option<&Path>,
    // Keep the buffering layer concrete so token writes can be inlined. Only
    // buffer flushes dispatch through the file/stdout trait object.
    emit: impl FnOnce(&mut io::BufWriter<&mut dyn Write>) -> Result<()>,
) -> Result<()> {
    if let Some(path) = path {
        let directory = path
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(directory)?;
        let mut tempfile = tempfile::NamedTempFile::new_in(directory)?;
        {
            let mut output = io::BufWriter::new(tempfile.as_file_mut() as &mut dyn Write);
            emit(&mut output)?;
            output.flush()?;
        }
        tempfile
            .persist(path)
            .with_context(|| format!("write {}", path.display()))?;
    } else {
        let mut stdout = io::stdout().lock();
        let mut output = io::BufWriter::new(&mut stdout as &mut dyn Write);
        emit(&mut output)?;
        output.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buffered_and_streaming_json_preserve_values_and_reject_trailing_data() {
        let mut input = tempfile::NamedTempFile::new().unwrap();
        input
            .write_all(br#"{"text":"\uD83D\uDE80", "nested":[null,true,1.25]}"#)
            .unwrap();
        let buffered: serde_json::Value =
            read_json(input.reopen().unwrap(), 1024, &mut Vec::new()).unwrap();
        let streamed: serde_json::Value =
            read_json(input.reopen().unwrap(), 1, &mut Vec::new()).unwrap();
        assert_eq!(buffered, streamed);
        assert_eq!(buffered["text"], "🚀");
        input.write_all(b" false").unwrap();
        for limit in [1, 1024] {
            assert!(
                read_json::<serde_json::Value>(input.reopen().unwrap(), limit, &mut Vec::new())
                    .is_err()
            );
        }
    }

    #[test]
    fn json_publication_keeps_newline_and_preserves_existing_file_on_failure() {
        use serde::ser::{Error, SerializeSeq};
        struct Broken;
        impl Serialize for Broken {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                let mut sequence = serializer.serialize_seq(None)?;
                sequence.serialize_element("partial")?;
                Err(S::Error::custom("injected serialization failure"))
            }
        }
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("api.json");
        let value = serde_json::json!({"symbols": [[], {}, "Café 🚀"]});
        write_json(Some(&path), &value).unwrap();
        let mut expected = serde_json::to_vec_pretty(&value).unwrap();
        expected.push(b'\n');
        assert_eq!(fs::read(&path).unwrap(), expected);
        assert!(write_json(Some(&path), &Broken).is_err());
        assert_eq!(fs::read(&path).unwrap(), expected);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }
}
