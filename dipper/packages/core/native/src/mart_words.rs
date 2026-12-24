// Identify the requested names in one pass without allocating the many
// unrelated tokens of a large VALUES clause. JS has already lowercased
// the SQL, and its /[^a-z0-9_]+/ treats non-ASCII code units as separators.
use std::collections::HashMap;

fn word(ch: u16) -> bool {
    ch <= 127 && ((ch as u8).is_ascii_alphanumeric() || ch == u16::from(b'_'))
}

pub fn matches(sql: &[u16], names: &[String]) -> Vec<String> {
    let mut wanted = HashMap::with_capacity(names.len());
    let mut starts = [false; 128];
    for name in names {
        if let Some(&first) = name.as_bytes().first().filter(|c| c.is_ascii()) {
            starts[first as usize] = true;
            wanted.insert(name.encode_utf16().collect::<Vec<_>>(), name);
        }
    }
    let mut found = Vec::new();
    for token in sql.split(|&ch| !word(ch)) {
        // Most literal values begin with digits, unlike model names.
        if token.is_empty() || !starts[token[0] as usize] {
            continue;
        }
        if let Some(name) = wanted.remove(token) {
            found.push(name.clone());
            if wanted.is_empty() {
                break;
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::matches;

    #[test]
    fn finds_only_whole_ascii_words_once_even_between_non_ascii_characters() {
        let sql: Vec<_> = "🚚orders.éorders2 1orders x_orders orders_2 東京orders!x.y orders"
            .encode_utf16()
            .collect();
        let names = ["orders", "orders2", "order", "x.y", "東京orders"].map(String::from);
        assert_eq!(matches(&sql, &names), ["orders", "orders2"]);
    }
}
