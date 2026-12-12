//! Opt-in stage timings on stderr. Model output is unaffected.

use std::{sync::OnceLock, time::Instant};

pub struct Phase {
    name: &'static str,
    start: Option<Instant>,
}

pub fn enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| std::env::var_os("GRAIN_PROFILE").is_some_and(|v| v == "1"))
}

pub fn phase(name: &'static str) -> Phase {
    Phase {
        name,
        start: enabled().then(Instant::now),
    }
}

impl Drop for Phase {
    fn drop(&mut self) {
        if let Some(start) = self.start {
            eprintln!(
                "GRAIN_PROFILE {}",
                serde_json::json!({
                    "stage": self.name, "ms": start.elapsed().as_secs_f64() * 1000.0,
                })
            );
        }
    }
}
