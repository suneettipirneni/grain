use std::collections::{BTreeMap, BTreeSet, HashMap};

use grain_model::{
    Dependency, DependencyGraph, EntryPoint, PackageId, Reference, Release, Symbol, SymbolId,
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

// Group routes by their spelling so entry selectors only scan variants of
// the requested path. Candidate IDs are deduplicated during resolution.
#[derive(Default)]
pub(super) struct Routes {
    declarations: Vec<SymbolId>,
    pub(super) exports: Vec<(Option<EntryPoint>, SymbolId)>,
}

pub(super) struct Index<'a> {
    dependencies: BTreeMap<&'a PackageId, Vec<&'a Dependency>>,
    pub(super) options: &'a LinkOptions,
    pub(super) entries: HashMap<SymbolId, Entry>,
    paths: HashMap<PackageId, HashMap<Vec<String>, Routes>>,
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
            entries: HashMap::new(),
            paths: HashMap::new(),
        }
    }

    pub(super) fn routes(&mut self, package: &PackageId, path: &[String]) -> &mut Routes {
        if !self.paths.contains_key(package) {
            self.paths.insert(package.clone(), HashMap::new());
        }
        let paths = self.paths.get_mut(package).unwrap();
        if !paths.contains_key(path) {
            paths.insert(path.to_vec(), Routes::default());
        }
        paths.get_mut(path).unwrap()
    }

    pub(super) fn declare(&mut self, package: &PackageId, symbol: &Symbol) -> anyhow::Result<()> {
        let entry = Entry {
            package: package.clone(),
            kind: symbol.kind.clone(),
            overload: symbol.overload,
            release: symbol.release,
            hidden: symbol.hidden,
            exported: false,
        };
        anyhow::ensure!(
            self.entries.insert(symbol.id.clone(), entry).is_none(),
            "duplicate symbol {}",
            symbol.id.0
        );
        self.routes(package, &symbol.path)
            .declarations
            .push(symbol.id.clone());
        Ok(())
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
        let paths = self.paths.get(&package).ok_or(Failure::MissingSymbol)?;
        for end in (0..=max_scope).rev() {
            let scoped;
            let path = if end == 0 {
                &reference.path
            } else {
                scoped = [&scope[..end], &reference.path].concat();
                &scoped
            };
            let Some(routes) = paths.get(path) else {
                continue;
            };
            let mut candidates = BTreeSet::new();
            for (entry, id) in &routes.exports {
                if reference.entry_point.as_ref().map_or_else(
                    || entry.is_none(),
                    |selector| selector.selects(entry.as_ref()),
                ) {
                    candidates.insert(id);
                }
            }
            if candidates.is_empty()
                && reference.entry_point.is_none()
                && (!exported_only || &package == origin)
            {
                candidates.extend(&routes.declarations);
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
