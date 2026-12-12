// Cube repeats its field names in every JSON object. Keep the first header and
// append directly to each column, checking subsequent keys as we read them.
use serde::de::{DeserializeSeed, Error, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::{borrow::Cow, fmt};

#[derive(Deserialize, Serialize)]
#[serde(transparent)]
pub struct Text<'a>(#[serde(borrow)] Cow<'a, str>);

pub struct Field<'a> {
    pub name: &'a str,
    pub cells: Vec<Option<Text<'a>>>,
}

#[derive(Default)]
pub struct Rows<'a> {
    pub count: usize,
    pub fields: Vec<Field<'a>>,
}

impl Field<'_> {
    pub fn text(&self, row: usize) -> Option<&str> {
        self.cells[row].as_ref().map(|cell| cell.0.as_ref())
    }
}

impl Rows<'_> {
    // JSON.parse keeps the last occurrence of a repeated key.
    pub fn field(&self, name: &str) -> Option<&Field<'_>> {
        self.fields.iter().rfind(|field| field.name == name)
    }
}

struct ReadRows;

impl<'a, 'de: 'a> Deserialize<'de> for Rows<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_seq(ReadRows)
    }
}

impl<'de> Visitor<'de> for ReadRows {
    type Value = Rows<'de>;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("an array of Cube rows")
    }

    fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Self::Value, S::Error> {
        let mut rows = Rows::default();
        while seq.next_element_seed(&mut rows)?.is_some() {
            rows.count += 1;
        }
        Ok(rows)
    }
}

impl<'de> DeserializeSeed<'de> for &mut Rows<'de> {
    type Value = ();

    fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
        deserializer.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for &mut Rows<'de> {
    type Value = ();

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("an object of strings and nulls")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<(), M::Error> {
        if self.count == 0 {
            while let Some((name, cell)) = map.next_entry()? {
                self.fields.push(Field {
                    name,
                    cells: vec![cell],
                });
            }
            return Ok(());
        }
        for field in &mut self.fields {
            if map.next_key::<&str>()? != Some(field.name) {
                return Err(M::Error::custom("inconsistent Cube row"));
            }
            field.cells.push(map.next_value()?);
        }
        if map.next_key::<&str>()?.is_some() {
            return Err(M::Error::custom("extra Cube field"));
        }
        Ok(())
    }
}
