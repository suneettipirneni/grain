use std::{fmt, marker::PhantomData};

use serde::{
    Deserialize, Deserializer,
    de::{SeqAccess, Visitor},
};

/// Parsed reference and documentation lists are usually small and are read far
/// more often than they grow. Don't retain Vec's growth allowance for each one.
pub(crate) fn compact_vec<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    struct Compact<T>(PhantomData<T>);

    impl<'de, T: Deserialize<'de>> Visitor<'de> for Compact<T> {
        type Value = Vec<T>;

        fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
            formatter.write_str("a sequence")
        }

        fn visit_seq<A: SeqAccess<'de>>(self, mut sequence: A) -> Result<Vec<T>, A::Error> {
            let Some(first) = sequence.next_element()? else {
                return Ok(Vec::new());
            };
            let Some(second) = sequence.next_element()? else {
                // Vec's normal first push reserves four slots for these element
                // types. Most reference lists only need one, so allocate it exactly.
                return Ok(vec![first]);
            };
            let mut values = vec![first, second];
            while let Some(value) = sequence.next_element()? {
                values.push(value);
            }
            values.shrink_to_fit();
            Ok(values)
        }
    }

    deserializer.deserialize_seq(Compact(PhantomData))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct CompactStrings {
        #[serde(default, deserialize_with = "compact_vec")]
        values: Vec<String>,
    }

    #[test]
    fn compact_sequences_preserve_order_duplicates_and_escaped_text() {
        for length in [0, 1, 2, 3, 4, 5, 17, 256, 300] {
            let values: Vec<_> = (0..length)
                .map(|index| format!("{}: Café 🚀 \"quoted\"\n", index % 3))
                .collect();
            let input = serde_json::to_vec(&serde_json::json!({ "values": values })).unwrap();
            let parsed: CompactStrings = serde_json::from_slice(&input).unwrap();
            assert_eq!(parsed.values, values);
            assert_eq!(parsed.values.capacity(), parsed.values.len());
        }
    }

    #[test]
    fn compact_sequences_keep_defaults_and_reject_invalid_values() {
        let missing: CompactStrings = serde_json::from_str("{}").unwrap();
        assert!(missing.values.is_empty());
        for input in [
            r#"{"values":null}"#,
            r#"{"values":{}}"#,
            r#"{"values":"text"}"#,
            r#"{"values":["ok",1]}"#,
            r#"{"values":["ok",]}"#,
            r#"{"values":["ok"],"values":[]}"#,
            r#"{"values":[]} false"#,
            r#"{"values":["\uD800"]}"#,
        ] {
            assert!(
                serde_json::from_str::<CompactStrings>(input).is_err(),
                "{input}"
            );
        }
    }
}
