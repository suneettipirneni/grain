use crate::{
    NavItem,
    api::{ApiIndex, ApiPage},
    render::Renderer,
};
use anyhow::Result;
use grain_build::{Cache, Inputs, digest};
use grain_content::{Content, Document};
use minijinja::{Template, context};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct PageResult {
    pub html: String,
    pub references: Vec<String>,
}
pub(crate) struct Job<'a> {
    pub doc: &'a Document,
    pub api_context: Option<&'a ApiPage>,
    pub navigation: Vec<NavItem>,
    pub canonical: Option<String>,
    pub package_url: Option<String>,
    pub file: String,
    pub inputs: Inputs,
    pub reason: String,
    pub cached: Option<PageResult>,
}
pub(crate) fn dependencies(inputs: &mut Inputs, references: &[String], fingerprints: &Inputs) {
    for id in references {
        inputs.insert(
            format!("reference:{id}"),
            fingerprints
                .get(id)
                .cloned()
                .unwrap_or_else(|| "missing".into()),
        );
    }
}
/// Each worker owns one highlighter and renders a bounded partition. Results retain document order.
pub(crate) fn render_jobs(
    jobs: &[Job<'_>],
    content: &Content,
    api: Option<&ApiIndex<'_>>,
    base: &str,
    options: &crate::BuildOptions,
    template: &Template<'_, '_>,
    workers: usize,
) -> Result<Vec<(PageResult, Vec<crate::Diagnostic>)>> {
    let pending: Vec<_> = jobs
        .iter()
        .enumerate()
        .filter(|(_, j)| j.cached.is_none())
        .collect();
    if pending.is_empty() {
        return Ok(jobs
            .iter()
            .map(|j| (j.cached.clone().unwrap(), Vec::new()))
            .collect());
    }
    let workers = workers.max(1).min(pending.len().max(1));
    let results = std::thread::scope(|scope| {
        let handles:Vec<_>=(0..workers).map(|worker| {
            let pending=&pending;
            scope.spawn(move || -> Result<Vec<_>> {
                let mut renderer=Renderer::new(content,base,api);
                let mut results=Vec::new();
                for (index,job) in pending.iter().skip(worker).step_by(workers) {
                    let (body,references)=if let (Some(api),Some(page))=(api,job.api_context) {api.render(page,content,&mut renderer)}else{renderer.render(job.doc)};
                    let doc=job.doc;
                    let headings:Vec<_>=doc.headings.iter().filter(|h|h.level>1&&h.level<=3).collect();
                    let title_id=doc.headings.iter().find(|h|h.level==1).map(|h|h.id.as_str()).unwrap_or("");
                    let html=template.render(context! {title=>doc.title,title_id,site_title=>options.site.title,base,description=>doc.meta.description.as_deref().unwrap_or(""),body,navigation=>job.navigation,headings,canonical=>job.canonical,api_context=>job.api_context,api_package_url=>job.package_url,preview=>options.preview})?;
                    results.push((*index,PageResult{html,references},std::mem::take(&mut renderer.diagnostics)));
                }
                Ok(results)
            })
        }).collect();
        handles
            .into_iter()
            .map(|h| {
                h.join()
                    .map_err(|_| anyhow::anyhow!("page render worker panicked"))?
            })
            .collect::<Result<Vec<_>>>()
    })?;
    let mut completed = std::collections::BTreeMap::new();
    for (index, result, diagnostics) in results.into_iter().flatten() {
        completed.insert(index, (result, diagnostics));
    }
    Ok(jobs
        .iter()
        .enumerate()
        .map(|(i, j)| {
            j.cached
                .clone()
                .map(|p| (p, Vec::new()))
                .unwrap_or_else(|| completed.remove(&i).unwrap())
        })
        .collect())
}
pub(crate) fn fingerprint<T: Serialize + ?Sized>(value: &T) -> Result<String> {
    Ok(digest(&serde_json::to_vec(value)?))
}
pub(crate) fn lookup(
    cache: Option<&Cache>,
    id: &str,
    inputs: &mut Inputs,
    fingerprints: &Inputs,
) -> (Option<PageResult>, String) {
    let Some(cache) = cache else {
        return (None, "executed: cache disabled".into());
    };
    let found = cache.read_with(id, inputs, |previous: &PageResult, inputs| {
        dependencies(inputs, &previous.references, fingerprints)
    });
    (found.value, found.reason)
}

pub(crate) fn lookup_jobs(
    jobs: &mut [Job<'_>],
    cache: Option<&Cache>,
    fingerprints: &Inputs,
    workers: usize,
) {
    let chunk_size = jobs.len().div_ceil(workers.max(1)).max(1);
    std::thread::scope(|scope| {
        for chunk in jobs.chunks_mut(chunk_size) {
            scope.spawn(move || {
                for job in chunk {
                    let (cached, reason) =
                        lookup(cache, &job.doc.id, &mut job.inputs, fingerprints);
                    job.cached = cached;
                    job.reason = reason;
                }
            });
        }
    });
}
