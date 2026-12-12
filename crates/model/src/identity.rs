use serde::{Deserialize, Serialize};

/// Registry identity is independent of the package manager used to install it.
impl TryFrom<String> for Ecosystem {
    type Error = &'static str;

    fn try_from(name: String) -> Result<Self, Self::Error> {
        if !name.starts_with(|character: char| character.is_ascii_lowercase())
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        {
            return Err("invalid ecosystem identifier");
        }
        Ok(match name.as_str() {
            "cargo" => Self::Cargo,
            "npm" => Self::Npm,
            "pypi" => Self::Pypi,
            _ => Self::Other(name),
        })
    }
}

impl From<Ecosystem> for String {
    fn from(ecosystem: Ecosystem) -> Self {
        ecosystem.prefix().to_owned()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub enum Ecosystem {
    Cargo,
    Npm,
    Pypi,
    Other(String),
}

impl Ecosystem {
    pub fn prefix(&self) -> &str {
        match self {
            Self::Cargo => "cargo",
            Self::Npm => "npm",
            Self::Pypi => "pypi",
            Self::Other(name) => name,
        }
    }

    pub fn normalize(&self, name: &str) -> String {
        if self != &Self::Pypi {
            return name.to_owned();
        }
        let mut normalized = String::new();
        for character in name.chars() {
            if matches!(character, '-' | '.' | '_') {
                if !normalized.ends_with('-') {
                    normalized.push('-');
                }
            } else {
                normalized.push(character.to_ascii_lowercase());
            }
        }
        normalized
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct PackageId {
    pub ecosystem: Ecosystem,
    pub name: String,
    pub version: String,
}

impl PackageId {
    pub fn new(ecosystem: Ecosystem, name: &str, version: impl Into<String>) -> Self {
        Self {
            name: ecosystem.normalize(name),
            ecosystem,
            version: version.into(),
        }
    }

    pub fn coordinate(&self) -> String {
        format!("{}:{}@{}", self.ecosystem.prefix(), self.name, self.version)
    }

    pub fn symbol_id(&self, path: &[String], kind: &str, disambiguator: Option<&str>) -> SymbolId {
        let path: Vec<_> = path.iter().map(|segment| escape(segment)).collect();
        let suffix = disambiguator
            .map(|value| format!("~{}", escape(value)))
            .unwrap_or_default();
        SymbolId(format!(
            "{}#{}:{}{suffix}",
            self.coordinate(),
            path.join("/"),
            escape(kind)
        ))
    }
}

fn escape(value: &str) -> String {
    let mut escaped = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.') {
            escaped.push(char::from(byte));
        } else {
            escaped.push_str(&format!("%{byte:02X}"));
        }
    }
    escaped
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SymbolId(pub String);

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct PackageSelector {
    /// Omitted for a dependency in the current package's ecosystem.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ecosystem: Option<Ecosystem>,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DependencyGraph {
    pub dependencies: Vec<Dependency>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Dependency {
    pub from: PackageId,
    pub alias: String,
    pub to: PackageId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
}
