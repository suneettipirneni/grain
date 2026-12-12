use grain_core::{LinkOptions, ReferenceResolver, parse_excerpt, symbols_in_excerpt};
use grain_model::{ApiModel, DependencyGraph};
use serde::Deserialize;

#[derive(Deserialize)]
struct Case {
    language: String,
    text: String,
    names: Vec<String>,
}

#[test]
fn paths_match_shared_examples_and_utf8_spans() {
    let cases: Vec<Case> =
        serde_json::from_str(include_str!("../../../fixtures/excerpts/paths.json")).unwrap();
    for case in cases {
        let expression = parse_excerpt(&case.text, &case.language);
        assert_eq!(
            expression
                .references
                .iter()
                .map(|r| &r.spelling)
                .collect::<Vec<_>>(),
            case.names.iter().collect::<Vec<_>>()
        );
        for token in expression.references {
            let [start, end] = token.span.unwrap();
            assert_eq!(&case.text[start..end], token.spelling);
        }
    }
}

#[test]
fn extracts_only_resolved_ids_and_deduplicates_repeated_mentions() {
    let model: ApiModel =
        serde_json::from_str(include_str!("../../../examples/fumadocs/catalog.api.json")).unwrap();
    let origin = &model
        .packages
        .iter()
        .find(|p| p.id.name == "@example/catalog")
        .unwrap()
        .id;
    let graph = DependencyGraph::default();
    let options = LinkOptions::default();
    let resolver = ReferenceResolver::new(&model, &graph, &options).unwrap();
    let excerpt = resolver.resolve_excerpt(origin, &[], "Book, Book, Book.title, Missing");
    let ids = symbols_in_excerpt(&excerpt).collect::<Vec<_>>();
    assert_eq!(ids.len(), 2);
    assert_eq!(excerpt.references.len(), 3);
}
