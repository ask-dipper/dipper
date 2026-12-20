// A saved query can have 10,000 rows. Keep the rows used by the chat's
// number tags in their original JSON, so JavaScript still parses and checks
// them and the columns. Validate the remaining rows without storing cells.
use crate::rows::Cell;
use serde::de::{MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;
use std::fmt;

const SAVED_ROWS: usize = 500;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    #[serde(borrow)]
    result: Query<'a>,
    #[serde(rename = "asOf")]
    as_of: Option<&'a str>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Query<'a> {
    #[serde(borrow)]
    columns: &'a RawValue,
    #[serde(borrow, deserialize_with = "rows")]
    rows: Vec<&'a RawValue>,
    truncated: bool,
    // The display omits the total, but a present one must be numeric.
    #[serde(rename = "total", default, skip_serializing)]
    _total: f64,
}

struct Record;

impl<'de> Deserialize<'de> for Record {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_map(Record)
    }
}

impl<'de> Visitor<'de> for Record {
    type Value = Record;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an object of scalar cells")
    }
    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
        while map.next_entry::<&str, Cell<'de>>()?.is_some() {}
        Ok(Record)
    }
}

fn rows<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<&'de RawValue>, D::Error> {
    struct Read;
    impl<'de> Visitor<'de> for Read {
        type Value = Vec<&'de RawValue>;
        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("an array of rows")
        }
        fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Self::Value, S::Error> {
            let mut saved = Vec::with_capacity(SAVED_ROWS);
            while saved.len() < SAVED_ROWS {
                let Some(row) = seq.next_element::<&RawValue>()? else {
                    return Ok(saved);
                };
                saved.push(row);
            }
            while seq.next_element::<Record>()?.is_some() {}
            Ok(saved)
        }
    }
    deserializer.deserialize_seq(Read)
}

pub fn checked(input: &str, limit: u32) -> Option<String> {
    // Only accept the object envelope written by the query tool. Serde
    // can also decode arrays as structs. A change of display cap must fall back.
    if limit as usize != SAVED_ROWS || !input.starts_with(r#"{"result":{"#) {
        return None;
    }
    let envelope = serde_json::from_str::<Envelope>(input).ok()?;
    serde_json::to_string(&envelope).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(last: &str) -> String {
        let rows = r#"{"n":-0,"text":"a   b"},"#.repeat(500);
        format!(
            r#"{{"result":{{"columns":[],"rows":[{rows}{last}],"truncated":false,"total":501}},"asOf":"today"}}"#
        )
    }

    #[test]
    fn saves_just_the_visible_rows_without_rounding_or_rewriting_them() {
        let text = result(r#"{"a":true,"b":null,"c":1.23,"d":"escaped \"quote\""}"#);
        let preview = checked(&text, 500).unwrap();
        assert_eq!(preview.matches(r#"{"n":-0,"text":"a   b"}"#).count(), 500);
        assert!(preview.contains(r#""asOf":"today""#));
        assert!(!preview.contains("escaped"));
        assert!(checked(&text, 501).is_none());
    }

    #[test]
    fn checks_rows_past_the_cap_and_declines_other_envelopes() {
        for row in [
            "null",
            "[]",
            r#"{"n":{}}"#,
            r#"{"n":[1]}"#,
            r#"{"n":1e999}"#,
        ] {
            assert!(checked(&result(row), 500).is_none(), "{row}");
        }
        let input = result("{}");
        for other in [
            input.replace("501", "null"),
            input.replace("false", "null"),
            input.replace("501", "501,\"rows\":[]"),
            input.replace("\"today\"", "2"),
            input.replace("\"today\"", "null,\"result\":{}"),
            r#"{"result":[[],[],false]}"#.into(),
        ] {
            assert!(checked(&other, 500).is_none());
        }
    }
}
