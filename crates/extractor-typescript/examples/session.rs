//! JSON-lines harness for embedding/benchmarking the public session API.
//! Usage: cargo run --release -p grain-extractor-typescript --example session -- OPTIONS.json
//! stdin: {"output":"package.json","fresh":false} or {"close":true}
//! Output files contain the unlinked package, matching TypeScriptExtractor.
use anyhow::{Context, Result};
use grain_core::Extractor;
use grain_extractor_typescript::{TypeScriptOptions, TypeScriptSession};
use serde::Deserialize;
use std::{
    fs::File,
    io::{self, BufRead, Write},
    path::PathBuf,
    time::Instant,
};

#[derive(Deserialize)]
struct Options {
    manifest: PathBuf,
    entry: Option<PathBuf>,
    tsconfig: Option<PathBuf>,
    typescript: Option<PathBuf>,
}
#[derive(Deserialize)]
struct Request {
    output: Option<PathBuf>,
    #[serde(default)]
    fresh: bool,
    #[serde(default)]
    close: bool,
    #[serde(default)]
    isolated: bool,
}
fn main() -> Result<()> {
    let path = std::env::args_os()
        .nth(1)
        .context("expected session options JSON file")?;
    let options: Options = serde_json::from_reader(File::open(path)?)?;
    let options = TypeScriptOptions {
        manifest: options.manifest,
        entry: options.entry,
        tsconfig: options.tsconfig,
        typescript: options.typescript,
        bundle: vec![],
        entry_points: vec![],
    };
    let mut session = TypeScriptSession::new(options.clone())?;
    for line in io::stdin().lock().lines() {
        let request: Request = serde_json::from_str(&line?)?;
        if request.close {
            session.close();
            break;
        }
        let start = Instant::now();
        let result = if request.isolated {
            grain_extractor_typescript::TypeScriptExtractor
                .extract(&options)
                .map(|extraction| grain_extractor_typescript::SessionExtraction {
                    extraction: std::sync::Arc::new(extraction),
                    reused: false,
                    compiler_reused: false,
                })
        } else if request.fresh {
            session.refresh()
        } else {
            session.extract()
        };
        match result {
            Ok(result) => {
                let elapsed = start.elapsed().as_secs_f64() * 1000.;
                if let Some(output) = request.output {
                    let mut writer = io::BufWriter::new(File::create(output)?);
                    serde_json::to_writer(&mut writer, &result.extraction.package)?;
                    writer.flush()?;
                }
                println!(
                    "{}",
                    serde_json::json!({"reused":result.reused,"compiler_reused":result.compiler_reused,"ms":elapsed})
                );
            }
            Err(error) => println!("{}", serde_json::json!({"error":error.to_string()})),
        }
        io::stdout().flush()?;
    }
    Ok(())
}
