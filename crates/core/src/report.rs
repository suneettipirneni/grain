use std::{fmt::Write, fs, io::ErrorKind, path::Path};

use anyhow::{Context, Result, bail};
use grain_model::{ApiModel, Release, SymbolId};

use crate::{MessageSettings, surface::Surface};

#[derive(Debug, Clone)]
pub struct ReportOptions {
    pub minimum_release: Release,
    pub include_forgotten: bool,
    pub include_diagnostics: bool,
    pub messages: MessageSettings,
}

impl Default for ReportOptions {
    fn default() -> Self {
        Self {
            minimum_release: Release::Internal,
            include_forgotten: false,
            include_diagnostics: true,
            messages: Default::default(),
        }
    }
}

pub fn render_report(model: &ApiModel, options: &ReportOptions) -> String {
    let surface = Surface::new(model);
    let mut report = "# API report\n".to_owned();
    for package in &model.packages {
        let _ = writeln!(report, "\n## {}\n", package.id.coordinate());
        let included = package.exports.iter().filter_map(|export| {
            surface
                .exposed(export)
                .filter(|(release, symbol)| {
                    *release >= options.minimum_release && !surface.preapproved(*symbol)
                })
                .map(|(release, symbol)| (export, symbol, release))
        });
        let package_exports: std::collections::BTreeSet<_> = package
            .exports
            .iter()
            .filter(|export| !export.glob)
            .filter_map(|export| export.target.target.as_ref())
            .collect();
        let mut body = String::new();
        let mut included_ids = std::collections::BTreeSet::<&SymbolId>::new();
        for (export, symbol, release) in included {
            if let Some(entry) = &export.entry_point {
                let _ = writeln!(body, "// {}", entry.label());
            }
            let _ = writeln!(
                body,
                "// {} [{release:?}]",
                if export.path.is_empty() {
                    package.id.name.clone()
                } else {
                    export.path.join(if package.language == "rust" {
                        "::"
                    } else {
                        "."
                    })
                }
            );
            if let Some(symbol) = symbol {
                included_ids.insert(&symbol.id);
                if !export.path.is_empty() && symbol.documentation.markdown.trim().is_empty() {
                    let _ = writeln!(body, "// (undocumented)");
                }
                if let Some(deprecation) = &symbol.deprecation {
                    let _ = writeln!(
                        body,
                        "// Deprecated{}{}",
                        deprecation
                            .since
                            .as_deref()
                            .map_or(String::new(), |v| format!(" since {v}")),
                        deprecation
                            .note
                            .as_deref()
                            .map_or(String::new(), |v| format!(" ({v})"))
                    );
                }
                let _ = writeln!(body, "{}", symbol.signature.text);
                if options.include_forgotten {
                    for reference in &symbol.signature.references {
                        if let Some(id) = &reference.target
                            && !package_exports.contains(id)
                            && let Some(declaration) = surface.symbols.get(id)
                        {
                            let _ = writeln!(
                                body,
                                "// Unexported dependency {}\n{}",
                                declaration.path.join("::"),
                                declaration.signature.text
                            );
                        }
                    }
                }
            } else {
                let _ = writeln!(body, "// Re-export {}", export.target.path.join("::"));
            }
            body.push('\n');
        }
        let mut fence = "```".to_owned();
        while body.contains(&fence) {
            fence.push('`');
        }
        let _ = writeln!(
            report,
            "{fence}{}\n{}\n{fence}",
            package.language,
            body.trim_end()
        );
        if options.include_diagnostics {
            for diagnostic in package
                .diagnostics
                .iter()
                .filter(|diagnostic| options.messages.includes(diagnostic))
            {
                if diagnostic
                    .symbol
                    .as_ref()
                    .is_none_or(|id| included_ids.contains(id))
                {
                    let _ = writeln!(report, "\n- `{}` {}", diagnostic.code, diagnostic.message);
                }
            }
        }
    }
    report
}

pub fn review_report(path: &Path, report: &str, update: bool) -> Result<()> {
    if update {
        if let Some(parent) = path.parent().filter(|path| !path.as_os_str().is_empty()) {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, report).with_context(|| format!("write API report {}", path.display()))?;
    } else {
        match fs::read_to_string(path) {
            Ok(existing) if existing.replace("\r\n", "\n") == report => {}
            Ok(_) => bail!(
                "API report changed: {}. Review the generated report and use --update when approved.",
                path.display()
            ),
            Err(error) if error.kind() == ErrorKind::NotFound => bail!(
                "API report missing: {}. Generate it with --update.",
                path.display()
            ),
            Err(error) => {
                return Err(error).with_context(|| format!("read API report {}", path.display()));
            }
        }
    }
    Ok(())
}
