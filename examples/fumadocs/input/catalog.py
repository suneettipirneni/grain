"""Helpers for preparing catalog entries."""

def normalize_title(title: str) -> str:
    """Remove surrounding whitespace from a book title."""
    return title.strip()
