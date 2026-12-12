//! Grain's Rust conformance fixture.
//!
//! The most common entry point is [make].

mod hidden {
    /// A value that was intentionally exported through an alias.
    pub struct Inner<T>(pub T);

    impl<T> Inner<T> {
        /// Returns the value.
        pub fn into_inner(self) -> T { self.0 }
    }
}

mod private {
    pub struct Forgotten;
}

pub use hidden::Inner as Public;

/// Creates a [Public].
///
/// # Examples
///
/// ```
/// let item = grain_fixture::make(1);
/// ```
///
/// See also {@link npm:@grain/widget#Widget | the JavaScript widget}.
/// Read more in {@link npm:@grain/widget# | the JavaScript package}.
pub fn make<T>(value: T) -> Public<T> { Public(value) }

/// Accepts a type that consumers cannot name.
pub fn forgotten(_: private::Forgotten) {}

/// @beta
pub fn preview() {}

/// @alpha
pub fn experimental() {}

/// @internal
pub fn internal() {}

/// {@inheritDoc make}
pub fn copied<T>(value: T) -> Public<T> { make(value) }

/// An enum.
pub enum State {
    /// Something is ready.
    Ready,
    Waiting { ticks: u32 },
}

/// A trait.
pub trait Driver {
    type Output;
    fn drive(&self) -> Self::Output;
}

impl Driver for State {
    type Output = u32;
    fn drive(&self) -> u32 { 0 }
}

#[deprecated(since = "1.2.0", note = "use make")]
pub const OLD: u32 = 2;

#[doc(hidden)]
pub fn concealed() {}

pub use renamed::Dependency as Reexported;

/// Returns a value from a renamed Cargo dependency.
pub fn external() -> renamed::Dependency { renamed::Dependency }

#[cfg(feature = "extra")]
pub fn optional() {}

/// {@inheritDoc cycle_b}
pub fn cycle_a() {}

/// {@inheritDoc cycle_a}
pub fn cycle_b() {}

/// @beta
pub struct Preview;

pub fn leaks_preview() -> Preview { Preview }


/// {@inheritDoc copied}
pub fn copied_twice<T>(value: T) -> Public<T> { copied(value) }

/// {@inheritDoc npm:@grain/widget@2.3.4#Widget}
pub fn foreign_docs() {}

mod globbed {
    pub fn shadowed() {}
    pub struct FromGlob;
    pub mod exported_module {
        pub const VALUE: u8 = 1;
    }
}

pub use globbed::*;
pub fn shadowed() {}

pub use renamed::nested::*;

/// A bound for documenting a generic restriction.
pub trait Source {}

/// A trait with a supertrait.
pub trait Derived: Source {}

/// API with linked parameter and result types and a separate where predicate.
pub fn exchange<T>(input: Public<T>) -> (Public<T>, State)
where
    T: Source,
{
    (input, State::Ready)
}

/// Alias with a generic default.
pub type Pair<T = Public<u32>> = (T, Public<u32>);

/// A field typed with an exported alias.
pub struct LinkedRecord {
    pub value: Public<u32>,
}
