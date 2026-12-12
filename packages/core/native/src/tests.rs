use super::*;

fn columns() -> Vec<Column> {
    [
        ("sku", false, false),
        ("sum", true, true),
        ("avg", true, false),
    ]
    .map(|(name, numeric, zero)| Column {
        name: name.into(),
        numeric,
        zero,
    })
    .into()
}

fn read(data: &str) -> Option<Page> {
    let input = format!(r#"{{"annotation":{{}},"data":{data}}}"#);
    render(input.as_bytes(), &columns(), Some("current"))
}

#[test]
fn projects_rows_in_column_order_and_escapes_text_only() {
    let page = read(
        r#"[{"sum":"-3.10","ignored":null,"sku":"=x,\"y\"\n"},
            {"sum":null,"ignored":"d","sku":"🌙"}]"#,
    )
    .unwrap();
    assert_eq!(page.annotation, "{}");
    assert_eq!(page.count, 2);
    assert_eq!(
        page.chunks.concat(),
        "current,\"'=x,\"\"y\"\"\n\",-3.1,\r\ncurrent,🌙,0,\r\n"
    );
}

#[test]
fn uses_ecmascript_number_spelling_and_the_last_key() {
    let page = read(
        r#"[{"sku":"a","sku":"@b","sum":"-0","avg":"1e21"},
            {"sku":"c","sku":"+d","sum":"1e-7","avg":"1e-6"}]"#,
    )
    .unwrap();
    assert_eq!(
        page.chunks.concat(),
        "current,'@b,0,1e+21\r\ncurrent,'+d,1e-7,0.000001\r\n"
    );
}

#[test]
fn defers_unusual_or_invalid_pages_to_the_original_reader() {
    for data in [
        r#"[{"sum":" " }]"#,
        r#"[{"sum":"NaN"}]"#,
        r#"[{"sum":"1e500"}]"#,
        r#"[{"avg":"0xff"}]"#,
        r#"[{"extra":{}}]"#,
        r#"[{"sum":true}]"#,
        r#"[{"sku":"x"},{"sum":"5"}]"#,
        r#"[["x"]]"#,
        r#"null"#,
    ] {
        assert!(read(data).is_none(), "{data}");
    }
    for body in [
        r#"{"data":[]}"#,
        r#"{"annotation":{},"data":[],"total":null}"#,
        r#"{"error":"Continue wait","annotation":{},"data":[]}"#,
        r#"{"annotation":{},"data":[],"data":[]}"#,
    ] {
        assert!(
            render(body.as_bytes(), &columns(), None).is_none(),
            "{body}"
        );
    }
}

#[test]
fn chunks_end_at_row_boundaries_even_with_large_multibyte_cells() {
    let value = "é".repeat(40_000);
    let page = read(&format!(r#"[{{"sku":"{value}"}},{{"sku":"end"}}]"#)).unwrap();
    assert_eq!(
        page.chunks,
        [
            format!("current,{value},0,\r\n"),
            "current,end,0,\r\n".into()
        ]
    );
}
