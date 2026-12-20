// The server accepts quotes inside plain fields. Only a quote at the start
// of a field opens a quoted field. Match dbt/seed-csv.ts on all line endings.
use napi_derive::napi;

// Store slices until the caller actually needs a decoded value. An escaped
// quote in a row beyond the preview should not allocate a string.
enum Field<'a> {
    Plain(&'a str),
    Escaped(&'a str),
}

impl Field<'_> {
    fn value(&self) -> String {
        match self {
            Self::Plain(text) => (*text).to_owned(),
            Self::Escaped(text) => text.replace("\"\"", "\""),
        }
    }
}

fn quoted(input: &str) -> Option<(Field<'_>, &str)> {
    let mut from = 0;
    loop {
        let close = from + input[from..].find('"')?;
        let rest = &input[close + 1..];
        if !rest.starts_with('"') {
            let value = &input[..close];
            let field = if from == 0 {
                Field::Plain(value)
            } else {
                Field::Escaped(value)
            };
            return Some((field, rest));
        }
        from = close + 2;
    }
}

fn field(input: &str) -> Option<(Field<'_>, &str)> {
    if let Some(rest) = input.strip_prefix('"') {
        return quoted(rest);
    }
    let end = input
        .bytes()
        .position(|b| matches!(b, b',' | b'\n' | b'\r'))
        .unwrap_or(input.len());
    let (value, rest) = input.split_at(end);
    Some((Field::Plain(value), rest))
}

fn read_row<'a>(mut input: &'a str, row: &mut Vec<Field<'a>>) -> Option<&'a str> {
    row.clear();
    loop {
        let (value, rest) = field(input)?;
        row.push(value);
        match rest.as_bytes().first() {
            None => return Some(rest),
            Some(b',') => input = &rest[1..],
            Some(b'\n') => return Some(&rest[1..]),
            Some(b'\r') => return Some(rest.strip_prefix("\r\n").unwrap_or(&rest[1..])),
            _ => return None,
        }
    }
}

// Reuse a single row buffer, counting blank records only when a later record
// proves they are internal. Quoted empty strings are blank too.
fn scan<'a>(text: &'a str, mut visit: impl FnMut(&[Field<'a>])) -> Option<()> {
    let mut input = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut row = Vec::new();
    let mut blanks = 0;
    while !input.is_empty() {
        input = read_row(input, &mut row)?;
        if matches!(row.as_slice(), [Field::Plain("")]) {
            blanks += 1;
            continue;
        }
        for _ in 0..blanks {
            visit(&[Field::Plain("")]);
        }
        blanks = 0;
        visit(&row);
    }
    Some(())
}

#[napi(object, object_from_js = false)]
#[derive(Default)]
pub struct Preview {
    pub header: Vec<String>,
    pub first_rows: Vec<Vec<String>>,
    pub rows: u32,
}

// A syntax error anywhere, even after the sample, sends the original text
// back to the normal parser for its row-specific error message.
pub fn preview(text: &str, limit: u32) -> Option<Preview> {
    let mut sample = Preview::default();
    scan(text, |row| {
        let copy = || row.iter().map(Field::value).collect();
        if sample.header.is_empty() {
            sample.header = copy();
        } else {
            if sample.rows < limit {
                sample.first_rows.push(copy());
            }
            sample.rows += 1;
        }
    })?;
    Some(sample)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_records_after_the_preview_and_only_strips_trailing_blank_rows() {
        let input = "\u{feff}a,b\r\n1,\"x,\"\"é\"\"\ny\"\r\n\n3,\n,\r\"\"\n\r\n";
        let sample = preview(input, 2).unwrap();
        assert_eq!(sample.header, ["a", "b"]);
        assert_eq!(sample.rows, 4);
        assert_eq!(sample.first_rows, [vec!["1", "x,\"é\"\ny"], vec![""]]);
        let empty = preview("a\n\n", 5).unwrap();
        assert_eq!(empty.header, ["a"]);
        assert_eq!(empty.rows, 0);
        assert!(empty.first_rows.is_empty());
        assert!(preview("\r\n\"\"\n", 0).unwrap().header.is_empty());
    }

    #[test]
    fn rejects_broken_quotes_beyond_the_preview_but_allows_quotes_in_plain_text() {
        for tail in ["\"not closed", "\"closed\"bad", "\":\"\""] {
            assert!(preview(&format!("h\nfirst\n{tail}"), 1).is_none());
        }
        let sample = preview("a,b\r1,a\"\"b\r2,", 5).unwrap();
        assert_eq!(sample.first_rows, [["1", "a\"\"b"], ["2", ""]]);
    }
}
