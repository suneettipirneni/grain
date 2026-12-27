//! Single-request Worker ABI. Drop the instance after reading the result.
#![cfg(target_os = "wasi")]
use std::cell::RefCell;
use std::collections::BTreeMap;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[derive(serde::Deserialize)]
struct Input {
    name: String,
    version: String,
    entry: String,
    files: BTreeMap<String, String>,
    #[serde(default)]
    sources: BTreeMap<String, String>,
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buf| {
        buf.resize(size, 0);
        buf.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn generate() -> usize {
    let result = run()
        .unwrap_or_else(|error| serde_json::to_vec(&serde_json::json!({"error":error})).unwrap());
    let len = result.len();
    BUFFER.set(result);
    len
}

fn run() -> Result<Vec<u8>, String> {
    let input: Input = BUFFER
        .with_borrow(|b| serde_json::from_slice(b))
        .map_err(|e| e.to_string())?;
    BUFFER.set(Vec::new());
    let pkg = grain_extractor_typescript::extract_virtual_reference(
        &input.name,
        &input.version,
        &input.entry,
        input.files,
        input.sources,
        input.name == "discord.js",
    )
    .map_err(|e| e.to_string())?;
    let mut model = grain_core::model(vec![pkg]);
    grain_core::link(&mut model, &Default::default(), &Default::default())
        .map_err(|e| e.to_string())?;
    let package = &model.packages[0];
    if package.symbols.is_empty() {
        return Err("No declarations".into());
    }
    serde_json::to_vec(&model).map_err(|error| error.to_string())
}
