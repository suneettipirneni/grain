use grain_model::{Ecosystem, PackageSelector, Reference};

/// Bindings live on their owner and are never independent package exports.
pub fn is_generic_binding(kind: &str) -> bool {
    matches!(
        kind,
        "type-parameter" | "lifetime-parameter" | "const-parameter"
    )
}

/// Reserved Rust lifetimes have no declaration in the surrounding scope.
pub fn rust_builtin_lifetime(name: &str) -> Option<Reference> {
    let url = match name {
        "'static" => {
            "https://doc.rust-lang.org/book/ch10-03-lifetime-syntax.html#the-static-lifetime"
        }
        "'_" => {
            "https://doc.rust-lang.org/reference/lifetime-elision.html#lifetime-elision-in-functions"
        }
        _ => return None,
    };
    Some(Reference {
        package: Some(PackageSelector {
            ecosystem: Some(Ecosystem::Cargo),
            name: "core".to_owned(),
            version: None,
        }),
        path: vec![name.to_owned()],
        kind: Some("builtin".to_owned()),
        url: Some(url.to_owned()),
        absolute: true,
        ..Reference::default()
    })
}
