//! Optional Node-API backend for the registry's private, compact indexes.
mod index;
use index::Index;
use napi::{
    Env, Error, Result, Task,
    bindgen_prelude::{AsyncTask, Buffer, ObjectFinalize},
};
use napi_derive::napi;

#[napi(custom_finalize)]
pub struct NativeIndex(Index, i64);

impl ObjectFinalize for NativeIndex {
    fn finalize(self, env: Env) -> Result<()> {
        env.adjust_external_memory(-self.1)?;
        Ok(())
    }
}

pub struct Parse(Vec<u8>);

impl Task for Parse {
    type Output = Index;
    type JsValue = NativeIndex;
    fn compute(&mut self) -> Result<Index> {
        Index::parse(&self.0).map_err(Error::from_reason)
    }
    fn resolve(&mut self, env: Env, index: Index) -> Result<NativeIndex> {
        // Use encoded size as a conservative GC pressure hint. Rust owns
        // the decoded allocations until V8 releases this particular view.
        let bytes = self.0.len() as i64;
        env.adjust_external_memory(bytes)?;
        Ok(NativeIndex(index, bytes))
    }
}

#[napi]
pub fn open_index(bytes: Buffer) -> AsyncTask<Parse> {
    // Rust owns the snapshot while libuv parses it off the JS thread.
    AsyncTask::new(Parse(bytes.to_vec()))
}

#[napi]
impl NativeIndex {
    #[napi]
    pub fn header(&self) -> &str {
        &self.0.header
    }
    #[napi]
    pub fn diagnostics(&self) -> Result<String> {
        serde_json::to_string(&self.0.diagnostics).map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi]
    pub fn summary(&self, id: String) -> Result<String> {
        serde_json::to_string(&self.0.find(&id)).map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi]
    pub fn summaries(&self, parent: Option<String>) -> Result<String> {
        serde_json::to_string(&self.0.summaries(parent.as_deref()))
            .map_err(|e| Error::from_reason(e.to_string()))
    }
    #[napi]
    pub fn query(
        &self,
        action: String,
        path: Vec<String>,
        groups: Vec<u32>,
        minimum: u32,
        depth: u32,
    ) -> Result<String> {
        self.0
            .query(&action, &path, &groups, minimum, depth)
            .map_err(|e| Error::from_reason(e.to_string()))
    }
}
