mod writer;

use crate::{
    code::CodeRenderer,
    render::{Diagnostic, Renderer, escape},
};
use anyhow::{Context, Result, ensure};
use grain_content::{Content, Document, Frontmatter, Heading, relative_path, slug, url_path};
use grain_core::{LinkOptions, ReferenceResolver, parse_reference};
use grain_model::{ApiModel, DependencyGraph, PackageId, Reference, Release, SymbolId};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::PathBuf,
};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ApiSettings {
    pub minimum: Release,
    /// Default exact package coordinate for a guide's dependency context.
    pub package: Option<String>,
    /// Package-coordinate -> HTTP(S) URL template containing {path} and optionally {line}.
    pub source_urls: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiPublication {
    pub model: ApiModel,
    pub graph: DependencyGraph,
    pub link_options: LinkOptions,
}

#[derive(Clone, Serialize)]
pub(crate) struct ApiPage {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub package: String,
    pub route: String,
    pub url: String,
    pub overload: Option<u32>,
    #[serde(skip)]
    pub owner: Option<usize>,
    #[serde(skip)]
    pub symbol: Option<usize>,
}

pub(crate) struct ApiIndex<'a> {
    pub model: ApiModel,
    pub pages: BTreeMap<String, ApiPage>,
    pub routes: BTreeMap<SymbolId, String>,
    pub package_routes: BTreeMap<PackageId, String>,
    pub settings: &'a ApiSettings,
    pub base: &'a str,
    resolver: ReferenceResolver<'a>,
    symbols: BTreeMap<SymbolId, (usize, usize)>,
    children: BTreeMap<SymbolId, Vec<SymbolId>>,
}

fn segment(value: &str) -> String {
    let name = slug(value);
    let name = name.chars().take(60).collect::<String>();
    format!(
        "{}-{}",
        if name.is_empty() { "item" } else { &name },
        &grain_build::digest(value.as_bytes())[..16]
    )
}

impl<'a> ApiIndex<'a> {
    pub fn new(
        publication: &'a ApiPublication,
        settings: &'a ApiSettings,
        base: &'a str,
    ) -> Result<Self> {
        let resolver = ReferenceResolver::new(
            &publication.model,
            &publication.graph,
            &publication.link_options,
        )?;
        let model = grain_core::trim(&publication.model, settings.minimum, true);
        let mut index = Self {
            model,
            pages: BTreeMap::new(),
            routes: BTreeMap::new(),
            package_routes: BTreeMap::new(),
            settings,
            base,
            resolver,
            symbols: BTreeMap::new(),
            children: BTreeMap::new(),
        };
        index.add(ApiPage {
            id: "api:index".into(),
            title: "API reference".into(),
            kind: "index".into(),
            package: String::new(),
            route: "/api/".into(),
            url: String::new(),
            overload: None,
            owner: None,
            symbol: None,
        });
        for (p, package) in index.model.packages.iter().enumerate() {
            let coordinate = package.id.coordinate();
            let route = format!(
                "/api/{}/{}/",
                package.id.ecosystem.prefix(),
                segment(&format!("{}@{}", package.id.name, package.id.version))
            );
            let url = format!("{base}{}", route.trim_start_matches('/'));
            index.package_routes.insert(package.id.clone(), url.clone());
            let page = ApiPage {
                id: format!("api:package:{coordinate}"),
                title: package.id.name.clone(),
                kind: "package".into(),
                package: coordinate.clone(),
                route: route.clone(),
                url,
                overload: None,
                owner: Some(p),
                symbol: None,
            };
            index.pages.insert(page.id.clone(), page);
            for (s, symbol) in package.symbols.iter().enumerate() {
                index.symbols.insert(symbol.id.clone(), (p, s));
                if let Some(parent) = &symbol.parent {
                    index
                        .children
                        .entry(parent.clone())
                        .or_default()
                        .push(symbol.id.clone());
                }
                if symbol.path.is_empty() {
                    index
                        .routes
                        .insert(symbol.id.clone(), index.package_routes[&package.id].clone());
                    continue;
                }
                let public_path = package
                    .exports
                    .iter()
                    .find(|e| e.target.target.as_ref() == Some(&symbol.id))
                    .map(|e| {
                        e.path.join(if package.language == "rust" {
                            "::"
                        } else {
                            "."
                        })
                    });
                let title = public_path.filter(|s| !s.is_empty()).unwrap_or_else(|| {
                    symbol.path.join(if package.language == "rust" {
                        "::"
                    } else {
                        "."
                    })
                });
                let route = format!(
                    "{route}{}-{}/",
                    slug(&title).chars().take(60).collect::<String>(),
                    &grain_build::digest(symbol.id.0.as_bytes())[..16]
                );
                let url = format!("{base}{}", route.trim_start_matches('/'));
                index.routes.insert(symbol.id.clone(), url.clone());
                let page = ApiPage {
                    id: format!("api:symbol:{}", symbol.id.0),
                    title,
                    kind: symbol.kind.clone(),
                    package: coordinate.clone(),
                    route,
                    url,
                    overload: symbol.overload,
                    owner: Some(p),
                    symbol: Some(s),
                };
                index.pages.insert(page.id.clone(), page);
            }
        }
        if let Some(origin) = &settings.package {
            index.package(origin)?;
        }
        for (package, template) in &settings.source_urls {
            index.package(package)?;
            ensure!(
                template.contains("{path}"),
                "source URL for {package} must contain {{path}}"
            );
            let probe = template
                .replace("{path}", "source.rs")
                .replace("{line}", "1");
            ensure!(
                safe_http(&probe),
                "source URL for {package} must be HTTP(S)"
            );
        }
        Ok(index)
    }
    fn add(&mut self, mut page: ApiPage) {
        page.url = format!("{}{}", self.base, page.route.trim_start_matches('/'));
        self.pages.insert(page.id.clone(), page);
    }
    pub fn documents(&self) -> Vec<Document> {
        self.pages
            .values()
            .map(|page| {
                let mut text = page.title.clone();
                let mut description = String::new();
                if let (Some(p), Some(s)) = (page.owner, page.symbol) {
                    let symbol = &self.model.packages[p].symbols[s];
                    description = writer::summary(&symbol.documentation);
                    text = format!(
                        "{} {} {} {}",
                        page.title,
                        page.package,
                        symbol.signature.text,
                        symbol.documentation.markdown
                    );
                    for package in &self.model.packages {
                        for export in &package.exports {
                            if export.target.target.as_ref() == Some(&symbol.id) {
                                text.push(' ');
                                text.push_str(&export.path.join("."));
                            }
                        }
                    }
                }
                Document {
                    source: PathBuf::from(format!(
                        "_grain_api/{}.md",
                        page.route.trim_matches('/')
                    )),
                    id: page.id.clone(),
                    route: page.route.clone(),
                    title: page.title.clone(),
                    meta: Frontmatter {
                        description: Some(description),
                        order: 1000,
                        ..Default::default()
                    },
                    markdown: String::new(),
                    lines: Vec::new(),
                    headings: self.headings(page),
                    text,
                    dependencies: BTreeSet::from(["site:api".into()]),
                }
            })
            .collect()
    }
    pub fn headings(&self, page: &ApiPage) -> Vec<Heading> {
        let mut labels = Vec::new();
        if let (Some(p), Some(s)) = (page.owner, page.symbol) {
            let symbol = &self.model.packages[p].symbols[s];
            if !symbol.signature.text.is_empty() {
                labels.push("Signature");
            }
            if !symbol.signature.parameters.is_empty() {
                labels.push("Parameters");
            }
            if !symbol.signature.generics.is_empty() || !symbol.signature.type_parameters.is_empty()
            {
                labels.push("Type parameters");
            }
            if symbol.signature.result.is_some() || symbol.signature.result_type.is_some() {
                labels.push("Returns");
            }
            if !symbol.relations.is_empty() || !symbol.signature.heritage.is_empty() {
                labels.push("Relationships");
            }
            if !symbol.inherited_members.is_empty() {
                labels.push("Inherited members");
            }
            if !symbol.events.is_empty() {
                labels.push("Events");
            }
            if self
                .model
                .packages
                .iter()
                .flat_map(|p| &p.symbols)
                .any(|s| s.parent.as_ref() == Some(&symbol.id))
            {
                labels.push("Members");
            }
            if !symbol.documentation.content.is_empty() || !symbol.documentation.markdown.is_empty()
            {
                labels.push("Documentation");
            }
            labels.push("Export paths");
        } else if page.owner.is_some() {
            labels.extend(["Documentation", "Exports"]);
        } else {
            labels.push("Packages");
        }
        labels
            .into_iter()
            .map(|text| Heading {
                level: 2,
                id: format!("api-{}", slug(text)),
                text: text.into(),
                offset: 0,
            })
            .collect()
    }
    fn package(&self, coordinate: &str) -> Result<&PackageId> {
        self.model.packages.iter().find(|p|p.id.coordinate()==coordinate).map(|p|&p.id).with_context(||format!("unknown API package {coordinate}; use an exact ecosystem:name@version coordinate"))
    }
    pub fn resolve_guide(
        &self,
        doc: &Document,
        selector: &str,
        content: &Content,
    ) -> Result<(String, String)> {
        let mut reference = parse_reference(selector);
        ensure!(
            reference.url.is_none(),
            "API reference must select a declaration, not an external URL"
        );
        let origin = if let Some(coordinate) = doc
            .meta
            .package
            .as_deref()
            .or(self.settings.package.as_deref())
        {
            self.package(coordinate)?
        } else if let Some(selector) = &reference.package {
            let matches = self
                .model
                .packages
                .iter()
                .filter(|p| {
                    selector
                        .ecosystem
                        .as_ref()
                        .is_none_or(|e| e == &p.id.ecosystem)
                        && p.id.name == selector.name
                        && selector.version.as_ref().is_none_or(|v| v == &p.id.version)
                })
                .collect::<Vec<_>>();
            ensure!(
                matches.len() == 1,
                "API package selector is missing or ambiguous; specify ecosystem and version, or a guide package scope"
            );
            &matches[0].id
        } else {
            ensure!(
                self.model.packages.len() == 1,
                "unqualified API reference requires a guide package scope"
            );
            &self.model.packages[0].id
        };
        self.resolver.resolve(origin, &[], &mut reference)?;
        if let Some(url) = &reference.link_url {
            return Ok((
                self.destination(url, content, &doc.id)?,
                format!("api:override:{selector}"),
            ));
        }
        let target = reference
            .target
            .as_ref()
            .context("API reference has no declaration target")?;
        let url = self.routes.get(target).with_context(|| {
            format!(
                "API target {} is not published at this release level",
                target.0
            )
        })?;
        Ok((url.clone(), format!("api:symbol:{}", target.0)))
    }
    pub fn reference_url(
        &self,
        reference: &Reference,
        content: &Content,
        page: &ApiPage,
    ) -> Result<Option<String>> {
        if let Some(url) = &reference.link_url {
            return self.destination(url, content, &page.id).map(Some);
        }
        if let Some(url) = reference.target.as_ref().and_then(|id| self.routes.get(id)) {
            return Ok(Some(url.clone()));
        }
        if let Some(url) = &reference.url {
            return self.destination(url, content, &page.id).map(Some);
        }
        Ok(None)
    }
    fn destination(&self, url: &str, content: &Content, current_id: &str) -> Result<String> {
        if safe_http(url) || url.starts_with("mailto:") || url.starts_with("tel:") {
            return Ok(url.into());
        }
        ensure!(
            !url.contains(':') && !url.starts_with("//"),
            "unsupported documentation URL {url}"
        );
        let (path, fragment) = url.split_once('#').unwrap_or((url, ""));
        let path = percent_encoding::percent_decode_str(path).decode_utf8()?;
        let fragment = percent_encoding::percent_decode_str(fragment).decode_utf8()?;
        let source = relative_path(std::path::Path::new("index.md"), &path)?;
        let target = content.documents.iter().find(|d| {
            if path.is_empty() {
                d.id == current_id
            } else {
                d.source == source || d.route.trim_end_matches('/') == path.trim_end_matches('/')
            }
        });
        let target = target.with_context(|| {
            format!("documentation page {url} does not exist or is not published")
        })?;
        ensure!(
            fragment.is_empty() || target.headings.iter().any(|h| h.id == fragment),
            "heading #{fragment} does not exist in {path}"
        );
        Ok(format!(
            "{}{}{}",
            self.base,
            url_path(target.route.trim_start_matches('/')),
            if fragment.is_empty() {
                String::new()
            } else {
                format!("#{}", url_path(&fragment))
            }
        ))
    }
    pub fn render(
        &self,
        page: &ApiPage,
        content: &Content,
        renderer: &mut Renderer<'_>,
    ) -> (String, Vec<String>) {
        let mut writer = writer::Writer::new(self, page, content, &mut renderer.code);
        let body = writer.render();
        renderer.diagnostics.extend(writer.diagnostics);
        (body, writer.dependencies.into_iter().collect())
    }
    pub fn fingerprints(&self) -> Result<grain_build::Inputs> {
        let mut out = grain_build::Inputs::new();
        for package in &self.model.packages {
            for symbol in &package.symbols {
                out.insert(
                    format!("api:symbol:{}", symbol.id.0),
                    crate::incremental::fingerprint(symbol)?,
                );
            }
        }
        Ok(out)
    }
    pub fn page_inputs(&self, id: &str, fingerprints: &grain_build::Inputs) -> grain_build::Inputs {
        let Some(page) = self.pages.get(id) else {
            return grain_build::Inputs::new();
        };
        let mut inputs = grain_build::Inputs::new();
        if let Some(owner) = page.owner {
            let package = &self.model.packages[owner];
            if let Some(index) = page.symbol {
                let symbol = &package.symbols[index];
                for item in self
                    .model
                    .packages
                    .iter()
                    .flat_map(|p| &p.symbols)
                    .filter(|s| s.id == symbol.id || s.parent.as_ref() == Some(&symbol.id))
                {
                    let id = format!("api:symbol:{}", item.id.0);
                    inputs.insert(id.clone(), fingerprints[&id].clone());
                }
            } else {
                inputs.insert(
                    "api:package".into(),
                    crate::incremental::fingerprint(package).expect("serializable model"),
                );
            }
        }
        inputs
    }
    pub fn context(&self, id: &str) -> Option<&ApiPage> {
        self.pages.get(id)
    }

    pub fn top_level(&self, page: &ApiPage) -> bool {
        let Some((p, s)) = page.owner.zip(page.symbol) else {
            return true;
        };
        let symbol = &self.model.packages[p].symbols[s];
        !grain_core::is_generic_binding(&symbol.kind)
            && symbol
                .parent
                .as_ref()
                .and_then(|id| self.symbols.get(id))
                .is_none_or(|(p, s)| self.model.packages[*p].symbols[*s].path.is_empty())
    }

    pub fn local_navigation(&self, page: &ApiPage) -> Vec<&ApiPage> {
        let Some((p, s)) = page.owner.zip(page.symbol) else {
            return Vec::new();
        };
        let symbol = &self.model.packages[p].symbols[s];
        let mut result = Vec::new();
        let mut seen = BTreeSet::new();
        let mut parent = symbol.parent.as_ref();
        while let Some(id) = parent {
            if !seen.insert(id) {
                break;
            }
            if let Some(page) = self.pages.get(&format!("api:symbol:{}", id.0)) {
                result.push(page);
            }
            parent = self
                .symbols
                .get(id)
                .and_then(|(p, s)| self.model.packages[*p].symbols[*s].parent.as_ref());
        }
        result.reverse();
        for id in self.children.get(&symbol.id).into_iter().flatten().take(40) {
            if let Some(page) = self.pages.get(&format!("api:symbol:{}", id.0))
                && !grain_core::is_generic_binding(&page.kind)
            {
                result.push(page);
            }
        }
        result
    }
}

impl ApiPage {
    pub fn label(&self) -> String {
        self.overload
            .map(|n| format!("{} · overload {n}", self.title))
            .unwrap_or_else(|| self.title.clone())
    }
}

pub(crate) fn safe_http(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && url::Url::parse(url).is_ok_and(|u| {
            u.host_str().is_some() && u.username().is_empty() && u.password().is_none()
        })
}
