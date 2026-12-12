use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::{
    DefaultValue, Documentation, Event, GenericParameter, Heritage, InheritedMember, Reference,
    SymbolId, TypeExpression,
};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Release {
    Internal,
    Alpha,
    Beta,
    #[default]
    Public,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Visibility {
    Private,
    Package,
    Protected,
    #[default]
    Public,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Source {
    pub file: String,
    pub start: [u64; 2],
    pub end: [u64; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Signature {
    pub text: String,
    /// Compiler-resolved occurrences positioned within the complete excerpt.
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub excerpt_references: Vec<crate::TypeReference>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parameters: Vec<Parameter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub type_parameters: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub generics: Vec<GenericParameter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<TypeExpression>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub heritage: Vec<Heritage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_type: Option<TypeExpression>,
    /// A type alias's right hand side, a field's type, or a similar declaration type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub declared_type: Option<TypeExpression>,
    #[serde(
        default,
        skip_serializing_if = "Vec::is_empty",
        deserialize_with = "crate::collections::compact_vec"
    )]
    pub references: Vec<Reference>,
}

impl Signature {
    pub fn all_references(&self) -> impl Iterator<Item = &Reference> {
        self.references
            .iter()
            .chain(self.excerpt_references.iter().map(|link| &link.reference))
            .chain(
                self.types().flat_map(|expression| {
                    expression.references.iter().map(|link| &link.reference)
                }),
            )
    }

    pub fn types(&self) -> impl Iterator<Item = &TypeExpression> {
        self.result_type
            .iter()
            .chain(self.declared_type.iter())
            .chain(
                self.parameters
                    .iter()
                    .filter_map(|parameter| parameter.r#type.as_ref()),
            )
            .chain(
                self.generics
                    .iter()
                    .flat_map(|parameter| parameter.bounds.iter().chain(parameter.default.iter())),
            )
            .chain(&self.constraints)
            .chain(self.heritage.iter().map(|edge| &edge.r#type))
    }

    pub fn contextual_references_mut(&mut self) -> impl Iterator<Item = &mut Reference> {
        self.reference_sets_mut(false)
    }

    fn reference_sets_mut(
        &mut self,
        include_declaration_wide: bool,
    ) -> impl Iterator<Item = &mut Reference> {
        self.result_type
            .iter_mut()
            .chain(self.declared_type.iter_mut())
            .chain(
                self.parameters
                    .iter_mut()
                    .filter_map(|parameter| parameter.r#type.as_mut()),
            )
            .chain(self.generics.iter_mut().flat_map(|parameter| {
                parameter
                    .bounds
                    .iter_mut()
                    .chain(parameter.default.iter_mut())
            }))
            .chain(&mut self.constraints)
            .chain(self.heritage.iter_mut().map(|edge| &mut edge.r#type))
            .flat_map(|expression| {
                expression
                    .references
                    .iter_mut()
                    .map(|link| &mut link.reference)
            })
            .chain(
                self.excerpt_references
                    .iter_mut()
                    .map(|link| &mut link.reference),
            )
            .chain(
                self.references
                    .iter_mut()
                    .filter(move |_| include_declaration_wide),
            )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Parameter {
    pub name: String,
    pub type_text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#type: Option<TypeExpression>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<DefaultValue>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub optional: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub variadic: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Deprecation {
    pub since: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Relation {
    pub kind: String,
    pub target: Reference,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Symbol {
    pub id: SymbolId,
    pub name: String,
    /// A kind such as function, trait, type-alias, method, or enum-member.
    /// Extractors can provide additional kind names.
    pub kind: String,
    pub path: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<SymbolId>,
    pub visibility: Visibility,
    pub release: Release,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overload: Option<u32>,
    pub signature: Signature,
    pub documentation: Documentation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deprecation: Option<Deprecation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub relations: Vec<Relation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inherited_members: Vec<InheritedMember>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<Event>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub extensions: BTreeMap<String, serde_json::Value>,
}

impl Symbol {
    pub fn associated_references(&self) -> impl Iterator<Item = &Reference> {
        self.inherited_members
            .iter()
            .flat_map(|member| {
                std::iter::once(&member.target)
                    .chain(member.signature.iter().flat_map(Signature::all_references))
            })
            .chain(self.events.iter().flat_map(|event| {
                event.target.iter().chain(
                    event
                        .parameters
                        .iter()
                        .filter_map(|parameter| parameter.r#type.as_ref())
                        .flat_map(|expression| {
                            expression.references.iter().map(|link| &link.reference)
                        }),
                )
            }))
    }

    pub fn associated_references_mut(&mut self) -> impl Iterator<Item = &mut Reference> {
        self.inherited_members
            .iter_mut()
            .flat_map(|member| {
                std::iter::once(&mut member.target).chain(
                    member
                        .signature
                        .iter_mut()
                        .flat_map(|signature| signature.reference_sets_mut(true)),
                )
            })
            .chain(self.events.iter_mut().flat_map(|event| {
                event.target.iter_mut().chain(
                    event
                        .parameters
                        .iter_mut()
                        .filter_map(|parameter| parameter.r#type.as_mut())
                        .flat_map(|expression| {
                            expression
                                .references
                                .iter_mut()
                                .map(|link| &mut link.reference)
                        }),
                )
            }))
    }
}
