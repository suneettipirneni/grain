use serde::{Deserialize, Serialize};

use crate::{Reference, SymbolId};

/// A single type in a signature, with targets for the names used in its source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TypeExpression {
    pub text: String,
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub references: Vec<TypeReference>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct TypeReference {
    /// The name as written in this type, including an alias or qualification.
    pub spelling: String,
    /// Half-open UTF-8 byte range within the expression text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<[usize; 2]>,
    pub reference: Reference,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GenericParameter {
    pub name: String,
    pub kind: String,
    pub declaration: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binding: Option<SymbolId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bounds: Vec<TypeExpression>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<TypeExpression>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Heritage {
    pub kind: String,
    pub r#type: TypeExpression,
}
