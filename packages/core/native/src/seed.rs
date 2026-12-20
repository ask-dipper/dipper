// On an unchanged schema, match whole records in column order. Let the
// TypeScript comparison project shared columns for changed or irregular tables.
use super::csv::{scan, Field, Preview};
use napi_derive::napi;
use std::borrow::Cow;
use std::collections::HashMap;

#[napi(object, object_from_js = false)]
pub struct Comparison {
    pub before: Preview,
    pub added: u32,
    pub removed: u32,
    pub changed: u32,
}

type Record<'a> = Vec<Cow<'a, str>>;

#[derive(Default)]
struct Previous<'a> {
    remaining: u32,
    // With a key, the last occurrence wins. Without one, count copies of
    // the entire row, which is itself the map key.
    values: Option<Record<'a>>,
}

fn records<'a>(
    text: &'a str,
    limit: u32,
    key: Option<&[u32]>,
    mut visit: impl FnMut(Record<'a>, Option<Record<'a>>),
) -> Option<Preview> {
    let mut summary = Preview::default();
    scan(text, |row| {
        if summary.header.is_empty() {
            if key.is_some_and(|indices| indices.iter().any(|&i| i as usize >= row.len())) {
                return None;
            }
        } else {
            if row.len() != summary.header.len() {
                return None;
            }
            let values = row.iter().map(Field::decoded).collect();
            if let Some(indices) = key {
                let id = indices.iter().map(|&i| row[i as usize].decoded()).collect();
                visit(id, Some(values));
            } else {
                visit(values, None);
            }
        }
        summary.push(row, limit);
        Some(())
    })?;
    (!summary.header.is_empty()).then_some(summary)
}

pub fn compare(before: &str, after: &str, key: Option<&[u32]>, limit: u32) -> Option<Comparison> {
    let mut old = HashMap::<Record, Previous>::new();
    let before = records(before, limit, key, |id, values| {
        if values.is_some() {
            old.insert(
                id,
                Previous {
                    remaining: 1,
                    values,
                },
            );
        } else {
            old.entry(id).or_default().remaining += 1;
        }
    })?;
    let mut added = 0;
    let mut changed = 0;
    let current = records(after, 0, key, |id, values| match old.get_mut(&id) {
        Some(previous) if key.is_some() || previous.remaining > 0 => {
            previous.remaining = previous.remaining.saturating_sub(1);
            changed += u32::from(values != previous.values);
        }
        _ => added += 1,
    })?;
    if current.header != before.header {
        return None;
    }
    let removed = old.values().map(|row| row.remaining).sum();
    Some(Comparison {
        before,
        added,
        removed,
        changed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unchanged_and_duplicate_keys_match_by_the_last_previous_row() {
        let before = "id,region,name\na,n,old\na,n,last\nb,m,bye\na,s,\"x,\"\"y\"\"\"\n";
        let after = "id,region,name\na,n,last\na,n,update\na,s,\"x,\"\"y\"\"\"\nc,s,add\n";
        let diff = compare(before, after, Some(&[0, 1]), 1).unwrap();
        assert_eq!(diff.before.first_rows, [["a", "n", "old"]]);
        assert_eq!(diff.before.rows, 4);
        assert_eq!((diff.added, diff.removed, diff.changed), (1, 1, 1));
    }

    #[test]
    fn unkeyed_rows_match_as_a_multiset_including_line_endings_inside_quotes() {
        let before = "a,b\r\n1,a\"b\r\n1,a\"b\r\n2,\"x\ny\"\r\n";
        let after = "a,b\n1,\"a\"\"b\"\n2,\"x\ny\"\n2,\"x\ny\"\n";
        let diff = compare(before, after, None, 2).unwrap();
        assert_eq!((diff.added, diff.removed, diff.changed), (1, 1, 0));
    }

    #[test]
    fn schema_changes_invalid_rows_and_unknown_key_positions_use_the_general_comparison() {
        for source in ["b,a\n1,2\n", "a,b\n1\n", "a,b\n\"bad", ""] {
            assert!(compare(source, "a,b\n1,2\n", None, 10).is_none());
        }
        assert!(compare("a\n1", "a\n2", Some(&[1]), 10).is_none());
    }
}
