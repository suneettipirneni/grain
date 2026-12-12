#![feature(staged_api, doc_cfg)]
#![allow(internal_features)]
#![stable(feature = "grain_stable", since = "1.0.0")]

#[stable(feature = "grain_stable", since = "1.0.0")]
#[rustc_const_stable(feature = "grain_stable", since = "1.0.0")]
pub const unsafe extern "C" fn stable_native(value: u32) -> u32 {
    value
}

#[unstable(feature = "grain_preview", issue = "none")]
pub fn bounded<'a, T>(value: &'a T) -> &'a T
where
    T: Copy + 'a,
{
    value
}

#[cfg(feature = "extra")]
#[doc(cfg(feature = "extra"))]
#[stable(feature = "grain_stable", since = "1.0.0")]
pub fn conditional() {}
