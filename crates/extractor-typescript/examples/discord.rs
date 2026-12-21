//! One-shot extraction for benchmarks/discord-extraction.py.
//! Run from packages/discord.js in a built discord.js checkout.
use anyhow::{Context, Result, ensure};
use grain_core::Extractor;
use grain_extractor_typescript::{TypeScriptExtractor, TypeScriptOptions, native_requested};
use std::{
    env, fs,
    io::{BufWriter, Write},
};

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let output = args.next().context("expected output path")?;
    let typescript = args.next().map(Into::into);
    ensure!(
        native_requested() == typescript.is_none(),
        "select tsrs or pass the bridge compiler path"
    );
    let config: serde_json::Value = serde_json::from_slice(&fs::read("api-extractor.json")?)?;
    let result = TypeScriptExtractor.extract(&TypeScriptOptions {
        manifest: fs::canonicalize("package.json")?,
        entry: Some(fs::canonicalize("typings/index.d.ts")?),
        tsconfig: Some(fs::canonicalize("tsconfig.docs.json")?),
        typescript,
        bundle: serde_json::from_value(config["bundledPackages"].clone())?,
        entry_points: vec![],
    })?;
    let mut writer = BufWriter::with_capacity(256 * 1024, fs::File::create(output)?);
    serde_json::to_writer(&mut writer, &result.package)?;
    writer.flush()?;
    Ok(())
}
