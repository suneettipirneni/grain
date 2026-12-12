//! Catalog utilities for the bookshop.

/// Count the characters in a {@link npm:@shop/catalog#Book | book} title.
pub fn title_length(title: &str) -> usize {
    title.chars().count()
}
