mod identity;

use std::collections::BTreeMap;

use grain_core::parse_docs_for_language;

use crate::{accessors, docs, release::ReleasePlan};
use grain_model::{
    Deprecation, Diagnostic, Event, Export, GenericParameter, Heritage, InheritedMember, Package,
    PackageId, Parameter, Reference, Relation, Signature, Source, Symbol, TypeExpression,
    TypeReference, Visibility,
};
use serde::Deserialize;

pub(super) use identity::Identity;
use identity::identities;

#[derive(Deserialize)]
pub(super) struct CompilerOutput {
    #[serde(default)]
    pub(super) input_paths: Vec<std::path::PathBuf>,
    #[serde(default)]
    pub(super) input_discovery_error: Option<String>,
    #[serde(default)]
    entry_points: Vec<Option<grain_model::EntryPoint>>,
    pub(super) nodes: Vec<Node>,
    pub(super) package_documentation: String,
    pub(super) doc_config: BTreeMap<String, docs::TagRule>,
    pub(super) exports: Vec<CompilerExport>,
    pub(super) diagnostics: Vec<Diagnostic>,
}

#[derive(Deserialize)]
pub(super) struct Node {
    pub(super) name: String,
    pub(super) kind: String,
    pub(super) parent: Option<usize>,
    pub(super) source: Source,
    pub(super) visibility: Visibility,
    #[serde(default)]
    pub(super) is_static: bool,
    pub(super) binding: Option<usize>,
    pub(super) signature: Signature,
    #[serde(default)]
    signature_types: CompilerSignatureTypes,
    pub(super) markdown: String,
    pub(super) references: Vec<CompilerReference>,
    #[serde(default)]
    merged_with: Vec<usize>,
    #[serde(default)]
    events: Vec<CompilerEvent>,
    #[serde(default)]
    inherited_members: Vec<CompilerInheritedMember>,
    pub(super) template: Option<crate::rollup::Template>,
}

#[derive(Deserialize)]
struct CompilerEvent {
    name: String,
    target: Option<CompilerReference>,
    parameters: Vec<Parameter>,
    parameter_types: Vec<CompilerType>,
}

#[derive(Deserialize)]
struct CompilerInheritedMember {
    target: CompilerReference,
    signature: Signature,
    signature_types: CompilerSignatureTypes,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct CompilerSignatureTypes {
    excerpt: Option<CompilerType>,
    parameters: Vec<Option<CompilerType>>,
    result: Option<CompilerType>,
    declared: Option<CompilerType>,
    generics: Vec<CompilerGeneric>,
    heritage: Vec<CompilerHeritage>,
}

#[derive(Deserialize)]
struct CompilerGeneric {
    name: String,
    declaration: String,
    binding: Option<usize>,
    bounds: Vec<CompilerType>,
    default: Option<CompilerType>,
}

#[derive(Deserialize)]
struct CompilerHeritage {
    kind: String,
    r#type: CompilerType,
}

#[derive(Deserialize)]
struct CompilerType {
    text: String,
    references: Vec<CompilerTypeReference>,
}

#[derive(Deserialize)]
struct CompilerTypeReference {
    spelling: String,
    span: Option<[usize; 2]>,
    reference: CompilerReference,
}

#[derive(Deserialize)]
pub(super) struct CompilerExport {
    pub(super) entry_point: Option<grain_model::EntryPoint>,
    pub(super) path: Vec<String>,
    pub(super) reference: CompilerReference,
    #[serde(default)]
    pub(super) type_only: bool,
    pub(super) binding: Option<crate::rollup::External>,
    pub(super) namespace: Option<Vec<crate::rollup::NamespaceMember>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(super) enum CompilerReference {
    Local { local: usize },
    External(Box<Reference>),
}

pub(super) fn convert(package: PackageId, output: CompilerOutput) -> Package {
    let _timing = grain_core::profile::phase("ts.convert");
    let identities = identities(&package, &output.nodes);

    let reference = |value: &CompilerReference| match value {
        CompilerReference::Local { local } => Reference {
            path: identities[*local].path.clone(),
            kind: Some(output.nodes[*local].kind.clone()),
            overload: identities[*local].overload,
            target: Some(identities[*local].id.clone()),
            absolute: true,
            ..Reference::default()
        },
        CompilerReference::External(reference) => reference.as_ref().clone(),
    };

    let expression = |entry: &CompilerType| TypeExpression {
        text: entry.text.clone(),
        references: entry
            .references
            .iter()
            .map(|link| TypeReference {
                spelling: link.spelling.clone(),
                span: link.span,
                reference: reference(&link.reference),
            })
            .collect(),
    };
    let plan = ReleasePlan::from(&output);
    let mut diagnostics = output.diagnostics.clone();
    let mut symbols = Vec::new();
    for (index, node) in output.nodes.iter().enumerate() {
        let identity = &identities[index];
        let docs = parse_docs_for_language(&node.markdown, "typescript", &[]);
        plan.check(index, node, &docs, &identity.id, &mut diagnostics);
        docs::check(
            &docs,
            &output.doc_config,
            &identity.id,
            Some(&node.source),
            &mut diagnostics,
        );
        let release = plan.effective[index];
        let mut signature = signature_with_types(
            node.signature.clone(),
            &node.signature_types,
            &expression,
            &identities,
        );
        signature.references = node.references.iter().map(reference).collect();
        let events: Vec<_> = node
            .events
            .iter()
            .map(|event| {
                let mut parameters = event.parameters.clone();
                for (parameter, native) in parameters.iter_mut().zip(&event.parameter_types) {
                    parameter.r#type = Some(expression(native));
                }
                Event {
                    name: event.name.clone(),
                    target: event.target.as_ref().map(reference),
                    parameters,
                }
            })
            .collect();
        let inherited_members = node
            .inherited_members
            .iter()
            .map(|member| InheritedMember {
                target: reference(&member.target),
                signature: Some(signature_with_types(
                    member.signature.clone(),
                    &member.signature_types,
                    &expression,
                    &identities,
                )),
            })
            .collect();
        symbols.push(Symbol {
            inherited_members,
            events: events.clone(),
            id: identity.id.clone(),
            name: node.name.clone(),
            kind: node.kind.clone(),
            path: identity.path.clone(),
            parent: node.parent.map(|parent| identities[parent].id.clone()),
            visibility: node.visibility,
            release,
            hidden: false,
            overload: identity.overload,
            signature,
            documentation: docs.documentation,
            source: Some(node.source.clone()),
            deprecation: docs.deprecated.map(|note| Deprecation {
                since: None,
                note: Some(note),
            }),
            relations: node
                .merged_with
                .iter()
                .map(|&local| ("merged-declaration", local))
                .map(|(kind, local)| Relation {
                    kind: kind.to_owned(),
                    target: reference(&CompilerReference::Local { local }),
                })
                .chain(events.into_iter().filter_map(|event| {
                    Some(Relation {
                        kind: "emits".to_owned(),
                        target: event.target?,
                    })
                }))
                .collect(),
            extensions: BTreeMap::new(),
        });
    }
    let entry = package.symbol_id(&[], "module", None);
    symbols.push(Symbol {
        inherited_members: Vec::new(),
        events: Vec::new(),
        id: entry.clone(),
        name: package.name.clone(),
        kind: "module".to_owned(),
        path: Vec::new(),
        parent: None,
        visibility: Visibility::Public,
        release: Default::default(),
        hidden: false,
        overload: None,
        signature: Signature {
            text: format!("package {}", package.name),
            ..Signature::default()
        },
        documentation: parse_docs_for_language(&output.package_documentation, "typescript", &[])
            .documentation,
        source: None,
        deprecation: None,
        relations: Vec::new(),
        extensions: BTreeMap::new(),
    });
    let mut exports: Vec<_> = output
        .exports
        .into_iter()
        .map(|export| Export {
            entry_point: export.entry_point,
            path: export.path,
            target: reference(&export.reference),
            type_only: export.type_only,
            glob: false,
            generated: false,
            release: None,
            documentation: None,
        })
        .collect();
    plan.check_package(&output.package_documentation, &entry, &mut diagnostics);
    docs::check(
        &parse_docs_for_language(&output.package_documentation, "typescript", &[]),
        &output.doc_config,
        &entry,
        None,
        &mut diagnostics,
    );
    let root = Export {
        entry_point: None,
        path: Vec::new(),
        target: Reference {
            kind: Some("module".to_owned()),
            target: Some(entry.clone()),
            absolute: true,
            ..Reference::default()
        },
        type_only: false,
        glob: false,
        generated: false,
        release: None,
        documentation: None,
    };
    exports.extend(output.entry_points.into_iter().map(|entry_point| Export {
        entry_point,
        ..root.clone()
    }));
    let mut result = Package {
        id: package,
        language: "typescript".to_owned(),
        symbols,
        exports,
        diagnostics,
        extensions: if output.doc_config.is_empty() {
            BTreeMap::new()
        } else {
            BTreeMap::from([(
                "tsdoc".to_owned(),
                serde_json::json!({ "tags": output.doc_config }),
            )])
        },
    };
    accessors::collapse(&mut result, &output.nodes, &identities);
    result
}

fn signature_with_types(
    mut signature: Signature,
    native: &CompilerSignatureTypes,
    expression: &impl Fn(&CompilerType) -> TypeExpression,
    identities: &[Identity],
) -> Signature {
    if let Some(excerpt) = &native.excerpt {
        signature.excerpt_references = expression(excerpt).references;
    }
    signature.result_type = native.result.as_ref().map(expression);
    signature.declared_type = native.declared.as_ref().map(expression);
    signature.generics = native
        .generics
        .iter()
        .map(|parameter| GenericParameter {
            name: parameter.name.clone(),
            kind: "type".to_owned(),
            declaration: parameter.declaration.clone(),
            binding: parameter.binding.map(|local| identities[local].id.clone()),
            bounds: parameter.bounds.iter().map(expression).collect(),
            default: parameter.default.as_ref().map(expression),
        })
        .collect();
    signature.heritage = native
        .heritage
        .iter()
        .map(|edge| Heritage {
            kind: edge.kind.clone(),
            r#type: expression(&edge.r#type),
        })
        .collect();
    for (parameter, native) in signature.parameters.iter_mut().zip(&native.parameters) {
        parameter.r#type = native.as_ref().map(expression);
    }
    signature
}
