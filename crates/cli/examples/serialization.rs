//! Count formatter write operations independently of filesystem buffering.
#[path = "../src/files/pretty.rs"]
mod pretty;

use anyhow::{Result, ensure};
use grain_model::ApiModel;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Write},
};

fn encode<W: Write>(output: &mut W, model: &ApiModel, mode: &str) -> Result<()> {
    match mode {
        // Preserve a runtime-selected writer, as in the old file/stdout path.
        "dynamic" => {
            serde_json::to_writer_pretty(std::hint::black_box(output as &mut dyn Write), model)?
        }
        "concrete" => serde_json::to_writer_pretty(output, model)?,
        "batched" => model.serialize(&mut serde_json::Serializer::with_formatter(
            output,
            pretty::Formatter::default(),
        ))?,
        _ => unreachable!(),
    }
    Ok(())
}

#[derive(Default, Serialize)]
struct Writes {
    calls: u64,
    bytes: u64,
}
impl Write for Writes {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.calls += 1;
        self.bytes += data.len() as u64;
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn main() -> Result<()> {
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    ensure!(arguments.len() == 1, "Usage: serialization MODEL_JSON");
    let model: ApiModel =
        serde_json::from_reader(io::BufReader::new(fs::File::open(&arguments[0])?))?;
    let mut writes = BTreeMap::new();
    for mode in ["dynamic", "concrete", "batched"] {
        let mut counter = Writes::default();
        encode(&mut counter, &model, mode)?;
        counter.write_all(b"\n")?;
        writes.insert(mode, counter);
    }
    println!(
        "{}",
        serde_json::to_string_pretty(&serde_json::json!({
            "model": arguments[0],
            "scope": "Logical formatter writes to an unbuffered counting sink; these are not system calls or wall-time measurements.",
            "logical_writes": writes,
        }))?
    );
    Ok(())
}
