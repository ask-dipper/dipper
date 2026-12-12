// Keep parsing and formatting off Node's event loop. The private response buffer stays
// alive until Node gets the chunks, and is still available for the TypeScript fallback.
use super::{render, Column, Page};
use napi::{
    bindgen_prelude::{AsyncTask, Buffer},
    Env, Result, Task,
};
use napi_derive::napi;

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
