//! Native request handling.
//!
//! Start with [make] and the [usage guide](/guides/start.md#usage).

/// Holds the current value.
pub struct Container<T>(pub T);

impl<T> Container<T> {
    /// Borrows the current value.
    pub fn get(&self) -> &T { &self.0 }
}

/// Builds a [Container].
///
/// See {@link npm:@grain/site-typescript@1.0.0#Request | the TypeScript request}.
///
/// # Examples
/// ```
/// let request = grain_site_rust::make("café");
/// ```
pub fn make<T>(value: T) -> Container<T> { Container(value) }

/// Performs work and reports a count.
pub trait Driver {
    /// The number of units processed.
    type Output;
    /// Processes a unit of work.
    fn drive(&self) -> Self::Output;
}

/// The state of a worker.
pub enum State { Ready, Waiting { ticks: u32 } }

impl Driver for State {
    type Output = u32;
    fn drive(&self) -> u32 { 1 }
}

#[deprecated(since = "0.1.0", note = "use make")]
pub const OLD: u32 = 1;

#[doc(hidden)]
pub fn hidden() {}
