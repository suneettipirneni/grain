use anyhow::{Result, bail, ensure};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use std::path::{Component, Path, PathBuf};

pub fn slash(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub fn relative_path(origin: &Path, destination: &str) -> Result<PathBuf> {
    ensure!(
        !destination.contains('\\') && !destination.contains('\0'),
        "invalid path {destination}"
    );
    let path = if destination.starts_with('/') {
        PathBuf::from(destination.trim_start_matches('/'))
    } else {
        origin.parent().unwrap_or(Path::new("")).join(destination)
    };
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::Normal(value) => result.push(value),
            Component::CurDir => {}
            Component::ParentDir => ensure!(
                result.pop(),
                "path escapes the content directory: {destination}"
            ),
            _ => bail!("invalid content path: {destination}"),
        }
    }
    Ok(result)
}

pub fn slug(text: &str) -> String {
    let mut result = String::new();
    for c in text.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() || c == '_' {
            result.push(c);
        } else if (c.is_whitespace() || c == '-') && !result.is_empty() && !result.ends_with('-') {
            result.push('-');
        }
    }
    result.trim_end_matches('-').to_owned()
}

pub fn route(source: &Path, custom: Option<&str>) -> Result<String> {
    let default = slash(&source.with_extension(""));
    let raw = custom.unwrap_or(&default).trim_matches('/');
    ensure!(
        !raw.contains(['?', '#', '\\', '%']) && !raw.chars().any(char::is_control),
        "invalid slug: {raw}"
    );
    let mut segments: Vec<String> = Vec::new();
    for part in raw.split('/') {
        if part.is_empty() && raw.is_empty() {
            continue;
        }
        ensure!(
            !part.is_empty() && part != "." && part != "..",
            "invalid slug: {raw}"
        );
        let value = slug(part);
        ensure!(!value.is_empty(), "empty route segment in {raw}");
        segments.push(value);
    }
    if custom.is_none() && segments.last().is_some_and(|v| v == "index") {
        segments.pop();
    }
    ensure!(
        !segments
            .first()
            .is_some_and(|v| v == "_grain" || v == "404"),
        "reserved route: {raw}"
    );
    Ok(if segments.is_empty() {
        "/".into()
    } else {
        format!("/{}/", segments.join("/"))
    })
}

pub fn url_path(path: &str) -> String {
    const SEGMENT: &percent_encoding::AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    path.split('/')
        .map(|part| utf8_percent_encode(part, SEGMENT).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

pub fn base_path(value: &str) -> Result<String> {
    let value = value.trim_matches('/');
    if value.is_empty() {
        return Ok("/".into());
    }
    ensure!(
        value.split('/').all(|p| !p.is_empty()
            && p != "."
            && p != ".."
            && p.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_".contains(c))),
        "base must be a URL path such as /docs/"
    );
    Ok(format!("/{value}/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn routes_and_paths_are_bounded() {
        assert_eq!(
            route(Path::new("Guides/Café.md"), None).unwrap(),
            "/guides/café/"
        );
        assert_eq!(route(Path::new("guide/index.md"), None).unwrap(), "/guide/");
        assert!(route(Path::new("page.md"), Some("../escape")).is_err());
        assert!(relative_path(Path::new("index.md"), "../secret").is_err());
        assert_eq!(
            relative_path(Path::new("guide/start.md"), "../image.svg").unwrap(),
            Path::new("image.svg")
        );
    }
}
