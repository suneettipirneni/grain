use super::{ApiIndex, ApiPage, CodeRenderer, Diagnostic, escape, safe_http};
use grain_content::{Content, slug, url_path};
use grain_model::{DocNode, Documentation, Reference, Signature, TypeExpression, TypeReference};
use std::collections::BTreeSet;

pub(super) struct Writer<'a, 'b, 'c> {
    index: &'a ApiIndex<'b>,
    page: &'a ApiPage,
    content: &'a Content,
    code: &'c mut CodeRenderer,
    pub diagnostics: Vec<Diagnostic>,
    pub dependencies: BTreeSet<String>,
}
impl<'a, 'b, 'c> Writer<'a, 'b, 'c> {
    pub fn new(
        index: &'a ApiIndex<'b>,
        page: &'a ApiPage,
        content: &'a Content,
        code: &'c mut CodeRenderer,
    ) -> Self {
        Self {
            index,
            page,
            content,
            code,
            diagnostics: Vec::new(),
            dependencies: BTreeSet::new(),
        }
    }
    pub fn render(&mut self) -> String {
        let Some(owner) = self.page.owner else {
            return format!(
                "{}<ul class=\"api-list\">{}</ul>",
                heading("Packages"),
                self.index
                    .model
                    .packages
                    .iter()
                    .map(|p| format!(
                        "<li><a href=\"{}\">{}</a><span>{} · {}</span></li>",
                        escape(&self.index.package_routes[&p.id]),
                        escape(&p.id.name),
                        escape(&p.language),
                        escape(&p.id.version)
                    ))
                    .collect::<String>()
            );
        };
        let package = &self.index.model.packages[owner];
        let Some(symbol) = self.page.symbol.map(|s| &package.symbols[s]) else {
            let mut html = format!(
                "<p class=\"api-package-summary\">{} · version {}</p>{}",
                escape(&package.language),
                escape(&package.id.version),
                heading("Documentation")
            );
            for root in package.symbols.iter().filter(|s| s.path.is_empty()) {
                html.push_str(&self.documentation(&root.documentation));
            }
            html.push_str(&heading("Exports"));
            html.push_str("<ul class=\"api-list\">");
            for export in &package.exports {
                if export.path.is_empty() {
                    continue;
                }
                let label = export.path.join(if package.language == "rust" {
                    "::"
                } else {
                    "."
                });
                if let Some(url) = export
                    .target
                    .target
                    .as_ref()
                    .and_then(|id| self.index.routes.get(id))
                {
                    let symbol = export
                        .target
                        .target
                        .as_ref()
                        .and_then(|id| package.symbols.iter().find(|s| &s.id == id));
                    let details = symbol
                        .map(|s| {
                            format!(
                                "{}{}",
                                s.kind,
                                s.overload
                                    .map(|n| format!(" · overload {n}"))
                                    .unwrap_or_default()
                            )
                        })
                        .unwrap_or_else(|| "re-export".into());
                    let entry = export
                        .entry_point
                        .as_ref()
                        .map(|e| format!(" · {}", e.label()))
                        .unwrap_or_default();
                    html.push_str(&format!(
                        "<li><a href=\"{}\">{}</a><span>{}{}</span></li>",
                        escape(url),
                        escape(&label),
                        escape(&details),
                        escape(&entry)
                    ));
                }
            }
            html.push_str("</ul>");
            return html;
        };
        let language = &package.language;
        let mut html = String::new();
        if let Some(overload) = symbol.overload {
            html.push_str(&format!("<p class=\"api-note\">Overload {overload}</p>"));
        }
        if let Some(deprecation) = &symbol.deprecation {
            html.push_str(&format!(
                "<aside class=\"api-deprecated\"><strong>Deprecated{}</strong>{}</aside>",
                deprecation
                    .since
                    .as_ref()
                    .map(|s| format!(" since {}", escape(s)))
                    .unwrap_or_default(),
                deprecation
                    .note
                    .as_ref()
                    .map(|s| format!("<p>{}</p>", escape(s)))
                    .unwrap_or_default()
            ));
        }
        if let Some(source) = &symbol.source {
            let configured = self
                .index
                .settings
                .source_urls
                .get(&package.id.coordinate())
                .map(|template| {
                    template
                        .replace("{path}", &url_path(&source.file))
                        .replace("{line}", &source.start[0].to_string())
                });
            let url = source
                .url
                .as_ref()
                .filter(|u| safe_http(u))
                .or(configured.as_ref());
            let label = format!("{}:{}", source.file, source.start[0]);
            html.push_str(&format!(
                "<p class=\"api-source\">Source: {}</p>",
                url.map(|u| format!("<a href=\"{}\">{}</a>", escape(u), escape(&label)))
                    .unwrap_or_else(|| escape(&label))
            ));
        }
        if !symbol.signature.text.is_empty() {
            html.push_str(&heading("Signature"));
            html.push_str(&self.signature(&symbol.signature, language));
        }
        if !symbol.signature.parameters.is_empty() {
            html.push_str(&heading("Parameters"));
            html.push_str("<dl class=\"api-parameters\">");
            for parameter in &symbol.signature.parameters {
                html.push_str(&format!(
                    "<dt><code>{}{}</code>{}</dt><dd>{}{}</dd>",
                    if parameter.variadic { "..." } else { "" },
                    escape(&parameter.name),
                    if parameter.optional {
                        " <span class=\"api-note\">optional</span>"
                    } else {
                        ""
                    },
                    parameter
                        .r#type
                        .as_ref()
                        .map(|t| self.expression(t, language))
                        .unwrap_or_else(|| format!(
                            "<code>{}</code>",
                            escape(&parameter.type_text)
                        )),
                    parameter
                        .default
                        .as_ref()
                        .map(|d| format!("<p>Default: <code>{}</code></p>", escape(&d.text)))
                        .unwrap_or_default()
                ));
            }
            html.push_str("</dl>");
        }
        if !symbol.signature.generics.is_empty() || !symbol.signature.type_parameters.is_empty() {
            html.push_str(&heading("Type parameters"));
            if symbol.signature.generics.is_empty() {
                html.push_str(&self.code.render(
                    language,
                    &symbol.signature.type_parameters.join(", "),
                    &[],
                ));
            }
            for generic in &symbol.signature.generics {
                let anchor = generic
                    .binding
                    .as_ref()
                    .and_then(|id| self.index.routes.get(id))
                    .map(|url| {
                        format!(
                            "<a href=\"{}\"><code>{}</code></a>",
                            escape(url),
                            escape(&generic.name)
                        )
                    })
                    .unwrap_or_else(|| format!("<code>{}</code>", escape(&generic.name)));
                html.push_str(&format!(
                    "<p>{anchor} <span class=\"api-note\">{}</span></p>",
                    escape(&generic.kind)
                ));
                html.push_str(&self.code.render(language, &generic.declaration, &[]));
                for bound in &generic.bounds {
                    html.push_str(&format!("<p>Bound</p>{}", self.expression(bound, language)));
                }
                if let Some(default) = &generic.default {
                    html.push_str(&format!(
                        "<p>Default</p>{}",
                        self.expression(default, language)
                    ));
                }
            }
        }
        if let Some(result) = &symbol.signature.result_type {
            html.push_str(&heading("Returns"));
            html.push_str(&self.expression(result, language));
        } else if let Some(result) = &symbol.signature.result {
            html.push_str(&heading("Returns"));
            html.push_str(&self.code.render(language, result, &[]));
        }
        if let Some(declared) = &symbol.signature.declared_type {
            html.push_str("<p class=\"api-note\">Declared type</p>");
            html.push_str(&self.expression(declared, language));
        }
        for constraint in &symbol.signature.constraints {
            html.push_str("<p class=\"api-note\">Constraint</p>");
            html.push_str(&self.expression(constraint, language));
        }
        if !symbol.relations.is_empty() || !symbol.signature.heritage.is_empty() {
            html.push_str(&heading("Relationships"));
            html.push_str("<ul>");
            for relation in &symbol.relations {
                let label = reference_label(&relation.target);
                html.push_str(&format!(
                    "<li><span class=\"api-note\">{}</span> {}</li>",
                    escape(&relation.kind),
                    self.link(&relation.target, &label)
                ));
            }
            html.push_str("</ul>");
            for heritage in &symbol.signature.heritage {
                html.push_str(&format!(
                    "<p>{}</p>{}",
                    escape(&heritage.kind),
                    self.expression(&heritage.r#type, language)
                ));
            }
        }
        if !symbol.inherited_members.is_empty() {
            html.push_str(&heading("Inherited members"));
            for member in &symbol.inherited_members {
                html.push_str(&format!(
                    "<p>{}</p>",
                    self.link(&member.target, &reference_label(&member.target))
                ));
                if let Some(signature) = &member.signature {
                    html.push_str(&self.signature(signature, language));
                }
            }
        }
        if !symbol.events.is_empty() {
            html.push_str(&heading("Events"));
            for event in &symbol.events {
                html.push_str(&format!(
                    "<h3>{}</h3>",
                    event
                        .target
                        .as_ref()
                        .map(|r| self.link(r, &event.name))
                        .unwrap_or_else(|| escape(&event.name))
                ));
                for parameter in &event.parameters {
                    html.push_str(&format!(
                        "<p><code>{}</code></p>{}",
                        escape(&parameter.name),
                        parameter
                            .r#type
                            .as_ref()
                            .map(|t| self.expression(t, language))
                            .unwrap_or_else(|| self.code.render(
                                language,
                                &parameter.type_text,
                                &[]
                            ))
                    ));
                }
            }
        }
        let children = self
            .index
            .model
            .packages
            .iter()
            .flat_map(|p| &p.symbols)
            .filter(|s| s.parent.as_ref() == Some(&symbol.id))
            .collect::<Vec<_>>();
        if !children.is_empty() {
            html.push_str(&heading("Members"));
            html.push_str("<ul class=\"api-list\">");
            for child in children {
                if let Some(url) = self.index.routes.get(&child.id) {
                    html.push_str(&format!(
                        "<li><a href=\"{}\">{}</a><span>{}</span></li>",
                        escape(url),
                        escape(if child.kind == "implementation" {
                            &child.signature.text
                        } else {
                            &child.name
                        }),
                        escape(&child.kind)
                    ));
                }
            }
            html.push_str("</ul>");
        }
        if !symbol.documentation.content.is_empty() || !symbol.documentation.markdown.is_empty() {
            html.push_str(&heading("Documentation"));
            html.push_str(&self.documentation(&symbol.documentation));
        }
        html.push_str(&heading("Export paths"));
        html.push_str("<ul>");
        for package in &self.index.model.packages {
            for export in package
                .exports
                .iter()
                .filter(|e| e.target.target.as_ref() == Some(&symbol.id))
            {
                let entry = export
                    .entry_point
                    .as_ref()
                    .map(|e| format!(" · {}", e.label()))
                    .unwrap_or_default();
                html.push_str(&format!(
                    "<li><code>{}</code><span class=\"api-note\"> — {}{}</span>{}</li>",
                    escape(&export.path.join(if package.language == "rust" {
                        "::"
                    } else {
                        "."
                    })),
                    escape(&package.id.coordinate()),
                    escape(&entry),
                    export
                        .documentation
                        .as_ref()
                        .map(|d| self.documentation(d))
                        .unwrap_or_default()
                ));
            }
        }
        html.push_str("</ul>");
        html
    }
    fn signature(&mut self, signature: &Signature, language: &str) -> String {
        self.linked_code(&signature.text, &signature.excerpt_references, language)
    }
    fn expression(&mut self, expression: &TypeExpression, language: &str) -> String {
        self.linked_code(&expression.text, &expression.references, language)
    }
    fn linked_code(&mut self, text: &str, references: &[TypeReference], language: &str) -> String {
        let links = references
            .iter()
            .filter_map(|r| {
                let [start, end] = r.span?;
                if text.get(start..end) != Some(r.spelling.as_str()) {
                    return None;
                }
                Some((start, end, self.url(&r.reference)?))
            })
            .collect::<Vec<_>>();
        self.code.render(language, text, &links)
    }
    fn url(&mut self, reference: &Reference) -> Option<String> {
        if let Some(id) = &reference.target {
            self.dependencies.insert(format!("api:symbol:{}", id.0));
        }
        match self.index.reference_url(reference, self.content, self.page) {
            Ok(url) => {
                if let Some(url) = &url
                    && let Some(doc) = self.content.documents.iter().find(|d| {
                        format!(
                            "{}{}",
                            self.index.base,
                            url_path(d.route.trim_start_matches('/'))
                        ) == url.split('#').next().unwrap_or(url)
                    })
                {
                    self.dependencies.insert(doc.id.clone());
                }
                url
            }
            Err(error) => {
                let source = self
                    .page
                    .owner
                    .zip(self.page.symbol)
                    .and_then(|(p, s)| self.index.model.packages[p].symbols[s].source.as_ref());
                self.diagnostics.push(Diagnostic {
                    code: "grain-site-api-link".into(),
                    path: source
                        .map(|s| s.file.clone())
                        .unwrap_or_else(|| self.page.package.clone()),
                    line: source.map(|s| s.start[0] as usize).unwrap_or(1),
                    message: format!("{}: {error:#}", self.page.title),
                });
                None
            }
        }
    }
    fn link(&mut self, reference: &Reference, label: &str) -> String {
        self.url(reference)
            .map(|url| format!("<a href=\"{}\">{}</a>", escape(&url), escape(label)))
            .unwrap_or_else(|| escape(label))
    }
    fn documentation(&mut self, docs: &Documentation) -> String {
        let parsed;
        let nodes = if docs.content.is_empty() {
            parsed = grain_core::parse_docs(&docs.markdown);
            &parsed.documentation.content
        } else {
            &docs.content
        };
        nodes.iter().map(|n| self.node(n, false)).collect()
    }
    fn node(&mut self, node: &DocNode, header: bool) -> String {
        let attr = |key: &str| {
            node.attributes
                .get(key)
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
        };
        if node.kind == "code-block" {
            return self.code.render(attr("language"), &plain(node), &[]);
        }
        if node.kind == "image" {
            let url = attr("url");
            // API images use external source URLs; source-repository relative assets are not copied implicitly.
            return if safe_http(url) {
                format!(
                    "<img src=\"{}\" alt=\"{}\">",
                    escape(url),
                    escape(&plain(node))
                )
            } else {
                escape(&plain(node))
            };
        }
        if node.kind == "html" || node.kind == "html-block" {
            return escape(&plain(node));
        }
        let mut body = node.text.as_deref().map(escape).unwrap_or_default();
        body.push_str(
            &node
                .children
                .iter()
                .map(|n| self.node(n, header || node.kind == "table-head"))
                .collect::<String>(),
        );
        match node.kind.as_str() {
            "link" => node
                .reference
                .as_ref()
                .and_then(|r| self.url(r))
                .map(|url| format!("<a href=\"{}\">{body}</a>", escape(&url)))
                .unwrap_or(body),
            "section" | "admonition" => {
                let label = match attr("role") {
                    "param" => "Parameter",
                    "typeParam" => "Type parameter",
                    "returns" => "Returns",
                    "remarks" => "Remarks",
                    "example" => "Example",
                    "see" => "See also",
                    other => other,
                };
                format!(
                    "<section class=\"api-doc-section\"><h3>{}{}</h3>{body}</section>",
                    escape(label),
                    if attr("name").is_empty() {
                        String::new()
                    } else {
                        format!(" {}", escape(attr("name")))
                    }
                )
            }
            "soft-break" => "\n".into(),
            "hard-break" => "<br>".into(),
            "rule" => "<hr>".into(),
            "table-head" => format!("<thead><tr>{body}</tr></thead>"),
            kind => {
                let tag = match kind {
                    "paragraph" => "p",
                    "code" => "code",
                    "blockquote" => "blockquote",
                    "list" => "ul",
                    "ordered-list" => "ol",
                    "list-item" => "li",
                    "emphasis" => "em",
                    "strong" => "strong",
                    "strikethrough" => "del",
                    "definition-list" => "dl",
                    "definition-term" => "dt",
                    "definition" => "dd",
                    "table" => "table",
                    "table-row" => "tr",
                    "table-cell" => {
                        if header {
                            "th"
                        } else {
                            "td"
                        }
                    }
                    "heading" => "h3",
                    _ => return body,
                };
                let extra = if tag == "table" {
                    " tabindex=\"0\" aria-label=\"Documentation table\"".to_owned()
                } else if tag == "ol" {
                    node.attributes
                        .get("start")
                        .and_then(serde_json::Value::as_u64)
                        .map(|n| format!(" start=\"{n}\""))
                        .unwrap_or_default()
                } else {
                    String::new()
                };
                format!("<{tag}{extra}>{body}</{tag}>")
            }
        }
    }
}
fn heading(label: &str) -> String {
    format!("<h2 id=\"api-{}\">{}</h2>", slug(label), escape(label))
}
fn plain(node: &DocNode) -> String {
    format!(
        "{}{}",
        node.text.as_deref().unwrap_or(""),
        node.children.iter().map(plain).collect::<String>()
    )
}
fn reference_label(reference: &Reference) -> String {
    if reference.path.is_empty() {
        reference
            .target
            .as_ref()
            .map(|id| id.0.clone())
            .unwrap_or_else(|| "Declaration".into())
    } else {
        reference.path.join(".")
    }
}

pub(super) fn summary(docs: &Documentation) -> String {
    docs.content
        .first()
        .map(plain)
        .unwrap_or_else(|| docs.summary.clone())
}
