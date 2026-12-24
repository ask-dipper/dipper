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
    pub length: u32,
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

// Keep the original decimal spelling, including negative zero, for JSON.parse.
// Avoid YAML number syntax and long integers that might round differently.
fn number(value: &str) -> bool {
    value.len() <= 16
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'-' | b'.'))
        && serde_json::from_str::<f64>(value).is_ok()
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
    let first = s.as_bytes()[0];
    if !first.is_ascii_alphabetic() && !matches!(first, b'=' | b'_') {
        return None;
    }
    if s.contains('#')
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

pub fn read(input: &str) -> Option<Block> {
    let mut rest = input;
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
    if seen.len() < 300 {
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
    let used = &input[..input.len() - rest.len()];
    Some(Block {
        data,
        length: u32::try_from(used.encode_utf16().count()).ok()?,
    })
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
    fn keeps_the_order_and_the_utf16_length_of_the_map() {
        let source = block("        B1:\n          text: Sales 🧶\n          bold: true\n        C1:\n          value: -0.25\n");
        let data = read(&source).unwrap();
        assert_eq!(
            data.length as usize,
            source
                .strip_suffix("  ranges: []\n")
                .unwrap()
                .encode_utf16()
                .count()
        );
        let cells: serde_json::Value = serde_json::from_str(&data.data).unwrap();
        assert_eq!(cells["A500"]["formula"], "=SUM(B500:C500)");
        assert_eq!(cells["B1"], json!({"text":"Sales 🧶","bold":true}));
        assert_eq!(cells["C1"]["value"], -0.25);
        assert!(data.data.find("A500").unwrap() < data.data.find("Sales").unwrap());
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
            "        D2:\n          text: \"a\\nb\"\n",
            "        D2:\n          text: hello: world\n",
            "        D2:\n          text: &name Apple\n",
            "        D2:\n          text: |\n            hello\n",
            "       continuation\n",
            "        # another cell\n",
        ] {
            assert!(read(&block(tail)).is_none(), "{tail}");
        }
    }
}
