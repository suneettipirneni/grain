use std::collections::{BTreeMap, BTreeSet};

use grain_model::{ApiModel, EntryPoint, Export, PackageId, PackageSelector, Reference, SymbolId};

use super::{exports::register, index::Index};

type Route = (PackageId, Option<EntryPoint>, Vec<String>, Reference);

#[derive(Default)]
pub(super) struct History(BTreeMap<Route, BTreeSet<Route>>);

pub(super) fn expand(model: &mut ApiModel, index: &mut Index<'_>, history: &mut History) -> bool {
    let by_package: BTreeMap<_, _> = model
        .packages
        .iter()
        .map(|package| {
            (
                package.id.clone(),
                package
                    .exports
                    .iter()
                    .filter(|export| !export.glob)
                    .cloned()
                    .collect::<Vec<_>>(),
            )
        })
        .collect();
    let mut by_target = BTreeMap::<&SymbolId, Vec<(&PackageId, &Export)>>::new();
    for (package, exports) in &by_package {
        for export in exports {
            if let Some(id) = &export.target.target {
                by_target.entry(id).or_default().push((package, export));
            }
        }
    }
    let mut changed = false;
    for package in &mut model.packages {
        let mut additions = Vec::new();
        let explicit: BTreeSet<_> = package
            .exports
            .iter()
            .filter(|export| !export.glob && !export.generated)
            .map(|export| (export.entry_point.clone(), export.path.clone()))
            .collect();
        let mut existing: BTreeSet<_> = package
            .exports
            .iter()
            .filter(|export| !export.glob)
            .map(|export| {
                (
                    export.entry_point.clone(),
                    export.path.clone(),
                    export.target.target.clone(),
                )
            })
            .collect();
        for export in package.exports.iter_mut().filter(|export| export.glob) {
            let _ = index.resolve(&package.id, &[], &mut export.target, true);
            let Some(id) = &export.target.target else {
                continue;
            };
            let Some(routes) = by_target.get(id) else {
                continue;
            };
            let Some(owner) = index.entries.get(id).map(|entry| &entry.package) else {
                continue;
            };
            let rule = (
                package.id.clone(),
                export.entry_point.clone(),
                export.path.clone(),
                export.target.clone(),
            );
            for (source, routed) in routes.iter().filter(|(source, route)| {
                *source == owner
                    && export.target.entry_point.as_ref().map_or_else(
                        || route.entry_point.is_none(),
                        |selector| selector.selects(route.entry_point.as_ref()),
                    )
            }) {
                for child in &by_package[*source] {
                    if child.entry_point != routed.entry_point {
                        continue;
                    }
                    let Some(relative) = child.path.strip_prefix(routed.path.as_slice()) else {
                        continue;
                    };
                    if relative.is_empty() || child.target.target.is_none() {
                        continue;
                    }
                    let path = [export.path.as_slice(), relative].concat();
                    if explicit.contains(&(
                        export.entry_point.clone(),
                        path[..export.path.len() + 1].to_vec(),
                    )) {
                        continue;
                    }
                    let previous = (
                        owner.clone(),
                        child.entry_point.clone(),
                        child.path.clone(),
                        child.target.clone(),
                    );
                    let mut visited = history.0.get(&previous).cloned().unwrap_or_default();
                    if !visited.insert(rule.clone())
                        || !existing.insert((
                            export.entry_point.clone(),
                            path.clone(),
                            child.target.target.clone(),
                        ))
                    {
                        continue;
                    }
                    let mut target = child.target.clone();
                    if target.package.is_none() && owner != &package.id {
                        target.package = Some(PackageSelector {
                            ecosystem: Some(owner.ecosystem.clone()),
                            name: owner.name.clone(),
                            version: Some(owner.version.clone()),
                        });
                    }
                    history.0.insert(
                        (
                            package.id.clone(),
                            export.entry_point.clone(),
                            path.clone(),
                            target.clone(),
                        ),
                        visited,
                    );
                    let release = child
                        .release
                        .or(export.release)
                        .map(|release| release.min(export.release.unwrap_or_default()));
                    additions.push(Export {
                        entry_point: export.entry_point.clone(),
                        path,
                        target,
                        glob: false,
                        generated: true,
                        type_only: child.type_only || export.type_only,
                        release,
                        documentation: child.documentation.clone(),
                    });
                }
            }
        }
        for export in &additions {
            register(index, &package.id, export);
        }
        changed |= !additions.is_empty();
        package.exports.extend(additions);
    }
    changed
}
