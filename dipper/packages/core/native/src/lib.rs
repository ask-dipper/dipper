//! Optional operations for large Cube replies, chat, workbooks and dbt files.
//! TypeScript retains access checks and falls back to the original input
//! whenever an operation declines a document or an unsupported value.
use napi_derive::napi;
use rows::{Cell, Rows};
use serde::de::IgnoredAny;
use serde::Deserialize;
use serde_json::value::RawValue;

mod cells;
mod csv;
mod declarations;
mod rows;
mod seed;
mod sql_time;
mod transcript;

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
    pub used_rollup: bool,
    pub count: u32,
    pub chunks: Vec<String>,
}

#[derive(Deserialize)]
struct Reply<'a> {
    annotation: &'a RawValue,
    #[serde(borrow)]
    data: Rows<'a>,
    error: Option<IgnoredAny>,
    #[serde(default, rename = "usedPreAggregations")]
    rollups: serde_json::Value,
    // Later pages don't request a total. Still check its type if Cube sends one.
    #[serde(default, rename = "total")]
    _total: f64,
}

impl Reply<'_> {
    // Match Object.keys on a non-null object in client.ts. Cube can send an
    // empty object even on a miss.
    fn used_rollup(&self) -> bool {
        match &self.rollups {
            serde_json::Value::Object(fields) => !fields.is_empty(),
            serde_json::Value::Array(items) => !items.is_empty(),
            _ => false,
        }
    }
}

fn object<'a, T: Deserialize<'a>>(input: &'a [u8]) -> Option<T> {
    // serde also accepts a sequence for a struct. The Cube reply must be an object.
    if !input.trim_ascii_start().starts_with(b"{") {
        return None;
    }
    serde_json::from_slice(input).ok()
}

#[napi(object, object_from_js = false)]
pub struct Header {
    pub count: u32,
    pub annotation: String,
    pub total: Option<u32>,
}

// Interactive queries may omit the count. A present null is still invalid.
fn present_total<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<u32>, D::Error> {
    u32::deserialize(input).map(Some)
}

// Skip the rows without allocating them. Only after TypeScript checks the
// columns and access can the normal page reader validate and render those rows.
fn read_header(input: &[u8]) -> Option<Header> {
    #[derive(Deserialize)]
    struct Preview<'a> {
        #[serde(rename = "data", deserialize_with = "rows::count")]
        count: u32,
        #[serde(borrow)]
        annotation: &'a RawValue,
        #[serde(default, deserialize_with = "present_total")]
        total: Option<u32>,
        error: Option<IgnoredAny>,
    }
    let reply: Preview = object(input)?;
    reply.error.is_none().then(|| Header {
        count: reply.count,
        annotation: reply.annotation.get().into(),
        total: reply.total,
    })
}

fn read_reply(input: &[u8]) -> Option<Reply<'_>> {
    let reply: Reply = object(input)?;
    reply.error.is_none().then_some(reply)
}

fn render(input: &[u8], columns: &[Column], period: Option<&str>) -> Option<Page> {
    let reply = read_reply(input)?;
    let projected: Vec<_> = columns
        .iter()
        .map(|column| (column, reply.data.field(&column.name)))
        .collect();
    let mut page = Page {
        annotation: reply.annotation.get().into(),
        used_rollup: reply.used_rollup(),
        count: reply.data.count.try_into().ok()?,
        chunks: Vec::new(),
    };
    const CHUNK_BYTES: usize = 64 * 1024;
    let mut chunk = String::with_capacity(CHUNK_BYTES);
    let mut number = ryu_js::Buffer::new();
    for row in 0..reply.data.count {
        if let Some(value) = period {
            chunk.push_str(value);
        }
        for (index, (column, values)) in projected.iter().enumerate() {
            if index > 0 || period.is_some() {
                chunk.push(',');
            }
            match values.map_or(&Cell::Null, |v| &v.cells[row]) {
                Cell::Null if column.zero => chunk.push('0'),
                Cell::Null => (),
                cell if column.numeric => chunk.push_str(number.format_finite(cell.number()?)),
                Cell::Boolean(value) => chunk.push_str(if *value { "true" } else { "false" }),
                Cell::Text(text) => field(&mut chunk, text),
                Cell::Number(_) => return None,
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
// unambiguous as a null. Only a dictionary needs a second array of row codes.
pub enum Values {
    Numbers(Vec<f64>),
    Json(String),
    Dictionary { labels: String, ids: Vec<u16> },
}

// A grouped result may repeat each day, region or category thousands of
// times. Intern those labels once per page; leave unique IDs as a JSON array.
fn dictionary(cells: &[Cell<'_>]) -> Option<Values> {
    if cells.len() < 1024 {
        return None;
    }
    let limit = (cells.len() / 8).min(1024);
    // A probe on the first non-null label avoids building a throwaway
    // dictionary for unique IDs, even if nulls come first in the sort.
    let mut sample = cells.iter().filter_map(|cell| match cell {
        Cell::Text(value) => Some(value.as_ref()),
        _ => None,
    });
    if let Some(first) = sample.next() {
        if !sample.take(limit).any(|text| text == first) {
            return None;
        }
    }
    let mut lookup = std::collections::HashMap::new();
    let mut labels = Vec::new();
    let mut ids = Vec::with_capacity(cells.len());
    let mut last = 0;
    for cell in cells {
        let label = match cell {
            Cell::Text(value) => Some(value.as_ref()),
            Cell::Null => None,
            _ => return None,
        };
        // In a fixed-order page, equal values often form a run.
        if labels.get(last) != Some(&label) {
            last = *lookup.entry(label).or_insert_with(|| {
                labels.push(label);
                labels.len() - 1
            });
            if labels.len() > limit {
                return None;
            }
        }
        ids.push(u16::try_from(last).ok()?);
    }
    Some(Values::Dictionary {
        labels: serde_json::to_string(&labels).ok()?,
        ids,
    })
}

pub struct Batch {
    pub annotation: String,
    pub used_rollup: bool,
    pub count: u32,
    pub fields: Vec<Values>,
}

fn read_columns(input: &[u8], columns: &[Column]) -> Option<Batch> {
    let reply = read_reply(input)?;
    let mut fields = Vec::with_capacity(columns.len());
    for column in columns {
        let values = reply.data.field(&column.name);
        if column.numeric {
            let mut numbers = Vec::with_capacity(reply.data.count);
            if let Some(field) = values {
                for cell in &field.cells {
                    numbers.push(match cell {
                        Cell::Null => f64::NAN,
                        _ => cell.number()?,
                    });
                }
            } else {
                numbers.resize(reply.data.count, f64::NAN);
            }
            fields.push(Values::Numbers(numbers));
        } else {
            if let Some(encoded) = values.and_then(|field| dictionary(&field.cells)) {
                fields.push(encoded);
                continue;
            }
            let text = match values {
                Some(field) => serde_json::to_string(&field.cells),
                // A missing field is null in every row. Serde encodes () as JSON null.
                None => serde_json::to_string(&vec![(); reply.data.count]),
            };
            fields.push(Values::Json(text.ok()?));
        }
    }
    Some(Batch {
        annotation: reply.annotation.get().into(),
        used_rollup: reply.used_rollup(),
        count: reply.data.count.try_into().ok()?,
        fields,
    })
}
