use anyhow::{Result, bail};
use grain_content::{Content, Document, markdown_options, relative_path, slash, url_path};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{CodeBlockKind, CowStr, Event, Parser, Tag, TagEnd, html};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};
#[derive(Debug, Clone, Serialize)]
pub struct Diagnostic {
    pub code: String,
    pub path: String,
    pub line: usize,
    pub message: String,
}

pub struct Renderer<'a> {
    content: &'a Content,
    base: &'a str,
    sources: BTreeMap<PathBuf, usize>,
    routes: BTreeMap<String, usize>,
    pub(crate) code: crate::code::CodeRenderer,
    api: Option<&'a crate::api::ApiIndex<'a>>,
    pub diagnostics: Vec<Diagnostic>,
}

pub fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

impl<'a> Renderer<'a> {
    pub fn new(
        content: &'a Content,
        base: &'a str,
        api: Option<&'a crate::api::ApiIndex<'a>>,
    ) -> Self {
        let mut sources = BTreeMap::new();
        let mut routes = BTreeMap::new();
        for (index, doc) in content.documents.iter().enumerate() {
            sources.insert(doc.source.clone(), index);
            sources.insert(doc.source.with_extension(""), index);
            if doc.source.file_stem().is_some_and(|n| n == "index") {
                sources.insert(doc.source.parent().unwrap().to_owned(), index);
            }
            routes.insert(doc.route.clone(), index);
        }
        Self {
            content,
            base,
            sources,
            routes,
            code: crate::code::CodeRenderer::new(),
            api,
            diagnostics: Vec::new(),
        }
    }

    pub fn render(&mut self, doc: &Document) -> (String, Vec<String>) {
        let mut events = Vec::new();
        let mut links = Vec::new();
        let mut code: Option<(String, String)> = None;
        let mut heading_index = 0;
        let first_title = doc.headings.iter().position(|h| h.level == 1);
        let mut skip_heading = false;
        let mut in_link = false;
        for (event, range) in Parser::new_ext(&doc.markdown, markdown_options()).into_offset_iter()
        {
            if let Some((_, text)) = &mut code {
                if let Event::Text(value) = &event {
                    text.push_str(value);
                    continue;
                }
                if matches!(event, Event::End(TagEnd::CodeBlock)) {
                    let (language, text) = code.take().unwrap();
                    let rendered = self.code.render(&language, &text, &[]);
                    events.push(Event::Html(rendered.into()));
                    continue;
                }
            }
            match event {
                Event::Start(Tag::Heading { level, .. }) => {
                    let heading = &doc.headings[heading_index];
                    skip_heading = first_title == Some(heading_index);
                    heading_index += 1;
                    if !skip_heading {
                        let level = if level as u8 == 1 {
                            pulldown_cmark::HeadingLevel::H2
                        } else {
                            level
                        };
                        events.push(Event::Start(Tag::Heading {
                            level,
                            id: Some(heading.id.clone().into()),
                            classes: Vec::new(),
                            attrs: Vec::new(),
                        }));
                    }
                }
                Event::End(TagEnd::Heading(level)) => {
                    if !skip_heading {
                        events.push(Event::End(TagEnd::Heading(if level as u8 == 1 {
                            pulldown_cmark::HeadingLevel::H2
                        } else {
                            level
                        })));
                    }
                    skip_heading = false;
                }
                _ if skip_heading => {}
                Event::Start(Tag::CodeBlock(kind)) => {
                    let language = match kind {
                        CodeBlockKind::Fenced(s) => {
                            s.split_whitespace().next().unwrap_or("").to_owned()
                        }
                        _ => String::new(),
                    };
                    code = Some((language, String::new()));
                }
                Event::Start(Tag::Link {
                    link_type,
                    dest_url,
                    title,
                    id,
                }) => {
                    in_link = true;
                    let destination = self.resolve(doc, range.start, &dest_url, false, &mut links);
                    events.push(Event::Start(Tag::Link {
                        link_type,
                        dest_url: destination.into(),
                        title: title.into_static(),
                        id: id.into_static(),
                    }));
                }
                Event::End(TagEnd::Link) => {
                    in_link = false;
                    events.push(Event::End(TagEnd::Link));
                }
                Event::Text(text) if !in_link && text.contains("{@link") => {
                    let rendered = self.inline_api(doc, range.start, &text, &mut links);
                    events.push(Event::Html(rendered.into()));
                }
                Event::Start(Tag::Image {
                    link_type,
                    dest_url,
                    title,
                    id,
                }) => {
                    let destination = self.resolve(doc, range.start, &dest_url, true, &mut links);
                    events.push(Event::Start(Tag::Image {
                        link_type,
                        dest_url: destination.into(),
                        title: title.into_static(),
                        id: id.into_static(),
                    }));
                }
                Event::Html(value) | Event::InlineHtml(value) => {
                    events.push(Event::Html(CowStr::from(ammonia::clean(&value))))
                }
                other => events.push(other.into_static()),
            }
        }
        let mut output = String::new();
        html::push_html(&mut output, events.into_iter());
        (
            output.replace(
                "<table>",
                "<table tabindex=\"0\" aria-label=\"Documentation table\">",
            ),
            links,
        )
    }

    fn resolve(
        &mut self,
        doc: &Document,
        offset: usize,
        target: &str,
        image: bool,
        links: &mut Vec<String>,
    ) -> String {
        match self.link(doc, offset, target, image) {
            Ok((url, dependency)) => {
                if let Some(id) = dependency {
                    links.push(id);
                }
                url
            }
            Err(error) => {
                let origin = doc.location(offset);
                self.diagnostics.push(Diagnostic {
                    code: "grain-site-link".into(),
                    path: origin.path,
                    line: origin.line,
                    message: format!("{target}: {error}"),
                });
                "#".into()
            }
        }
    }

    fn link(
        &self,
        doc: &Document,
        offset: usize,
        destination: &str,
        image: bool,
    ) -> Result<(String, Option<String>)> {
        if let Some(selector) = destination.strip_prefix("api:") {
            let selector = percent_decode_str(selector).decode_utf8()?;
            let api = self
                .api
                .ok_or_else(|| anyhow::anyhow!("API links require configured inputs or models"))?;
            let (url, id) = api.resolve_guide(doc, &selector, self.content)?;
            return Ok((url, Some(id)));
        }
        if let Some((scheme, _)) = destination.split_once(':') {
            if ["https", "http"].contains(&scheme.to_lowercase().as_str())
                || (!image && ["mailto", "tel"].contains(&scheme.to_lowercase().as_str()))
            {
                return Ok((destination.into(), None));
            }
            bail!("unsupported URL scheme {scheme}");
        }
        if destination.starts_with("//") {
            return Ok((destination.into(), None));
        }
        let (before_hash, hash) = destination
            .split_once('#')
            .map(|(a, b)| (a, Some(b)))
            .unwrap_or((destination, None));
        let (path, query) = before_hash
            .split_once('?')
            .map(|(a, b)| (a, format!("?{b}")))
            .unwrap_or((before_hash, String::new()));
        let decoded = percent_decode_str(path).decode_utf8()?;
        let fragment = hash
            .map(|h| percent_decode_str(h).decode_utf8().map(|s| s.to_string()))
            .transpose()?;
        let location = doc.location(offset);
        let origin = Path::new(&location.path);
        let relative = if decoded.is_empty() {
            doc.source.clone()
        } else {
            relative_path(origin, &decoded)?
        };
        let route_key = if decoded.trim_matches('/').is_empty() {
            "/".to_owned()
        } else {
            format!("/{}/", decoded.trim_matches('/'))
        };
        let target = self.sources.get(&relative).or_else(|| {
            if decoded.starts_with('/') {
                self.routes.get(&route_key)
            } else {
                None
            }
        });
        if !image && let Some(index) = target {
            let target = &self.content.documents[*index];
            if let Some(fragment) = &fragment
                && !fragment.is_empty()
                && !target.headings.iter().any(|h| &h.id == fragment)
            {
                bail!(
                    "heading #{fragment} does not exist in {}",
                    target.source.display()
                );
            }
            let hash = fragment
                .map(|s| format!("#{}", url_path(&s)))
                .unwrap_or_default();
            return Ok((
                format!(
                    "{}{}{query}{hash}",
                    self.base,
                    url_path(target.route.trim_start_matches('/'))
                ),
                Some(target.id.clone()),
            ));
        }
        if self.content.assets.contains(&relative) {
            let hash = fragment
                .map(|s| format!("#{}", url_path(&s)))
                .unwrap_or_default();
            return Ok((
                format!("{}{}{query}{hash}", self.base, url_path(&slash(&relative))),
                Some(format!("asset:{}", slash(&relative))),
            ));
        }
        bail!("target does not exist or is not published")
    }
}

impl Renderer<'_> {
    fn inline_api(
        &mut self,
        doc: &Document,
        offset: usize,
        text: &str,
        dependencies: &mut Vec<String>,
    ) -> String {
        let mut output = String::new();
        let mut cursor = 0;
        while let Some(start) = text[cursor..].find("{@link").map(|n| n + cursor) {
            output.push_str(&escape(&text[cursor..start]));
            let Some(end) = text[start..].find('}').map(|n| start + n + 1) else {
                output.push_str(&escape(&text[start..]));
                return output;
            };
            let inside = &text[start + 2..end - 1];
            let (kind, args) = inside
                .split_once(char::is_whitespace)
                .unwrap_or((inside, ""));
            if !["link", "linkcode", "linkplain"].contains(&kind) {
                output.push_str(&escape(&text[start..end]));
                cursor = end;
                continue;
            }
            let (selector, label) = args.split_once('|').unwrap_or((args, args));
            let url = self.resolve(
                doc,
                offset + start,
                &format!("api:{}", selector.trim()),
                false,
                dependencies,
            );
            let label = escape(label.trim());
            output.push_str(&format!(
                "<a href=\"{}\">{}</a>",
                escape(&url),
                if kind == "linkcode" {
                    format!("<code>{label}</code>")
                } else {
                    label
                }
            ));
            cursor = end;
        }
        output.push_str(&escape(&text[cursor..]));
        output
    }
}
