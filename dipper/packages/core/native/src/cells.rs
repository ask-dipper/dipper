// Large generated workbooks spend most of their read time building thousands
// of YAML map nodes and checking each address against every preceding one.
// Recognize only a complete block of ordinary cells. The host still parses
// the surrounding YAML, verifies the position and checks the app schema.
use napi_derive::napi;
use std::collections::HashSet;
use std::fmt::Write;

#[napi(object, object_from_js = false)]
pub struct Block {
    pub data: String,
    pub offset: u32,
}

#[napi(object, object_from_js = false)]
pub struct Workbook {
    pub yaml: String,
    pub blocks: Vec<Block>,
}

fn address(text: &str) -> bool {
    let Some(n) = text.find(|c: char| c.is_ascii_digit()) else {
        return false;
    };
    (1..=2).contains(&n)
        && text[..n].bytes().all(|byte| byte.is_ascii_uppercase())
        && text.len() - n <= 4
        && text.as_bytes()[n] != b'0'
        && text[n..].bytes().all(|byte| byte.is_ascii_digit())
}

// YAML 1.2 uses parseFloat for decimals and exponent notation. Pass the
// original spelling through to JSON.parse. Keep long integers on YAML's
// parseInt path, which can round differently.
fn number(value: &str) -> bool {
    (value.len() <= 16 || value.contains(['.', 'e', 'E']))
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b'+' | b'.' | b'e' | b'E'))
        && serde_json::from_str::<f64>(value).is_ok()
}

// Dates, times and number formats from imported cells may start with a
// digit. These separators rule out every YAML 1.2 number, including 1e-5.
fn text_start(s: &str) -> bool {
    if s.as_bytes()[0].is_ascii_digit() {
        return s.contains(['%', '/', ':', ','])
            || s.trim_start_matches(|c: char| c.is_ascii_digit())
                .starts_with('-');
    }
    s.starts_with(char::is_alphabetic) || s.starts_with(['=', '_', '$'])
}

// Quoted strings without escapes, and single-line plain strings that YAML 1.2
// cannot interpret as booleans, numbers, comments, tags or null.
fn literal(s: &str) -> Option<&str> {
    if s.is_empty()
        || s.chars().any(char::is_control)
        || s.contains(['\u{feff}', '\u{2028}', '\u{2029}'])
    {
        return None;
    }
    if let Some(quoted) = s.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        return (!quoted.contains(['"', '\\'])).then_some(quoted);
    }
    if !text_start(s)
        || s.contains(" #")
        || s.contains(": ")
        || s.ends_with([':', ' '])
        || ["null", "true", "false"]
            .iter()
            .any(|key| key.eq_ignore_ascii_case(s))
    {
        return None;
    }
    Some(s)
}

// Each key is from the fixed list below. Escape free text through serde.
fn field(out: &mut String, key: &str, value: &str) -> Option<()> {
    write!(out, "\"{key}\":").ok()?;
    match key {
        "value" | "bold" | "italic" | "underline" | "strike"
            if matches!(value, "true" | "false") =>
        {
            out.push_str(value)
        }
        "value" | "size" if number(value) => out.push_str(value),
        "formula" | "text" | "format" | "align" | "vertical" | "wrap" | "fill" | "color" => {
            let text = literal(value)?;
            out.push_str(&serde_json::to_string(text).ok()?);
        }
        _ => return None,
    }
    Some(())
}

fn read_map(mut rest: &str) -> Option<(String, &str, usize)> {
    let mut data = String::from("{");
    let mut seen = HashSet::new();
    let mut keys = Vec::new();
    while rest.starts_with("        ") {
        let (head, tail) = rest.split_once('\n')?;
        let name = head.strip_prefix("        ")?.strip_suffix(':')?;
        if !address(name) || !seen.insert(name) {
            return None;
        }
        if seen.len() > 1 {
            data.push(',');
        }
        write!(data, "\"{name}\":{{").ok()?;
        rest = tail;
        keys.clear();
        while let Some(fields) = rest.strip_prefix("          ") {
            let (field_text, after) = fields.split_once('\n')?;
            let (key, s) = field_text.split_once(": ")?;
            if keys.contains(&key) {
                return None;
            }
            if !keys.is_empty() {
                data.push(',');
            }
            field(&mut data, key, s)?;
            keys.push(key);
            rest = after;
        }
        if keys.is_empty() {
            return None;
        }
        data.push('}');
    }
    if seen.is_empty() {
        return None;
    }
    data.push('}');
    // A blank, extra-indented line or comment might belong to the last cell.
    if !rest.is_empty() {
        let following = rest.trim_start_matches(' ');
        if rest.len() - following.len() > 6
            || following.is_empty()
            || following.starts_with('#')
            || following.starts_with(char::is_whitespace)
        {
            return None;
        }
    }
    Some((data, rest, seen.len()))
}

// Copy the surrounding YAML once. Offsets point at the opening braces
// of the empty maps in that shorter document, in JavaScript code units.
pub fn read(mut rest: &str) -> Option<Workbook> {
    const MARKER: &str = "\n      cells:\n";
    const EMPTY: &str = "        {}\n";
    let mut yaml = String::new();
    let mut blocks = Vec::new();
    let mut count = 0;
    let mut offset = 0;
    while let Some((before, cells)) = rest.split_once(MARKER) {
        yaml.push_str(before);
        yaml.push_str(MARKER);
        offset += before.encode_utf16().count() + MARKER.len();
        rest = cells;
        if let Some((data, tail, size)) = read_map(cells) {
            blocks.push(Block {
                data,
                offset: (offset + EMPTY.find('{')?).try_into().ok()?,
            });
            yaml.push_str(EMPTY);
            offset += EMPTY.len();
            count += size;
            rest = tail;
        }
    }
    yaml.push_str(rest);
    // A literal ampersand in a checked cell is ordinary text. Keep
    // anchors and aliases anywhere else together in the full YAML reader.
    if count < 300 || yaml.contains('&') {
        return None;
    }
    Some(Workbook { yaml, blocks })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn block(last: &str) -> String {
        let mut s = String::new();
        for i in 1..=500 {
            s += &format!("        A{i}:\n          formula: =SUM(B{i}:C{i})\n");
        }
        s + last + "  ranges: []\n"
    }

    #[test]
    fn keeps_the_order_and_returns_the_unconsumed_yaml() {
        let source = block("        B1:\n          text: Sales 🧶\n          bold: true\n        C1:\n          value: -0.25\n");
        let (data, tail, _) = read_map(&source).unwrap();
        assert_eq!(tail, "  ranges: []\n");
        let cells: serde_json::Value = serde_json::from_str(&data).unwrap();
        assert_eq!(cells["A500"]["formula"], "=SUM(B500:C500)");
        assert_eq!(cells["B1"], json!({"text":"Sales 🧶","bold":true}));
        assert_eq!(cells["C1"]["value"], -0.25);
        assert!(data.find("A500").unwrap() < data.find("Sales").unwrap());
    }

    #[test]
    fn imports_formats_dates_and_decimal_values_without_changing_their_spelling() {
        let source = block(concat!(
            "        B1:\n          value: 0.000009999999999999999\n          format: 0.00%\n",
            "        C1:\n          value: -1.5e-8\n          format: $#,##0.00\n",
            "        D1:\n          text: 2026-12-28\n",
            "        E1:\n          text: Électricité\n",
        ));
        let (data, _, _) = read_map(&source).unwrap();
        assert!(data.contains(r#""value":0.000009999999999999999"#));
        assert!(data.contains(r#""value":-1.5e-8"#));
        let cells: serde_json::Value = serde_json::from_str(&data).unwrap();
        assert_eq!(cells["B1"]["format"], "0.00%");
        assert_eq!(cells["C1"]["format"], "$#,##0.00");
        assert_eq!(cells["D1"]["text"], "2026-12-28");
        assert_eq!(cells["E1"]["text"], "Électricité");
    }

    #[test]
    fn locates_multiple_maps_by_their_utf16_offsets_and_keeps_other_yaml() {
        let mut tab = String::from("    - name: 🧶\n      cells:\n");
        for i in 1..=160 {
            tab += &format!("        B{i}:\n          text: Profit & Loss\n");
        }
        let other = "    - name: Notes\n      cells:\n        A1: { text: ok }\n";
        let source = format!("workbook:\n  sheets:\n{tab}{other}{tab}");
        let result = read(&source).unwrap();
        assert_eq!(result.blocks.len(), 2);
        assert!(result.yaml.contains(other));
        for (block, (at, _)) in result.blocks.iter().zip(result.yaml.match_indices("{}")) {
            assert_eq!(
                result.yaml[..at].encode_utf16().count(),
                block.offset as usize
            );
            assert!(block.data.contains("Profit & Loss"));
        }
        assert_eq!(result.yaml.matches("{}").count(), 2);
        assert!(read(&tab).is_none());
        assert!(read(&source.replace("name: Notes", "name: &note Notes")).is_none());
    }

    #[test]
    fn declines_duplicate_keys_and_any_other_yaml_syntax() {
        for tail in [
            "        A1:\n          value: 2\n",
            "        D2:\n          value: 2\n          value: 3\n",
            "        D2: { value: 3 }\n",
            "        D2:\n          text: null\n",
            "        D2:\n          text: False\n",
            "        D2:\n          formula: =A1 # my note\n",
            "        D2:\n          value: +03\n",
            "        D2:\n          value: 1_000\n",
            "        D2:\n          value: 1e999\n",
            "        D2:\n          value: 12345678901234567890\n",
            "        D2:\n          text: 1e-5\n",
            "        D2:\n          text: 0xA\n",
            "        D2:\n          text: 0o12\n",
            "        D2:\n          format: 0% # comment\n",
            "        D2:\n          format: 0%: nested\n",
            "        D2:\n          text: \"a\\nb\"\n",
            "        D2:\n          text: hello: world\n",
            "        D2:\n          text: &name Apple\n",
            "        D2:\n          text: |\n            hello\n",
            "       continuation\n",
            "        # another cell\n",
        ] {
            assert!(read_map(&block(tail)).is_none(), "{tail}");
        }
    }
}
