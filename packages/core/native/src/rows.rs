// Cube repeats its field names in every JSON object. Keep the first header and
// append directly to each column, checking subsequent keys as we read them.
use serde::de::{DeserializeSeed, Error, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::{borrow::Cow, fmt};

// Non-numeric columns cross the Node boundary as JSON. A number in one must
// defer the page to TypeScript, which preserves the original value's type.
#[derive(Serialize)]
#[serde(untagged)]
pub enum Cell<'a> {
    Null,
    Boolean(bool),
    Text(Cow<'a, str>),
    #[serde(skip_serializing)]
    Number(f64),
}

impl Cell<'_> {
    pub fn number(&self) -> Option<f64> {
        let value = match self {
            Self::Null | Self::Boolean(_) => return None,
            Self::Text(text) => text.parse().ok()?,
            Self::Number(value) => *value,
        };
        value.is_finite().then_some(value)
    }
}

// Read each token once and borrow unescaped strings from the response.
struct ReadCell;

impl<'de> Deserialize<'de> for Cell<'de> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(ReadCell)
    }
}

impl<'de> Visitor<'de> for ReadCell {
    type Value = Cell<'de>;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("a string, number, boolean or null")
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(Cell::Null)
    }

    fn visit_bool<E>(self, value: bool) -> Result<Self::Value, E> {
        Ok(Cell::Boolean(value))
    }

    fn visit_borrowed_str<E>(self, text: &'de str) -> Result<Self::Value, E> {
        Ok(Cell::Text(Cow::Borrowed(text)))
    }

    fn visit_str<E>(self, text: &str) -> Result<Self::Value, E> {
        Ok(Cell::Text(Cow::Owned(text.into())))
    }

    fn visit_i64<E>(self, value: i64) -> Result<Self::Value, E> {
        Ok(Cell::Number(value as f64))
    }

    fn visit_u64<E>(self, value: u64) -> Result<Self::Value, E> {
        Ok(Cell::Number(value as f64))
    }

    fn visit_f64<E>(self, value: f64) -> Result<Self::Value, E> {
        Ok(Cell::Number(value))
    }
}

pub struct Field<'a> {
    pub name: &'a str,
    pub cells: Vec<Cell<'a>>,
}

#[derive(Default)]
pub struct Rows<'a> {
    pub count: usize,
    pub fields: Vec<Field<'a>>,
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
        formatter.write_str("an object of strings, numbers, booleans and nulls")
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

// A time-based export can bypass gap filling only if its first page is
// actually full. Count array entries while skipping them, without retaining
// rows or inspecting column values before access has been checked.
pub fn count<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u32, D::Error> {
    struct Count;

    impl<'de> Visitor<'de> for Count {
        type Value = u32;

        fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
            formatter.write_str("an array of Cube rows")
        }

        fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<u32, S::Error> {
            let mut count = 0_u32;
            while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {
                count = count
                    .checked_add(1)
                    .ok_or_else(|| S::Error::custom("too many rows"))?;
            }
            Ok(count)
        }
    }
    deserializer.deserialize_seq(Count)
}
