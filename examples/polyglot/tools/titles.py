def normalize_title(title: str) -> str:
    """Trim whitespace before measuring with {@link cargo:shop-core@1.0.0#title_length}."""
    return title.strip()
