// The server accepts quotes inside plain fields. Only a quote at the start
// of a field opens a quoted field. Match dbt/seed-csv.ts on all line endings.
use napi_derive::napi;
use std::borrow::Cow;

// Store slices until the caller actually needs a decoded value. An escaped
// quote in a row beyond the preview should not allocate a string.
pub(super) enum Field<'a> {
    Plain(&'a str),
    Escaped(&'a str),
}

impl<'a> Field<'a> {
    pub(super) fn decoded(&self) -> Cow<'a, str> {
        match self {
            Self::Plain(text) => Cow::Borrowed(text),
            Self::Escaped(text) => Cow::Owned(text.replace("\"\"", "\"")),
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

fn contents(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

// A comparison needs both headers before reading either table's records.
pub(super) fn split_header(text: &str) -> Option<(Preview, &str)> {
    let mut row = Vec::new();
    let mut header = Preview::default();
    let rest = read_row(contents(text), &mut row)?;
    if matches!(row.as_slice(), [Field::Plain("")]) {
        return None;
    }
    header.push(&row, 0);
    Some((header, rest))
}

// Reuse a single row buffer, counting blank records only when a later record
// proves they are internal. Quoted empty strings are blank too.
pub(super) fn scan<'a>(
    mut input: &'a str,
    mut visit: impl FnMut(&[Field<'a>]) -> Option<()>,
) -> Option<()> {
    let mut row = Vec::new();
    let mut blanks = 0;
    while !input.is_empty() {
        input = read_row(input, &mut row)?;
        if matches!(row.as_slice(), [Field::Plain("")]) {
            blanks += 1;
            continue;
        }
        for _ in 0..blanks {
            visit(&[Field::Plain("")])?;
        }
        blanks = 0;
        visit(&row)?;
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

impl Preview {
    pub(super) fn push(&mut self, row: &[Field], limit: u32) {
        let copy = || {
            row.iter()
                .map(|field| field.decoded().into_owned())
                .collect()
        };
        if self.header.is_empty() {
            self.header = copy();
        } else {
            if self.rows < limit {
                self.first_rows.push(copy());
            }
            self.rows += 1;
        }
    }
}

// A syntax error anywhere, even after the sample, sends the original text
// back to the normal parser for its row-specific error message.
pub fn preview(text: &str, limit: u32) -> Option<Preview> {
    let mut sample = Preview::default();
    scan(contents(text), |row| {
        sample.push(row, limit);
        Some(())
    })?;
    Some(sample)
}

#[napi(object, object_from_js = false)]
pub struct Prepared {
    pub summary: Preview,
    pub text: String,
}

// Quotes inside a quoted field are already doubled. Literal quotes in an
// unquoted field must be doubled when writing the normalized seed.
fn write_value(out: &mut String, value: &Field) {
    match value {
        Field::Plain(text) if text.contains('"') => {
            out.push('"');
            out.push_str(&text.replace('"', "\"\""));
            out.push('"');
        }
        Field::Plain(text) if !text.contains([',', '\r', '\n']) => out.push_str(text),
        Field::Escaped(text) | Field::Plain(text) => {
            out.push('"');
            out.push_str(text);
            out.push('"');
        }
    }
}

pub fn prepare(text: &str, limit: u32) -> Option<Prepared> {
    let mut summary = Preview::default();
    let mut normalized = String::with_capacity(text.len());
    scan(contents(text), |row| {
        summary.push(row, limit);
        if row.len() != summary.header.len() {
            return None;
        }
        for (index, value) in row.iter().enumerate() {
            if index > 0 {
                normalized.push(',');
            }
            write_value(&mut normalized, value);
        }
        normalized.push('\n');
        Some(())
    })?;
    Some(Prepared {
        summary,
        text: normalized,
    })
}

#[napi(object, object_from_js = false)]
#[derive(Default)]
pub struct Matches {
    pub count: u32,
    pub offset: u32,
    pub values: Vec<String>,
}

// Search an already normalized seed for an exact record. Save only the first
// match and its position in the JS string. Offset zero is always the header.
// A duplicate check may omit the record the caller is editing.
pub fn find(text: &str, fields: &[u32], expected: &[String], omit: u32) -> Option<Matches> {
    let mut row = Vec::new();
    let mut input = read_row(text, &mut row)?;
    let width = row.len();
    if fields.is_empty()
        || fields.len() != expected.len()
        || fields.iter().any(|&i| i as usize >= width)
    {
        return None;
    }
    let mut found = Matches::default();
    let (mut last, mut offset) = (0, 0);
    while !input.is_empty() {
        let start = text.len() - input.len();
        input = read_row(input, &mut row)?;
        if row.len() != width {
            return None;
        }
        if !fields
            .iter()
            .zip(expected)
            .all(|(&i, value)| row[i as usize].decoded() == *value)
        {
            continue;
        }
        // Only count a prefix once, even when thousands of rows match.
        offset += u32::try_from(text[last..start].encode_utf16().count()).ok()?;
        last = start;
        if offset == omit {
            continue;
        }
        if found.count == 0 {
            found.offset = offset;
            found.values = row
                .iter()
                .map(|field| field.decoded().into_owned())
                .collect();
        }
        found.count += 1;
    }
    Some(found)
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

#[cfg(test)]
mod seed_tests {
    use super::*;

    #[test]
    fn seed_csv_canonicalizes_only_as_the_existing_writer_does() {
        let input = "\u{feff}\"a\",b,c\r\n\"ordinary\",a\"b,\"x,\"\"y\"\"\r\nz\"\r1,,3\r\n\n";
        let normalized = prepare(input, 1).unwrap();
        assert_eq!(
            normalized.text,
            "a,b,c\nordinary,\"a\"\"b\",\"x,\"\"y\"\"\r\nz\"\n1,,3\n"
        );
        assert_eq!(normalized.summary.rows, 2);
        assert_eq!(
            normalized.summary.first_rows,
            [["ordinary", "a\"b", "x,\"y\"\r\nz"]]
        );
        assert_eq!(prepare("tag\n", 5).unwrap().text, "tag\n");
    }

    #[test]
    fn locates_a_single_record_with_javascript_string_offsets() {
        let text = "id,area,note\n🍊,a,\"up\nthere\"\n2,b,\"a\"\"b\"\n2,c,new\n";
        let first = find(text, &[0], &["2".into()], 0).unwrap();
        assert_eq!(first.count, 2);
        assert_eq!(first.values, ["2", "b", "a\"b"]);
        assert_eq!(
            first.offset as usize,
            "id,area,note\n🍊,a,\"up\nthere\"\n".encode_utf16().count()
        );
        let other = find(text, &[0], &["2".into()], first.offset).unwrap();
        assert_eq!(other.count, 1);
        assert_eq!(other.values, ["2", "c", "new"]);
        assert_eq!(
            find(text, &[0], &["2".into()], other.offset).unwrap().count,
            1
        );
        let empty = find(text, &[0, 1], &["2".into(), "c".into()], other.offset).unwrap();
        assert_eq!(empty.count, 0);
        assert!(find(text, &[3], &["no".into()], 0).is_none());
        assert!(find(text, &[0], &[], 0).is_none());
    }

    #[test]
    fn a_late_width_or_syntax_error_defers_the_entire_seed() {
        for last in ["one", "1,2,3", "\"a\"oops,b", "1,\""] {
            assert!(prepare(&format!("a,b\n1,2\n{last}"), 1).is_none());
        }
    }
}
