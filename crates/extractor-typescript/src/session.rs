//! Caller-owned, single-package extraction sessions. No daemon or site framework.
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::Arc,
};

use anyhow::{Context, Result, bail, ensure};
use grain_core::Extraction;
use serde::Deserialize;

#[cfg(feature = "tsrs")]
use crate::convert::tsrs;
use crate::{TypeScriptOptions, compiler_directory, prepare};

/// A result can outlive its session. Reuse returns the same immutable allocation.
/// Callers that retain old results are responsible for their memory lifetime.
pub struct SessionExtraction {
    pub extraction: Arc<Extraction>,
    pub reused: bool,
    pub compiler_reused: bool,
}

/// Without an explicit compiler path, tsrs builds use a native session.
/// Native sessions reuse verified results, rebuilding the compiler on edits.
/// Retains at most one result and one compiler worker. Calls are serialized by
/// `&mut self`; create separate sessions for independent concurrent packages.
/// Changed requests rebuild the complete program. Filesystem observations are
/// content-verified before reuse, including unsuccessful resolution probes.
/// Compiler workers recycle after 32 executions to bound long-lived compiler state.
pub struct TypeScriptSession {
    options: TypeScriptOptions,
    backend: Backend,
}

// An idle backend owns nothing. Only a ready backend can reuse a result,
// and its validation inputs or compiler can never outlive that result.
enum Backend {
    #[cfg(feature = "tsrs")]
    Native(Option<Ready<tsrs::Inputs>>),
    Bridge(Option<Ready<Worker>>),
}

struct Ready<T> {
    compiler: T,
    extraction: Arc<Extraction>,
}

impl<T> Ready<T> {
    fn reused(&self, compiler_reused: bool) -> SessionExtraction {
        SessionExtraction {
            extraction: self.extraction.clone(),
            reused: true,
            compiler_reused,
        }
    }
}

impl TypeScriptSession {
    pub fn new(mut options: TypeScriptOptions) -> Result<Self> {
        let backend = if crate::use_native(options.typescript.as_deref()) {
            #[cfg(not(feature = "tsrs"))]
            bail!("build Grain with --features tsrs to enable the native compiler");
            #[cfg(feature = "tsrs")]
            Backend::Native(None)
        } else {
            ensure!(
                options.typescript.is_some(),
                "TypeScript sessions require an explicit compiler path"
            );
            Backend::Bridge(None)
        };
        // Pin relative paths now, so changing the caller's cwd cannot change a
        // live session's meaning. Keep symlinks unresolved to detect retargeting.
        let cwd = std::env::current_dir()?;
        let absolute = |path: &mut std::path::PathBuf| {
            if path.is_relative() {
                *path = cwd.join(&*path);
            }
        };
        absolute(&mut options.manifest);
        for path in [
            &mut options.entry,
            &mut options.tsconfig,
            &mut options.typescript,
        ]
        .into_iter()
        .flatten()
        {
            absolute(path);
        }
        for entry in &mut options.entry_points {
            absolute(&mut entry.file);
        }
        Ok(Self { options, backend })
    }

    pub fn extract(&mut self) -> Result<SessionExtraction> {
        self.request(false)
    }

    /// Bypass result reuse, retaining the compiler process when possible.
    pub fn refresh(&mut self) -> Result<SessionExtraction> {
        self.request(true)
    }

    /// Release the retained result and shut down/reap the compiler worker.
    /// A subsequent extraction starts a new session.
    pub fn close(&mut self) {
        match &mut self.backend {
            #[cfg(feature = "tsrs")]
            Backend::Native(state) => *state = None,
            Backend::Bridge(state) => *state = None,
        }
    }

    fn request(&mut self, fresh: bool) -> Result<SessionExtraction> {
        let options = &self.options;
        match &mut self.backend {
            #[cfg(feature = "tsrs")]
            Backend::Native(state) => {
                if !fresh
                    && let Some(ready) = state
                    && ready.compiler.unchanged()
                {
                    return Ok(ready.reused(false));
                }
                *state = None;
                let compiler = tsrs::Inputs::tracked();
                let (id, output) = tsrs::compile_with_inputs(
                    options,
                    None,
                    &options.entry_points,
                    false,
                    &compiler,
                )?;
                let extraction = Arc::new(crate::extraction(id, output));
                *state = Some(Ready {
                    compiler,
                    extraction: extraction.clone(),
                });
                Ok(SessionExtraction {
                    extraction,
                    reused: false,
                    compiler_reused: false,
                })
            }
            Backend::Bridge(state) => {
                // Take ownership before any fallible work. On error the worker is
                // reaped and the next call starts idle, even after a partial frame.
                let previous = state.take();
                let (id, arguments) = prepare(options, None, &options.entry_points, false)?;
                let request = serde_json::json!({
                    "arguments": arguments, "identity": id, "fresh": fresh,
                });
                if let Some(mut ready) = previous {
                    match ready.compiler.request(&request)? {
                        Response::Reused if !fresh => {
                            let result = ready.reused(true);
                            *state = Some(ready);
                            return Ok(result);
                        }
                        Response::Reused => bail!("worker reused a result during refresh"),
                        Response::Extracted => {
                            return ready.compiler.finish(state, id, true);
                        }
                        Response::Restart => drop(ready),
                        Response::Error { error } => {
                            bail!("TypeScript compiler session failed: {error}")
                        }
                    }
                }
                let mut worker = Worker::new()?;
                match worker.request(&request)? {
                    Response::Extracted => worker.finish(state, id, false),
                    Response::Reused => bail!("worker reused a missing result"),
                    Response::Restart => bail!("TypeScript compiler session could not stabilize"),
                    Response::Error { error } => {
                        bail!("TypeScript compiler session failed: {error}")
                    }
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
enum Response {
    Restart,
    Reused,
    Extracted,
    Error { error: String },
}

const MAX_RETAINED_RESPONSE: usize = 64 * 1024 * 1024;

struct Worker {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    buffer: Vec<u8>,
    _directory: tempfile::TempDir,
}
impl Worker {
    fn new() -> Result<Self> {
        let directory = compiler_directory()?;
        let mut child = Command::new("node")
            .arg(directory.path().join("worker.cjs"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .context("start TypeScript compiler session")?;
        Ok(Self {
            input: child.stdin.take().unwrap(),
            output: BufReader::new(child.stdout.take().unwrap()),
            buffer: Vec::new(),
            child,
            _directory: directory,
        })
    }

    fn request(&mut self, request: &serde_json::Value) -> Result<Response> {
        serde_json::to_writer(&mut self.input, request)?;
        self.input.write_all(b"\n")?;
        self.input.flush()?;
        let mut message = Vec::new();
        read_frame(&mut self.output, &mut message)?;
        serde_json::from_slice(&message).context("decode session response")
    }

    fn finish(
        mut self,
        state: &mut Option<Ready<Self>>,
        id: grain_model::PackageId,
        compiler_reused: bool,
    ) -> Result<SessionExtraction> {
        let output = {
            let _decode = grain_core::profile::phase("ts.decode");
            self.buffer.clear();
            read_frame(&mut self.output, &mut self.buffer)?;
            serde_json::from_slice(&self.buffer).context("decode compiler output")?
        };
        if self.buffer.capacity() > MAX_RETAINED_RESPONSE {
            self.buffer = Vec::new();
        }
        let extraction = Arc::new(crate::extraction(id, output));
        if extraction.inputs.uncacheable.is_none() {
            *state = Some(Ready {
                compiler: self,
                extraction: extraction.clone(),
            });
        }
        Ok(SessionExtraction {
            extraction,
            reused: false,
            compiler_reused,
        })
    }
}

fn read_frame(output: &mut impl BufRead, frame: &mut Vec<u8>) -> Result<()> {
    output
        .read_until(b'\n', frame)
        .context("read compiler session")?;
    ensure!(
        frame.last() == Some(&b'\n'),
        "compiler session exited without a complete response"
    );
    Ok(())
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.input.write_all(b"{\"close\":true}\n");
        let _ = self.input.flush();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests;
