//! Inspect retained vector capacity without changing the model.
use grain_model::*;
use std::collections::BTreeMap;

#[derive(Default, serde::Serialize)]
struct Count {
    vectors: usize,
    elements: usize,
    spare_bytes: usize,
}
#[derive(Default)]
struct Stats(BTreeMap<&'static str, Count>);
impl Stats {
    fn vec<T>(&mut self, name: &'static str, values: &Vec<T>) {
        let entry = self.0.entry(name).or_default();
        entry.vectors += 1;
        entry.elements += values.len();
        entry.spare_bytes += (values.capacity() - values.len()) * size_of::<T>();
    }
    fn reference(&mut self, value: &Reference) {
        self.vec("reference.path", &value.path);
    }
    fn expression(&mut self, value: &TypeExpression) {
        self.vec("type.references", &value.references);
        for link in &value.references {
            self.reference(&link.reference);
        }
    }
    fn parameters(&mut self, values: &Vec<Parameter>) {
        self.vec("signature.parameters", values);
        for value in values {
            if let Some(value) = &value.r#type {
                self.expression(value);
            }
        }
    }
    fn signature(&mut self, value: &Signature) {
        self.vec("signature.references", &value.references);
        self.vec("signature.excerpt_references", &value.excerpt_references);
        for link in &value.references {
            self.reference(link);
        }
        for link in &value.excerpt_references {
            self.reference(&link.reference);
        }
        self.parameters(&value.parameters);
        self.vec("signature.generics", &value.generics);
        self.vec("signature.type_parameters", &value.type_parameters);
        self.vec("signature.constraints", &value.constraints);
        self.vec("signature.heritage", &value.heritage);
        for generic in &value.generics {
            self.vec("generic.bounds", &generic.bounds);
        }
        // parameters' expressions were visited above.
        for expression in value
            .result_type
            .iter()
            .chain(value.declared_type.iter())
            .chain(
                value
                    .generics
                    .iter()
                    .flat_map(|g| g.bounds.iter().chain(g.default.iter())),
            )
            .chain(&value.constraints)
            .chain(value.heritage.iter().map(|h| &h.r#type))
        {
            self.expression(expression);
        }
    }
    fn nodes(&mut self, values: &Vec<DocNode>) {
        self.vec("docs.nodes", values);
        for node in values {
            if let Some(reference) = &node.reference {
                self.reference(reference);
            }
            self.nodes(&node.children);
        }
    }
    fn docs(&mut self, value: &Documentation) {
        self.vec("docs.links", &value.links);
        self.vec("docs.sections", &value.sections);
        self.vec("docs.modifiers", &value.modifiers);
        self.nodes(&value.content);
        for link in &value.links {
            self.reference(&link.reference);
        }
        if let Some(reference) = &value.inherit {
            self.reference(reference);
        }
        if let Some(authored) = &value.authored {
            self.docs(authored);
        }
    }
    fn package(&mut self, value: &Package) {
        self.vec("package.symbols", &value.symbols);
        self.vec("package.exports", &value.exports);
        self.vec("package.diagnostics", &value.diagnostics);
        for symbol in &value.symbols {
            self.vec("symbol.path", &symbol.path);
            self.vec("symbol.relations", &symbol.relations);
            self.vec("symbol.inherited_members", &symbol.inherited_members);
            self.vec("symbol.events", &symbol.events);
            self.signature(&symbol.signature);
            self.docs(&symbol.documentation);
            for relation in &symbol.relations {
                self.reference(&relation.target);
            }
            for member in &symbol.inherited_members {
                self.reference(&member.target);
                if let Some(signature) = &member.signature {
                    self.signature(signature);
                }
            }
            for event in &symbol.events {
                if let Some(target) = &event.target {
                    self.reference(target);
                }
                self.parameters(&event.parameters);
            }
        }
        for export in &value.exports {
            self.vec("export.path", &export.path);
            self.reference(&export.target);
            if let Some(docs) = &export.documentation {
                self.docs(docs);
            }
        }
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut stats = Stats::default();
    for path in std::env::args().skip(1) {
        let bytes = std::fs::read(path)?;
        let model: ApiModel = serde_json::from_slice(&bytes)?;
        for package in &model.packages {
            stats.package(package);
        }
    }
    println!("{}", serde_json::to_string_pretty(&stats.0)?);
    Ok(())
}
