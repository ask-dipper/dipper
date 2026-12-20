// Keep parsing and formatting off Node's event loop. The private response buffer stays
// alive until Node gets the chunks, and is still available for the TypeScript fallback.
use super::{read_columns, render, Batch, Column, Header, Page, Values};
use napi::{
    bindgen_prelude::{
        AsyncTask, BigInt64Array, Buffer, Either, Float64Array, Uint32Array, Uint8Array,
    },
    Env, Result, Task,
};
use napi_derive::napi;

pub struct Inspect(Buffer);

#[napi]
pub fn read_header(input: Buffer) -> AsyncTask<Inspect> {
    AsyncTask::new(Inspect(input))
}

impl Task for Inspect {
    type Output = Option<Header>;
    type JsValue = Option<Header>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(super::read_header(&self.0))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

pub struct Render {
    input: Buffer,
    columns: Vec<Column>,
    period: Option<String>,
}

#[napi]
pub fn render_csv(
    input: Buffer,
    columns: Vec<Column>,
    period: Option<String>,
) -> AsyncTask<Render> {
    AsyncTask::new(Render {
        input,
        columns,
        period,
    })
}

impl Task for Render {
    type Output = Option<Page>;
    type JsValue = Option<Page>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(render(&self.input, &self.columns, self.period.as_deref()))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

pub struct Read {
    input: Buffer,
    columns: Vec<Column>,
}

#[napi(object, object_from_js = false)]
pub struct Table {
    pub annotation: String,
    pub used_rollup: bool,
    pub count: u32,
    pub fields: Vec<Either<Float64Array, String>>,
}

#[napi]
pub fn read_table(input: Buffer, columns: Vec<Column>) -> AsyncTask<Read> {
    AsyncTask::new(Read { input, columns })
}

impl Task for Read {
    type Output = Option<Batch>;
    type JsValue = Option<Table>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(read_columns(&self.input, &self.columns))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output.map(|batch| Table {
            annotation: batch.annotation,
            used_rollup: batch.used_rollup,
            count: batch.count,
            fields: batch
                .fields
                .into_iter()
                .map(|values| match values {
                    Values::Numbers(numbers) => Either::A(numbers.into()),
                    Values::Json(json) => Either::B(json),
                })
                .collect(),
        }))
    }
}

// The graph contains only reference coordinates from the engine. Return one flag
// per formula, in the same order as the caller's list.
#[napi]
pub fn trace_workbook(areas: Uint32Array, counts: Uint32Array, changes: u32) -> Option<Uint8Array> {
    super::workbook::affected(&areas, &counts, changes).map(Into::into)
}

#[napi]
pub fn preview_csv(text: String, limit: u32) -> Option<super::csv::Preview> {
    super::csv::preview(&text, limit)
}

#[napi]
pub fn prepare_seed(text: String, limit: u32) -> Option<super::csv::Prepared> {
    super::csv::prepare(&text, limit)
}

#[napi]
pub fn find_seed_rows(
    text: String,
    fields: Vec<u32>,
    expected: Vec<String>,
    omit: u32,
) -> Option<super::csv::Matches> {
    super::csv::find(&text, &fields, &expected, omit)
}

// A comparison may index two full attachments. Run it off the event loop
// so other conversations and requests can continue while the draft opens.
pub struct Compare {
    before: String,
    after: String,
    limit: u32,
    key: Option<Vec<u32>>,
}

#[napi]
pub fn compare_seeds(
    before: String,
    after: String,
    limit: u32,
    key: Option<Vec<u32>>,
) -> AsyncTask<Compare> {
    AsyncTask::new(Compare {
        before,
        after,
        key,
        limit,
    })
}

impl Task for Compare {
    type Output = Option<super::seed::Comparison>;
    type JsValue = Option<super::seed::Comparison>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(super::seed::compare(
            &self.before,
            &self.after,
            self.key.as_deref(),
            self.limit,
        ))
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

// Return one JSON value. The caller applies the same schema as for hand-written YAML.
#[napi]
pub fn source_declarations(text: String) -> Option<String> {
    super::declarations::read(&text)
}

#[napi]
pub fn query_preview(text: String, limit: u32) -> Option<String> {
    super::transcript::checked(&text, limit)
}

#[napi]
pub fn read_cells(text: String) -> Option<super::cells::Block> {
    super::cells::read(&text)
}

#[napi]
pub fn sql_times(values: BigInt64Array, unit: String) -> Option<String> {
    super::sql_time::format(&values, &unit)
}

#[napi]
pub fn mart_words(sql: napi::bindgen_prelude::Utf16String, names: Vec<String>) -> Vec<String> {
    super::mart_words::matches(&sql, &names)
}
