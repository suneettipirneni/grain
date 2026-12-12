use serde::{Deserialize, Serialize};

use crate::{Parameter, Reference, Signature};

/// A public import path with optional ecosystem-specific selection conditions.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct EntryPoint {
    pub path: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<String>,
}

impl EntryPoint {
    /// A path-only selector can match multiple variants of the named entry.
    pub fn selects(&self, actual: Option<&Self>) -> bool {
        match actual {
            Some(actual) => {
                self.path == actual.path
                    && (self.conditions.is_empty()
                        || (self
                            .conditions
                            .iter()
                            .all(|condition| actual.conditions.contains(condition))
                            && actual
                                .conditions
                                .iter()
                                .all(|condition| self.conditions.contains(condition))))
            }
            None => self.path == "." && self.conditions.is_empty(),
        }
    }

    pub fn label(&self) -> String {
        if self.conditions.is_empty() {
            self.path.clone()
        } else {
            format!("{} ({})", self.path, self.conditions.join(", "))
        }
    }
}

/// A declaration as seen through a derived type. The target owns its identity and docs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InheritedMember {
    pub target: Reference,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<Signature>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    pub name: String,
    /// Declaration supplying the payload and its documentation, when available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Reference>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parameters: Vec<Parameter>,
}

/// The spelling of a default and its source, such as "source" or "documentation".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DefaultValue {
    pub text: String,
    pub origin: String,
}
