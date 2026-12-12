use grain_model::{Ecosystem, PackageSelector, Reference};

pub fn parse_reference(raw: &str) -> Reference {
    let raw = raw.trim().trim_matches('`');
    if raw.starts_with("https://") || raw.starts_with("http://") || raw.starts_with("mailto:") {
        return Reference {
            url: Some(raw.to_owned()),
            ..Reference::default()
        };
    }
    let (ecosystem, raw) = [
        ("cargo:", Ecosystem::Cargo),
        ("npm:", Ecosystem::Npm),
        ("pnpm:", Ecosystem::Npm),
        ("uv:", Ecosystem::Pypi),
        ("pypi:", Ecosystem::Pypi),
    ]
    .into_iter()
    .find_map(|(prefix, ecosystem)| raw.strip_prefix(prefix).map(|raw| (Some(ecosystem), raw)))
    .or_else(|| {
        let (prefix, value) = raw.split_once(':')?;
        if value.starts_with(':') || !value.contains('#') {
            return None;
        }
        Some((Some(Ecosystem::try_from(prefix.to_owned()).ok()?), value))
    })
    .unwrap_or((None, raw));

    let (package, path) = match raw.split_once('#') {
        Some((package, path)) if !package.is_empty() => (Some(package), path),
        None if ecosystem.is_some() => (Some(raw), ""),
        _ => (None, raw),
    };
    let package = package.map(|name| {
        let (name, version) = name
            .rsplit_once('@')
            .filter(|(name, version)| !name.is_empty() && !version.is_empty())
            .map_or((name, None), |(name, version)| {
                (name, Some(version.to_owned()))
            });
        PackageSelector {
            ecosystem,
            name: name.to_owned(),
            version,
        }
    });
    let absolute = package.is_some() || path.starts_with("crate::") || path.starts_with("::");
    let path = path.trim_start_matches("crate::").trim_start_matches("::");
    let mut kind = None;
    let mut overload = None;
    let mut segments = Vec::new();
    // Periods inside quoted or parenthesized TSDoc members belong to the member.
    let mut segment = String::new();
    let mut depth = 0usize;
    let mut quoted = false;
    let rust = path.contains("::");
    for character in path
        .chars()
        .chain(std::iter::once(if rust { ':' } else { '.' }))
    {
        match character {
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => depth = depth.saturating_sub(1),
            _ => {}
        }
        let separator = if rust { ':' } else { '.' };
        if character == separator && !quoted && depth == 0 {
            if !segment.is_empty() {
                segments.push(std::mem::take(&mut segment));
            }
        } else {
            segment.push(character);
        }
    }
    if !segment.is_empty() {
        segments.push(segment);
    }
    for (index, segment) in segments.iter_mut().enumerate() {
        let value = segment.trim();
        if let Some((name, selector)) = value
            .strip_prefix('(')
            .and_then(|value| value.strip_suffix(')'))
            .and_then(|value| value.rsplit_once(':'))
        {
            if let Ok(index) = selector.parse() {
                overload = Some(index);
            } else {
                kind = Some(selector.to_owned());
            }
            *segment = name.trim_matches('"').to_owned();
        } else {
            *segment = value.trim_end_matches("()").trim_matches('"').to_owned();
            if index == 0
                && let Some((selector, name)) = segment.split_once('@')
            {
                kind = Some(selector.to_owned());
                *segment = name.to_owned();
            }
        }
    }
    Reference {
        package,
        path: segments,
        kind,
        overload,
        absolute,
        ..Reference::default()
    }
}
