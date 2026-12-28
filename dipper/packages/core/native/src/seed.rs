// Compare seed rows on the columns present in both files, in the draft's order.
// Keep the published header and sample intact for the preview.
use super::csv::{scan, split_header, Field, Preview};
use napi_derive::napi;
use std::borrow::Cow;
use std::collections::HashMap;

#[napi(object, object_from_js = false)]
pub struct Comparison {
    pub before: Preview,
    pub added: u32,
    pub removed: u32,
    pub changed: u32,
    pub by_key: bool,
}

type Record<'a> = Vec<Cow<'a, str>>;

#[derive(Default)]
struct Previous<'a> {
    remaining: u32,
    // With a key, the last occurrence wins. Without one, count copies of
    // the entire row, which is itself the map key.
    values: Option<Record<'a>>,
}

struct Table<'a> {
    preview: Preview,
    data: &'a str,
    columns: Vec<usize>,
    key: Option<Vec<usize>>,
}

impl<'a> Table<'a> {
    fn new(text: &'a str) -> Option<Self> {
        let (preview, data) = split_header(text)?;
        Some(Self {
            preview,
            data,
            columns: Vec::new(),
            key: None,
        })
    }

    fn records(
        &mut self,
        limit: u32,
        mut visit: impl FnMut(Record<'a>, Option<Record<'a>>),
    ) -> Option<()> {
        let whole = self
            .columns
            .iter()
            .copied()
            .eq(0..self.preview.header.len());
        scan(self.data, |row| {
            if row.len() != self.preview.header.len() {
                return None;
            }
            let project = |indices: &[usize]| indices.iter().map(|&i| row[i].decoded()).collect();
            let values = if whole {
                row.iter().map(Field::decoded).collect()
            } else {
                project(&self.columns)
            };
            if let Some(indices) = &self.key {
                visit(project(indices), Some(values));
            } else {
                visit(values, None);
            }
            self.preview.push(row, limit);
            Some(())
        })
    }
}

// The draft's key identifies rows only if the published table has every part.
fn align(before: &mut Table, after: &mut Table, key: Option<&[u32]>) -> Option<()> {
    let mut old = HashMap::new();
    for (index, name) in before.preview.header.iter().enumerate() {
        old.entry(name).or_insert(index);
    }
    if let Some(indices) = key {
        let indices: Vec<_> = indices.iter().map(|&i| i as usize).collect();
        if indices.iter().any(|&i| i >= after.preview.header.len()) {
            return None;
        }
        before.key = indices
            .iter()
            .map(|&i| old.get(&after.preview.header[i]).copied())
            .collect();
        if before.key.is_some() {
            after.key = Some(indices);
        }
    }
    // Rows matched by key already agree on those fields.
    let matched = after.key.as_deref().unwrap_or_default();
    for (index, name) in after.preview.header.iter().enumerate() {
        if matched.contains(&index) {
            continue;
        }
        if let Some(&previous) = old.get(name) {
            before.columns.push(previous);
            after.columns.push(index);
        }
    }
    Some(())
}

pub fn compare(before: &str, after: &str, key: Option<&[u32]>, limit: u32) -> Option<Comparison> {
    let mut before = Table::new(before)?;
    let mut after = Table::new(after)?;
    align(&mut before, &mut after, key)?;
    let by_key = before.key.is_some();
    let mut old = HashMap::<Record, Previous>::new();
    before.records(limit, |id, values| {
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
    after.records(0, |id, values| match old.get_mut(&id) {
        Some(previous) if by_key || previous.remaining > 0 => {
            previous.remaining = previous.remaining.saturating_sub(1);
            changed += u32::from(values != previous.values);
        }
        _ => added += 1,
    })?;
    let removed = old.values().map(|row| row.remaining).sum();
    Some(Comparison {
        before: before.preview,
        by_key,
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
    fn remaps_the_shared_values_and_composite_key_but_keeps_the_old_preview() {
        let before = "\u{feff}note,region,old,id\r\n\"a, b\",n,no,1\r\nlast,n,keep,1\r\nx,s,ok,1\r\ny,s,ok,2\r\n";
        let after = "id,new,note,region\n1,yes,last,n\n1,yes,z,s\n3,yes,y,s\n";
        let diff = compare(before, after, Some(&[3, 0]), 1).unwrap();
        assert_eq!(diff.before.header, ["note", "region", "old", "id"]);
        assert_eq!(diff.before.first_rows, [["a, b", "n", "no", "1"]]);
        assert_eq!(diff.before.rows, 4);
        assert!(diff.by_key);
        assert_eq!((diff.added, diff.removed, diff.changed), (1, 1, 1));
    }

    #[test]
    fn new_keys_match_whole_projected_rows_and_keep_duplicate_counts() {
        let before = "a,b\n1,x\n1,y\n2,z\n";
        let after = "new,a\nx,1\ny,2\nz,2\n";
        let diff = compare(before, after, Some(&[0]), 2).unwrap();
        assert!(!diff.by_key);
        assert_eq!((diff.added, diff.removed, diff.changed), (1, 1, 0));
        let no_shared = compare(before, "only\n1\n2\n", None, 0).unwrap();
        assert_eq!((no_shared.added, no_shared.removed), (0, 1));
    }

    #[test]
    fn only_strip_a_bom_from_the_header_and_use_the_first_column_of_each_name() {
        let before = "\u{feff}a,b,a\n\u{feff}1,two,ignored\n";
        let after = "b,a\ntwo,\u{feff}1\n";
        let diff = compare(before, after, Some(&[1]), 1).unwrap();
        assert_eq!(diff.before.first_rows, [["\u{feff}1", "two", "ignored"]]);
        assert_eq!((diff.added, diff.removed, diff.changed), (0, 0, 0));
    }

    #[test]
    fn invalid_rows_and_unknown_key_positions_use_the_general_comparison() {
        for source in ["a,b\n1\n", "a,b\n\"bad", ""] {
            assert!(compare(source, "a,b\n1,2\n", None, 10).is_none());
        }
        assert!(compare("a\n1", "a\n2", Some(&[1]), 10).is_none());
    }
}
