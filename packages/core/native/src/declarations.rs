// Only the block layout of a generated dbt source declaration. Every line
// must match, including indentation. Leave all richer syntax, mixed files
// and diagnostics to the YAML reader, including any extra column metadata.
use serde::Serialize;
use std::{iter::Peekable, str::Lines};

type Input<'a> = Peekable<Lines<'a>>;

#[derive(Serialize)]
struct File<'a> {
    version: u8,
    sources: Vec<Source<'a>>,
}

#[derive(Serialize)]
struct Source<'a> {
    name: &'a str,
    description: &'a str,
    schema: &'a str,
    tables: Vec<Table<'a>>,
}

#[derive(Serialize)]
struct Table<'a> {
    name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<&'a str>,
    columns: Vec<Column<'a>>,
}

#[derive(Serialize)]
struct Column<'a> {
    name: &'a str,
    data_type: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    config: Option<Config>,
}

#[derive(Serialize)]
struct Config {
    meta: Meta,
}

#[derive(Serialize)]
struct Meta {
    pii: bool,
}

// A single plain YAML string, never a Boolean, null, number, tag or alias.
fn scalar<'a>(lines: &mut Input<'a>, key: &str) -> Option<&'a str> {
    let text = lines.next()?.strip_prefix(key)?;
    let first = text.bytes().next()?;
    if !(first.is_ascii_alphabetic() || first == b'_')
        || text.ends_with(' ')
        || !text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b" _.,()'-/".contains(&b))
        || ["true", "false", "null"]
            .iter()
            .any(|word| word.eq_ignore_ascii_case(text))
    {
        return None;
    }
    Some(text)
}

fn take(lines: &mut Input<'_>, expected: &str) -> Option<()> {
    lines.next_if_eq(&expected).map(|_| ())
}

fn column<'a>(lines: &mut Input<'a>) -> Option<Column<'a>> {
    let name = scalar(lines, "          - name: ")?;
    let data_type = scalar(lines, "            data_type: ")?;
    let config = if take(lines, "            config:").is_some() {
        take(lines, "              meta:")?;
        let pii = match lines.next()? {
            "                pii: true" => true,
            "                pii: false" => false,
            _ => return None,
        };
        Some(Config { meta: Meta { pii } })
    } else {
        None
    };
    Some(Column {
        name,
        data_type,
        config,
    })
}

fn table<'a>(lines: &mut Input<'a>) -> Option<Table<'a>> {
    let name = scalar(lines, "      - name: ")?;
    let description = if lines.peek()?.starts_with("        description: ") {
        Some(scalar(lines, "        description: ")?)
    } else {
        None
    };
    take(lines, "        columns:")?;
    let mut columns = vec![column(lines)?];
    while lines.peek().is_some_and(|s| s.starts_with("          - ")) {
        columns.push(column(lines)?);
    }
    Some(Table {
        name,
        description,
        columns,
    })
}

fn source<'a>(lines: &mut Input<'a>) -> Option<Source<'a>> {
    let name = scalar(lines, "  - name: ")?;
    let description = scalar(lines, "    description: ")?;
    let schema = scalar(lines, "    schema: ")?;
    take(lines, "    tables:")?;
    let mut tables = vec![table(lines)?];
    while lines.peek().is_some_and(|s| s.starts_with("      - ")) {
        tables.push(table(lines)?);
    }
    Some(Source {
        name,
        description,
        schema,
        tables,
    })
}

pub fn read(text: &str) -> Option<String> {
    let mut lines = text.lines().peekable();
    while lines
        .next_if(|s| {
            s.is_empty() || (s.starts_with('#') && s.bytes().all(|b| (32..127).contains(&b)))
        })
        .is_some()
    {}
    take(&mut lines, "version: 2")?;
    while lines.next_if_eq(&"").is_some() {}
    take(&mut lines, "sources:")?;
    let mut sources = vec![source(&mut lines)?];
    while lines.peek().is_some() {
        sources.push(source(&mut lines)?);
    }
    serde_json::to_string(&File {
        version: 2,
        sources,
    })
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FILE: &str = "# A declaration.\n\nversion: 2\n\nsources:
  - name: shop
    description: The raw tables in raw_shop.
    schema: raw_shop
    tables:
      - name: orders
        description: The orders table the load writes.
        columns:
          - name: order_id
            data_type: bigint
            config:
              meta:
                pii: false
          - name: contact
            data_type: varchar
            config:
              meta:
                pii: true
          - name: amount
            data_type: decimal(38, 9)
";

    #[test]
    fn preserves_true_false_and_undeclared_privacy_flags() {
        let value: serde_json::Value =
            serde_json::from_str(&read(&FILE.replace('\n', "\r\n")).unwrap()).unwrap();
        assert_eq!(
            value["sources"][0]["tables"][0]["columns"],
            json!([
                {"name":"order_id","data_type":"bigint","config":{"meta":{"pii":false}}},
                {"name":"contact","data_type":"varchar","config":{"meta":{"pii":true}}},
                {"name":"amount","data_type":"decimal(38, 9)"}
            ])
        );
    }

    #[test]
    fn other_documents_go_to_the_yaml_parser_in_full() {
        for (from, to) in [
            ("orders\n", "orders # a comment\n"),
            ("order_id", "NULL"),
            ("order_id", "false"),
            ("order_id", "0x1f"),
            ("order_id", "*alias"),
            ("varchar", "varchar\n            description: special"),
            ("pii: true", "pii: true\n                pii: false"),
            ("pii: true", "pii: 'true'"),
            ("meta:", "meta: &custom"),
            ("amount", "amount\n            - unexpected"),
            ("version: 2", "version: 2\nmodels: []"),
            ("tables:", "tables: []"),
            ("contact", "𝙖"),
            ("sources:", "sources: !custom"),
        ] {
            assert!(read(&FILE.replace(from, to)).is_none(), "{to}");
        }
        assert!(read(&format!("{FILE}models: []\n")).is_none());
    }
}
