//! Read one regular Cube /load page directly into CSV or SQL columns. TypeScript checks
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

struct Projection<'a> {
    annotation: &'a str,
    rows: Vec<Row<'a>>,
    positions: Vec<Option<usize>>,
}

impl Row<'_> {
    fn text(&self, position: Option<usize>) -> Option<&str> {
        position.and_then(|i| self.0[i].1.as_ref().map(|text| text.0.as_ref()))
    }
}

fn project<'a>(input: &'a [u8], columns: &[Column]) -> Option<Projection<'a>> {
    // serde also accepts a sequence for a struct. The Cube reply must be an object.
    if !input.trim_ascii_start().starts_with(b"{") {
        return None;
    }
    let reply: Reply = serde_json::from_slice(input).ok()?;
    if reply.error.is_some() {
        return None;
    }
    let first = reply.data.first().map_or(&[][..], |row| &row.0[..]);
    for Row(row) in &reply.data {
        if row.len() != first.len() || row.iter().zip(first).any(|(a, b)| a.0 != b.0) {
            return None;
        }
    }
    // Project in query order. JSON.parse keeps the last occurrence of a repeated key.
    let positions = columns
        .iter()
        .map(|column| first.iter().rposition(|(key, _)| *key == column.name))
        .collect();
    Some(Projection {
        annotation: reply.annotation.get(),
        rows: reply.data,
        positions,
    })
}

fn finite(text: &str) -> Option<f64> {
    let value: f64 = text.parse().ok()?;
    value.is_finite().then_some(value)
}

fn render(input: &[u8], columns: &[Column], period: Option<&str>) -> Option<Page> {
    let data = project(input, columns)?;
    let mut page = Page {
        annotation: data.annotation.into(),
        count: data.rows.len().try_into().ok()?,
        chunks: Vec::new(),
    };
    const CHUNK_BYTES: usize = 64 * 1024;
    let mut chunk = String::with_capacity(CHUNK_BYTES);
    let mut number = ryu_js::Buffer::new();
    for row in &data.rows {
        if let Some(value) = period {
            chunk.push_str(value);
        }
        for (index, (column, position)) in columns.iter().zip(&data.positions).enumerate() {
            if index > 0 || period.is_some() {
                chunk.push(',');
            }
            match row.text(*position) {
                None if column.zero => chunk.push('0'),
                None => (),
                Some(text) if column.numeric => chunk.push_str(number.format_finite(finite(text)?)),
                Some(text) => field(&mut chunk, text),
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

// One Node-API value per column. All Cube numbers must be finite, so NaN is
// unambiguous as a null. Text travels as a single JSON array, including its nulls.
pub enum Values {
    Numbers(Vec<f64>),
    Text(String),
}

pub struct Batch {
    pub annotation: String,
    pub count: u32,
    pub fields: Vec<Values>,
}

fn read_columns(input: &[u8], columns: &[Column]) -> Option<Batch> {
    let data = project(input, columns)?;
    let mut fields = Vec::with_capacity(columns.len());
    for (column, position) in columns.iter().zip(data.positions) {
        let cells = data.rows.iter().map(|row| row.text(position));
        if column.numeric {
            let mut numbers = Vec::with_capacity(data.rows.len());
            for cell in cells {
                numbers.push(match cell {
                    Some(text) => finite(text)?,
                    None => f64::NAN,
                });
            }
            fields.push(Values::Numbers(numbers));
        } else {
            let text = serde_json::to_string(&cells.collect::<Vec<_>>()).ok()?;
            fields.push(Values::Text(text));
        }
    }
    Some(Batch {
        annotation: data.annotation.into(),
        count: data.rows.len().try_into().ok()?,
        fields,
    })
}
