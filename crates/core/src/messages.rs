use std::collections::BTreeMap;

use grain_model::{ApiModel, Diagnostic, Severity};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct MessageSettings {
    pub compiler: Rules,
    pub extractor: Rules,
    pub documentation: Rules,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Rules {
    pub default: MessageRule,
    pub codes: BTreeMap<String, MessageRule>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct MessageRule {
    pub severity: Option<MessageLevel>,
    pub report: Option<bool>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MessageLevel {
    Off,
    Info,
    Warning,
    Error,
}

impl MessageSettings {
    pub fn apply(&self, model: &mut ApiModel) {
        for package in &mut model.packages {
            package.diagnostics.retain_mut(|diagnostic| {
                let (rule, fallback) = self.rules(&diagnostic.code);
                match rule.and_then(|rule| rule.severity).or(fallback.severity) {
                    Some(MessageLevel::Off) => return false,
                    Some(MessageLevel::Info) => diagnostic.severity = Severity::Info,
                    Some(MessageLevel::Warning) => diagnostic.severity = Severity::Warning,
                    Some(MessageLevel::Error) => diagnostic.severity = Severity::Error,
                    None => {}
                }
                true
            });
        }
    }

    pub(crate) fn includes(&self, diagnostic: &Diagnostic) -> bool {
        let (rule, fallback) = self.rules(&diagnostic.code);
        !matches!(
            rule.and_then(|rule| rule.severity).or(fallback.severity),
            Some(MessageLevel::Off)
        ) && rule
            .and_then(|rule| rule.report)
            .or(fallback.report)
            .unwrap_or(true)
    }

    fn rules(&self, code: &str) -> (Option<&MessageRule>, &MessageRule) {
        let category = if code
            .strip_prefix("ts")
            .is_some_and(|tail| tail.starts_with(|character: char| character.is_ascii_digit()))
            || code.starts_with("grain-rustdoc-")
        {
            &self.compiler
        } else if code.starts_with("grain-doc-")
            || matches!(
                code,
                "grain-link-unresolved-link"
                    | "grain-link-unresolved-inherit-doc"
                    | "grain-link-unresolved-inherit-doc-base"
                    | "grain-link-cyclic-inherit-doc"
            )
        {
            &self.documentation
        } else {
            &self.extractor
        };
        (category.codes.get(code), &category.default)
    }
}
