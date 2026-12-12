//! serde_json's standard pretty layout, with indentation written in blocks.
//! Escaping, numbers, and all value serialization remain owned by serde_json.

use std::io::{self, Write};

#[derive(Default)]
pub(super) struct Formatter {
    depth: usize,
    has_value: bool,
}

impl Formatter {
    #[inline]
    fn begin<W: Write + ?Sized>(&mut self, writer: &mut W, token: &[u8]) -> io::Result<()> {
        self.depth += 1;
        self.has_value = false;
        writer.write_all(token)
    }

    #[inline]
    fn end<W: Write + ?Sized>(&mut self, writer: &mut W, token: &[u8]) -> io::Result<()> {
        self.depth -= 1;
        if self.has_value {
            writer.write_all(b"\n")?;
            self.indent(writer)?;
        }
        writer.write_all(token)
    }

    #[inline]
    fn indent<W: Write + ?Sized>(&self, writer: &mut W) -> io::Result<()> {
        const SPACES: &[u8; 128] = &[b' '; 128];
        let mut remaining = self.depth;
        while remaining >= SPACES.len() / 2 {
            writer.write_all(SPACES)?;
            remaining -= SPACES.len() / 2;
        }
        writer.write_all(&SPACES[..remaining * 2])
    }
}

impl serde_json::ser::Formatter for Formatter {
    #[inline]
    fn begin_array<W: Write + ?Sized>(&mut self, writer: &mut W) -> io::Result<()> {
        self.begin(writer, b"[")
    }

    #[inline]
    fn end_array<W: Write + ?Sized>(&mut self, writer: &mut W) -> io::Result<()> {
        self.end(writer, b"]")
    }

    #[inline]
    fn begin_array_value<W: Write + ?Sized>(
        &mut self,
        writer: &mut W,
        first: bool,
    ) -> io::Result<()> {
        writer.write_all(if first { b"\n" } else { b",\n" })?;
        self.indent(writer)
    }

    #[inline]
    fn end_array_value<W: Write + ?Sized>(&mut self, _writer: &mut W) -> io::Result<()> {
        self.has_value = true;
        Ok(())
    }

    #[inline]
    fn begin_object<W: Write + ?Sized>(&mut self, writer: &mut W) -> io::Result<()> {
        self.begin(writer, b"{")
    }

    #[inline]
    fn end_object<W: Write + ?Sized>(&mut self, writer: &mut W) -> io::Result<()> {
        self.end(writer, b"}")
    }

    #[inline]
    fn begin_object_key<W: Write + ?Sized>(
        &mut self,
        writer: &mut W,
        first: bool,
    ) -> io::Result<()> {
        self.begin_array_value(writer, first)
    }

    #[inline]
    fn begin_object_value<W: Write + ?Sized>(&mut self, writer: &mut W) -> io::Result<()> {
        writer.write_all(b": ")
    }

    #[inline]
    fn end_object_value<W: Write + ?Sized>(&mut self, _writer: &mut W) -> io::Result<()> {
        self.has_value = true;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Serialize;
    use serde_json::{Value, json};

    fn assert_parity<T: Serialize>(value: &T) {
        let mut bytes = Vec::new();
        value
            .serialize(&mut serde_json::Serializer::with_formatter(
                &mut bytes,
                Formatter::default(),
            ))
            .unwrap();
        assert_eq!(bytes, serde_json::to_vec_pretty(value).unwrap());
    }

    #[test]
    fn matches_standard_pretty_layout_and_scalar_encoding() {
        let controls: String = (0..=31).map(char::from).collect();
        for value in [
            json!(null),
            json!(true),
            json!([]),
            json!({}),
            json!([[], {}, [null, [], {}], {"empty": [], "object": {}}]),
            json!({"escaped\"key": controls, "unicode": "Café 🚀\u{2028}\u{2029}", "slashes": "\\/\""}),
            json!([i64::MIN, u64::MAX, -0.0, 1.25e-200, 1.25e200]),
        ] {
            assert_parity(&value);
        }
        assert_parity(&(Some(1), None::<u8>, (), f64::NAN, f64::INFINITY));
        #[derive(Serialize)]
        enum Variant {
            Unit,
            Newtype(u8),
            Tuple(bool, String),
            Struct { nested: Vec<Value> },
        }
        assert_parity(&vec![
            Variant::Unit,
            Variant::Newtype(4),
            Variant::Tuple(false, "text".into()),
            Variant::Struct {
                nested: vec![json!({}), json!([])],
            },
        ]);
    }

    #[test]
    fn matches_nested_and_deep_containers_across_indentation_blocks() {
        let mut value = json!({"leaf": "value"});
        for depth in 0..140 {
            value = if depth % 2 == 0 {
                json!([{}, value, []])
            } else {
                json!({"nested": value, "empty": []})
            };
            assert_parity(&value);
        }
    }

    struct LimitedWriter {
        bytes: Vec<u8>,
        remaining: usize,
    }
    impl Write for LimitedWriter {
        fn write(&mut self, input: &[u8]) -> io::Result<usize> {
            if self.remaining == 0 {
                return Err(io::Error::other("injected write failure"));
            }
            let count = input.len().min(3).min(self.remaining);
            self.bytes.extend_from_slice(&input[..count]);
            self.remaining -= count;
            Ok(count)
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn handles_short_writes_and_propagates_errors() {
        let value = json!({"data": ["escaped\ntext", {}, [1, 2, 3]]});
        let expected = serde_json::to_vec_pretty(&value).unwrap();
        let mut writer = LimitedWriter {
            bytes: Vec::new(),
            remaining: usize::MAX,
        };
        value
            .serialize(&mut serde_json::Serializer::with_formatter(
                &mut writer,
                Formatter::default(),
            ))
            .unwrap();
        assert_eq!(writer.bytes, expected);
        for remaining in 0..expected.len() {
            let mut writer = LimitedWriter {
                bytes: Vec::new(),
                remaining,
            };
            let error = value
                .serialize(&mut serde_json::Serializer::with_formatter(
                    &mut writer,
                    Formatter::default(),
                ))
                .unwrap_err();
            assert!(error.is_io());
            assert_eq!(writer.bytes, expected[..remaining]);
        }
    }
}
