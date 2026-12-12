use crate::render::escape;
use std::collections::HashMap;
use syntect::{
    easy::HighlightLines,
    highlighting::{Color, FontStyle, Style, Theme, ThemeSet},
    parsing::SyntaxSet,
    util::LinesWithEndings,
};

pub(crate) type CodeLink = (usize, usize, String);
pub(crate) struct CodeRenderer {
    syntax: SyntaxSet,
    theme: Theme,
    cache: HashMap<(String, String), String>,
}
impl CodeRenderer {
    pub fn new() -> Self {
        Self {
            syntax: SyntaxSet::load_defaults_newlines(),
            theme: readable_theme(),
            cache: HashMap::new(),
        }
    }
    pub fn render(&mut self, language: &str, text: &str, links: &[CodeLink]) -> String {
        let key = (language.to_owned(), text.to_owned());
        if links.is_empty()
            && let Some(html) = self.cache.get(&key)
        {
            return html.clone();
        }
        let token = match language {
            "rust" => "rs",
            "typescript" => "js",
            "javascript" => "js",
            "shell" | "bash" => "sh",
            other => other,
        };
        let mut tokens = Vec::<(usize, usize, Style)>::new();
        if text.len() <= 120_000
            && let Some(syntax) = self.syntax.find_syntax_by_token(token)
        {
            let mut highlighter = HighlightLines::new(syntax, &self.theme);
            let mut offset = 0;
            for line in LinesWithEndings::from(text) {
                let Ok(regions) = highlighter.highlight_line(line, &self.syntax) else {
                    tokens.clear();
                    break;
                };
                for (style, value) in regions {
                    tokens.push((offset, offset + value.len(), style));
                    offset += value.len();
                }
            }
        }
        let mut ordered = links
            .iter()
            .filter(|(a, b, _)| a < b && text.get(*a..*b).is_some())
            .collect::<Vec<_>>();
        ordered.sort_by_key(|(a, b, _)| (*a, std::cmp::Reverse(*b)));
        let mut end = 0;
        ordered.retain(|(a, b, _)| {
            if *a < end {
                false
            } else {
                end = *b;
                true
            }
        });
        let mut boundaries = vec![0, text.len()];
        for (a, b, _) in &tokens {
            boundaries.extend([*a, *b]);
        }
        for (a, b, _) in &ordered {
            boundaries.extend([*a, *b]);
        }
        boundaries.sort_unstable();
        boundaries.dedup();
        let mut html = String::new();
        let mut token_index = 0;
        let mut link_index = 0;
        let mut opened: Option<usize> = None;
        for range in boundaries.windows(2) {
            let [start, end] = [range[0], range[1]];
            while token_index < tokens.len() && tokens[token_index].1 <= start {
                token_index += 1;
            }
            while link_index < ordered.len() && ordered[link_index].1 <= start {
                link_index += 1;
            }
            let current = ordered
                .get(link_index)
                .filter(|(a, b, _)| *a <= start && end <= *b)
                .map(|_| link_index);
            if current != opened {
                if opened.is_some() {
                    html.push_str("</a>");
                }
                if let Some(i) = current {
                    html.push_str(&format!("<a href=\"{}\">", escape(&ordered[i].2)));
                }
                opened = current;
            }
            let value = escape(&text[start..end]);
            if let Some((a, b, style)) = tokens
                .get(token_index)
                .filter(|(a, b, _)| *a <= start && end <= *b)
            {
                let _ = (a, b);
                let c = style.foreground;
                html.push_str(&format!(
                    "<span style=\"color:#{:02x}{:02x}{:02x};{}{}\">{value}</span>",
                    c.r,
                    c.g,
                    c.b,
                    if style.font_style.contains(FontStyle::BOLD) {
                        "font-weight:600;"
                    } else {
                        ""
                    },
                    if style.font_style.contains(FontStyle::ITALIC) {
                        "font-style:italic;"
                    } else {
                        ""
                    }
                ));
            } else {
                html.push_str(&value);
            }
        }
        if opened.is_some() {
            html.push_str("</a>");
        }
        let label = if language.is_empty() {
            "text"
        } else {
            language
        };
        let html = format!(
            "<div class=\"code-block\"><div class=\"code-toolbar\"><span>{}</span><button type=\"button\" class=\"copy-code\" hidden>Copy code</button></div><pre tabindex=\"0\" aria-label=\"Code example\"><code>{html}</code></pre></div>",
            escape(label)
        );
        if links.is_empty() {
            self.cache.insert(key, html.clone());
        }
        html
    }
}
// Normalize the bundled light palette to WCAG AA contrast against its white code surface.
fn readable_theme() -> Theme {
    fn foreground(mut color: Color) -> Color {
        fn linear(channel: u8) -> f64 {
            let value = f64::from(channel) / 255.0;
            if value <= 0.04045 {
                value / 12.92
            } else {
                ((value + 0.055) / 1.055).powf(2.4)
            }
        }
        color.a = 255;
        while 1.05
            / (0.2126 * linear(color.r)
                + 0.7152 * linear(color.g)
                + 0.0722 * linear(color.b)
                + 0.05)
            < 4.6
        {
            color.r = (f64::from(color.r) * 0.95) as u8;
            color.g = (f64::from(color.g) * 0.95) as u8;
            color.b = (f64::from(color.b) * 0.95) as u8;
        }
        color
    }
    let mut theme = ThemeSet::load_defaults()
        .themes
        .remove("InspiredGitHub")
        .unwrap();
    let background = Color {
        r: 255,
        g: 255,
        b: 255,
        a: 255,
    };
    theme.settings.background = Some(background);
    theme.settings.foreground = theme.settings.foreground.map(foreground);
    for item in &mut theme.scopes {
        item.style.foreground = item.style.foreground.map(foreground);
        item.style.background = Some(background);
    }
    theme
}
