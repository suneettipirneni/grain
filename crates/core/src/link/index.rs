use std::collections::{BTreeMap, BTreeSet};

use grain_model::{
    Dependency, DependencyGraph, EntryPoint, PackageId, Reference, Release, SymbolId,
};

use super::LinkOptions;

pub(super) struct Entry {
    pub(super) package: PackageId,
    pub(super) kind: String,
    pub(super) overload: Option<u32>,
    pub(super) release: Release,
    pub(super) hidden: bool,
    pub(super) exported: bool,
}

type Paths = BTreeMap<(PackageId, Vec<String>), BTreeSet<SymbolId>>;
type ExportPaths = BTreeMap<(PackageId, Vec<String>, Option<EntryPoint>), BTreeSet<SymbolId>>;

pub(super) struct Index<'a> {
    dependencies: BTreeMap<&'a PackageId, Vec<&'a Dependency>>,
    pub(super) options: &'a LinkOptions,
    pub(super) entries: BTreeMap<SymbolId, Entry>,
    pub(super) declarations: Paths,
    pub(super) exports: ExportPaths,
}

#[derive(Clone, Copy)]
pub(super) enum Failure {
    MissingPackage,
    MissingSymbol,
    Ambiguous,
}

impl Failure {
    pub(super) fn description(self) -> &'static str {
        match self {
            Self::MissingPackage => "the package is absent from the dependency graph",
            Self::MissingSymbol => "no matching symbol model was found",
            Self::Ambiguous => "multiple matching versions or declarations were found",
        }
    }
}

impl<'a> Index<'a> {
    pub(super) fn new(graph: &'a DependencyGraph, options: &'a LinkOptions) -> Self {
        let mut dependencies = BTreeMap::<_, Vec<_>>::new();
        for edge in &graph.dependencies {
            dependencies.entry(&edge.from).or_default().push(edge);
        }
        Self {
            dependencies,
            options,
            entries: BTreeMap::new(),
            declarations: BTreeMap::new(),
            exports: BTreeMap::new(),
        }
    }

    fn projects<'b>(&'b self, origin: &'b PackageId) -> impl Iterator<Item = &'b PackageId> {
        std::iter::once(origin).chain(
            self.options
                .package_scopes
                .get(origin)
                .into_iter()
                .flatten(),
        )
    }

    /// An available resolver scope is authoritative for versionless references.
    /// With no scope, preserve serialized targets when reopening a model.
    pub(super) fn refresh(&self, origin: &PackageId, reference: &mut Reference) {
        if let Some(selector) = &reference.package
            && selector.version.is_none()
            && self.projects(origin).any(|project| {
                let ecosystem = selector.ecosystem.as_ref().unwrap_or(&origin.ecosystem);
                let scoped = project != origin || self.dependencies.contains_key(project);
                (scoped && &project.ecosystem == ecosystem)
                    || self.dependencies.get(project).is_some_and(|edges| {
                        edges.iter().any(|edge| &edge.to.ecosystem == ecosystem)
                    })
            })
        {
            reference.target = None;
        }
    }
}

impl Index<'_> {
    pub(super) fn resolve(
        &self,
        origin: &PackageId,
        scope: &[String],
        reference: &mut Reference,
        exported_only: bool,
    ) -> std::result::Result<(), Failure> {
        if reference.target.is_some() {
            return Ok(());
        }
        if reference.kind.as_deref() == Some("builtin") {
            return Err(Failure::MissingSymbol);
        }
        let package = if let Some(selector) = &reference.package {
            let ecosystem = selector.ecosystem.as_ref().unwrap_or(&origin.ecosystem);
            let name = ecosystem.normalize(&selector.name);
            // Explicit versions support links to supplied models without a project lockfile.
            if let Some(version) = &selector.version {
                PackageId::new(ecosystem.clone(), &name, version)
            } else if &origin.ecosystem == ecosystem && origin.name == name {
                origin.clone()
            } else {
                let eligible: Vec<_> = self
                    .projects(origin)
                    .filter_map(|project| self.dependencies.get(project))
                    .flatten()
                    .filter(|edge| &edge.to.ecosystem == ecosystem)
                    .collect();
                let mut packages: BTreeSet<_> = eligible
                    .iter()
                    .filter(|edge| ecosystem.normalize(&edge.alias) == name)
                    .map(|edge| &edge.to)
                    .collect();
                if packages.is_empty() {
                    packages.extend(
                        eligible
                            .iter()
                            .filter(|edge| edge.to.name == name)
                            .map(|edge| &edge.to),
                    );
                }
                match packages.len() {
                    0 => return Err(Failure::MissingPackage),
                    1 => (*packages.first().expect("one package")).clone(),
                    _ => return Err(Failure::Ambiguous),
                }
            }
        } else {
            origin.clone()
        };
        let max_scope = if reference.absolute || reference.package.is_some() {
            0
        } else {
            scope.len()
        };
        for end in (0..=max_scope).rev() {
            let path = [&scope[..end], &reference.path].concat();
            let mut candidates = BTreeSet::new();
            let key = (package.clone(), path.clone(), None);
            if let Some(selector) = &reference.entry_point {
                for ((_, _, entry_point), entries) in self
                    .exports
                    .range(key..)
                    .take_while(|((owner, route, _), _)| owner == &package && route == &path)
                {
                    if selector.selects(entry_point.as_ref()) {
                        candidates.extend(entries);
                    }
                }
            } else if let Some(entries) = self.exports.get(&key) {
                candidates.extend(entries);
            }
            if candidates.is_empty()
                && reference.entry_point.is_none()
                && (!exported_only || &package == origin)
                && let Some(entries) = self.declarations.get(&(package.clone(), path))
            {
                candidates.extend(entries);
            }
            let mut candidates = candidates.into_iter().filter(|id| {
                let Some(entry) = self.entries.get(*id) else {
                    return false;
                };
                reference.kind.as_ref().is_none_or(|kind| {
                    kind == &entry.kind
                        || kind == "fn" && matches!(entry.kind.as_str(), "function" | "method")
                }) && reference
                    .overload
                    .is_none_or(|overload| Some(overload) == entry.overload)
                    && (!exported_only || !entry.hidden)
            });
            if let Some(target) = candidates.next() {
                if candidates.next().is_some() {
                    return Err(Failure::Ambiguous);
                }
                reference.target = Some(target.clone());
                return Ok(());
            }
        }
        Err(Failure::MissingSymbol)
    }
}
