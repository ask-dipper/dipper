//! Read one regular Cube /load page directly into whole rows of CSV. TypeScript checks
//! the annotation and decides which columns may be read. Anything outside this subset
//! goes back through the usual reader with the original bytes.
use napi_derive::napi;
use serde::de::{IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::value::RawValue;
use std::{borrow::Cow, fmt};

#[cfg(not(test))]
mod binding;
#[cfg(test)]
mod tests;

#[napi(object)]
pub struct Column {
    pub name: String,
    pub numeric: bool,
    pub zero: bool,
}

#[napi(object)]
pub struct Page {
    pub annotation: String,
    pub count: u32,
    pub chunks: Vec<String>,
}

#[derive(Deserialize)]
struct Reply<'a> {
    annotation: &'a RawValue,
    #[serde(borrow)]
    data: Vec<Row<'a>>,
    error: Option<IgnoredAny>,
    // Later pages don't request a total. Still check its type if Cube sends one.
    #[serde(default, rename = "total")]
    _total: f64,
}

// Cube sends numbers as strings. Borrow unescaped text and allocate only for JSON escapes.
#[derive(Deserialize)]
#[serde(transparent)]
struct Text<'a>(#[serde(borrow)] Cow<'a, str>);

struct Row<'a>(Vec<(&'a str, Option<Text<'a>>)>);

struct ReadRow;
impl<'a> Visitor<'a> for ReadRow {
    type Value = Row<'a>;

    fn expecting(&self, writer: &mut fmt::Formatter) -> fmt::Result {
        writer.write_str("an object of strings and nulls")
    }

    fn visit_map<M: MapAccess<'a>>(self, mut map: M) -> Result<Row<'a>, M::Error> {
        let mut row = Vec::with_capacity(8);
        while let Some(entry) = map.next_entry()? {
            row.push(entry);
        }
        Ok(Row(row))
    }
}

impl<'a, 'de: 'a> Deserialize<'de> for Row<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_map(ReadRow)
    }
}

fn render(input: &[u8], columns: &[Column], period: Option<&str>) -> Option<Page> {
    // serde also accepts a sequence for a struct. The Cube reply must be an object.
    if !input.trim_ascii_start().starts_with(b"{") {
        return None;
    }
    let reply: Reply = serde_json::from_slice(input).ok()?;
    if reply.error.is_some() {
        return None;
    }
    let mut page = Page {
        annotation: reply.annotation.get().into(),
        count: reply.data.len().try_into().ok()?,
        chunks: Vec::new(),
    };
    let Some(Row(first)) = reply.data.first() else {
        return Some(page);
    };
    // Project in query order. JSON.parse keeps the last occurrence of a repeated key.
    let positions: Vec<_> = columns
        .iter()
        .map(|column| first.iter().rposition(|(key, _)| *key == column.name))
        .collect();
    const CHUNK_BYTES: usize = 64 * 1024;
    let mut chunk = String::with_capacity(CHUNK_BYTES);
    let mut number = ryu_js::Buffer::new();
    for Row(row) in &reply.data {
        if row.len() != first.len() || row.iter().zip(first).any(|(a, b)| a.0 != b.0) {
            return None;
        }
        if let Some(value) = period {
            chunk.push_str(value);
        }
        for (index, (column, position)) in columns.iter().zip(&positions).enumerate() {
            if index > 0 || period.is_some() {
                chunk.push(',');
            }
            let value = position.and_then(|i| row[i].1.as_ref());
            match value {
                None if column.zero => chunk.push('0'),
                None => (),
                Some(Text(text)) if column.numeric => {
                    let value: f64 = text.parse().ok()?;
                    if !value.is_finite() {
                        return None;
                    }
                    chunk.push_str(number.format_finite(value));
                }
                Some(Text(text)) => field(&mut chunk, text),
            }
        }
        chunk.push_str("\r\n");
        if chunk.len() >= CHUNK_BYTES {
            page.chunks.push(chunk);
            chunk = String::with_capacity(CHUNK_BYTES);
        }
    }
    if !chunk.is_empty() {
        page.chunks.push(chunk);
    }
    Some(page)
}

// Keep the browser's apps/csv.ts quoting and spreadsheet formula protection.
fn field(out: &mut String, text: &str) {
    let quoted = text.contains([',', '"', '\r', '\n']);
    if quoted {
        out.push('"');
    }
    if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        out.push('\'');
    }
    if text.contains('"') {
        out.push_str(&text.replace('"', "\"\""));
    } else {
        out.push_str(text);
    }
    if quoted {
        out.push('"');
    }
}
