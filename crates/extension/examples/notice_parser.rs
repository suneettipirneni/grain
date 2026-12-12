use anyhow::Result;
use grain_extension::serve_doc_parser;

fn main() -> Result<()> {
    serve_doc_parser(|mut request| {
        let tag = request.request.options["tag"].as_str().unwrap_or("notice");
        for package in &mut request.model.packages {
            for symbol in &mut package.symbols {
                let docs = &mut symbol.documentation;
                let content = match &mut docs.authored {
                    Some(authored) => &mut authored.content,
                    None => &mut docs.content,
                };
                for block in content {
                    if block.kind == "section"
                        && block.attributes.get("role").and_then(|role| role.as_str()) == Some(tag)
                    {
                        block.kind = "admonition".into();
                    }
                }
            }
        }
        Ok(request.model)
    })
}
