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
fn mixes_json_numbers_numeric_strings_and_nulls_without_rounding_twice() {
    let data = r#"[{"sum":-0,"avg":5e-324},
        {"sum":"-1.25","avg":1.7976931348623157e308},
        {"sum":9007199254740993,"avg":null},
        {"sum":null,"avg":1e-7}]"#;
    let page = read(data).unwrap();
    assert_eq!(
        page.chunks.concat(),
        "current,,0,5e-324\r\ncurrent,,-1.25,1.7976931348623157e+308\r\ncurrent,,9007199254740992,\r\ncurrent,,0,1e-7\r\n"
    );
    let input = format!(r#"{{"annotation":{{}},"data":{data}}}"#);
    let batch = read_columns(input.as_bytes(), &columns()).unwrap();
    let [_, Values::Numbers(sum), Values::Numbers(avg)] = &batch.fields[..] else {
        panic!("wrong column order")
    };
    assert_eq!(sum[0].to_bits(), (-0.0_f64).to_bits());
    assert_eq!(sum[1], -1.25);
    assert_eq!(sum[2], 9_007_199_254_740_992.0);
    assert!(sum[3].is_nan());
    assert_eq!(avg[0], f64::from_bits(1));
    assert_eq!(avg[1], f64::MAX);
    assert!(avg[2].is_nan());
    assert_eq!(avg[3], 1e-7);
}

#[test]
fn refuses_out_of_range_numbers_and_numbers_in_text_columns() {
    for data in [r#"[{"sku":"x"},{"sku":2}]"#, r#"[{"sum":1e400}]"#] {
        assert!(read(data).is_none(), "{data}");
        let input = format!(r#"{{"annotation":{{}},"data":{data}}}"#);
        assert!(
            read_columns(input.as_bytes(), &columns()).is_none(),
            "{data}"
        );
    }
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

#[test]
fn sql_reads_nulls_unmodified_and_keeps_text_as_data() {
    let input = r#"{"annotation":{},"data":[
        {"sum":"-1.25","sku":"=A1,\"🌙\"\n","unused":"x"},
        {"sum":null,"sku":null,"unused":"y"}
    ]}"#;
    let batch = read_columns(input.as_bytes(), &columns()).unwrap();
    assert_eq!(batch.count, 2);
    let [Values::Json(sku), Values::Numbers(sum), Values::Numbers(avg)] = &batch.fields[..] else {
        panic!("wrong column order")
    };
    assert_eq!(sku, r#"["=A1,\"🌙\"\n",null]"#);
    assert_eq!(sum[0], -1.25);
    assert!(sum[1].is_nan());
    assert!(avg.iter().all(|n| n.is_nan()));
}

#[test]
fn repeated_labels_cross_once_with_a_code_for_each_row() {
    let rows = r#"{"sku":"Café 🧶"},{"sku":null},{"sku":"Café 🧶"},{"sku":"null"},"#.repeat(512);
    let input = format!(r#"{{"annotation":{{}},"data":[{rows}{{"sku":null}}]}}"#);
    let page = read_columns(input.as_bytes(), &columns()).unwrap();
    let Values::Dictionary { labels, ids } = &page.fields[0] else {
        panic!("expected repeated labels")
    };
    assert_eq!(labels, r#"["Café 🧶",null,"null"]"#);
    assert_eq!(ids.len(), page.count as usize);
    assert_eq!(&ids[..4], &[0, 1, 0, 2]);
    assert_eq!(ids.last(), Some(&1));
}

#[test]
fn unique_labels_and_boolean_values_keep_the_plain_json_representation() {
    let ids: Vec<_> = (0..2048)
        .map(|i| Cell::Text(format!("id{i}").into()))
        .collect();
    assert!(dictionary(&ids).is_none());
    let mut mixed: Vec<_> = (0..2048).map(|_| Cell::Null).collect();
    mixed.push(Cell::Boolean(false));
    assert!(dictionary(&mixed).is_none());
    mixed.pop();
    mixed.push(Cell::Number(42.0));
    assert!(dictionary(&mixed).is_none());
}

#[test]
fn sql_returns_no_partial_columns_when_the_response_needs_the_normal_reader() {
    for bad in [
        r#"{"sum":"1e500"}"#,
        r#"{"sum":" "}"#,
        r#"{"sum":true}"#,
        r#"{"avg":"4"}"#,
    ] {
        let input = format!(r#"{{"annotation":{{}},"data":[{{"sum":"1"}},{bad}]}}"#);
        assert!(
            read_columns(input.as_bytes(), &columns()).is_none(),
            "{bad}"
        );
    }
}

#[test]
fn keeps_only_one_header_for_all_rows_and_counts_empty_objects() {
    let response: Reply = serde_json::from_str(
        r#"{"data":[{"sku":"a","sum":"1"},{"sku":"b","sum":null}],"annotation":{}}"#,
    )
    .unwrap();
    assert_eq!(response.data.count, 2);
    assert_eq!(response.data.fields.len(), 2);
    assert_eq!(response.data.fields[0].name, "sku");
    assert_eq!(response.data.fields[1].cells.len(), 2);
    let page = read("[{},{},{}]").unwrap();
    assert_eq!(page.count, 3);
    assert_eq!(page.chunks.concat(), "current,,0,\r\n".repeat(3));
}

#[test]
fn defers_changes_in_the_order_or_number_of_keys_even_on_the_last_row() {
    for last in [
        r#"{"sum":"1","sku":"x"}"#,
        r#"{"sku":"x"}"#,
        r#"{"sku":"x","sum":"1","extra":"c"}"#,
        r#"{"sku":"x","sum":{}}"#,
    ] {
        let data = format!(r#"[{{"sku":"x","sum":"1"}},{{"sku":"b","sum":"2"}},{last}]"#);
        assert!(read(&data).is_none(), "{data}");
        let reply = format!(r#"{{"data":{data},"annotation":{{}}}}"#);
        assert!(
            read_columns(reply.as_bytes(), &columns()).is_none(),
            "{data}"
        );
    }
}

#[test]
fn missing_text_is_null_for_every_row_and_empty_pages_still_have_columns() {
    for (rows, expected) in [("[]", "[]"), ("[{},{}]", "[null,null]")] {
        let input = format!(r#"{{"annotation":{{}},"data":{rows}}}"#);
        let page = read_columns(input.as_bytes(), &columns()).unwrap();
        let [Values::Json(sku), Values::Numbers(sum), Values::Numbers(avg)] = &page.fields[..]
        else {
            panic!("wrong column order")
        };
        assert_eq!(sku, expected);
        assert_eq!(sum.len(), page.count as usize);
        assert_eq!(avg.len(), page.count as usize);
        assert!(sum.iter().chain(avg).all(|n| n.is_nan()));
    }
}

#[test]
fn reads_only_the_header_before_choosing_columns() {
    let header = read_header(
        br#"{"data":[{"sku":"annotation"}],"annotation":{"dimensions":{}},"total":50001}"#,
    )
    .unwrap();
    assert_eq!(header.annotation, r#"{"dimensions":{}}"#);
    assert_eq!(header.total, Some(50001));
    let uncounted = read_header(br#"{"annotation":{},"data":[]}"#).unwrap();
    assert_eq!(uncounted.total, None);
    for body in [
        r#"{"annotation":{},"total":"3"}"#,
        r#"{"annotation":{},"total":null}"#,
        r#"{"annotation":{},"total":-1}"#,
        r#"{"annotation":{},"total":4294967296}"#,
        r#"{"annotation":{},"total":3,"total":5}"#,
        r#"{"annotation":{},"total":0,"error":"Continue wait"}"#,
        r#"[{},0,null]"#,
    ] {
        assert!(read_header(body.as_bytes()).is_none(), "{body}");
    }
}

#[test]
fn reports_rollup_use_on_both_paths_without_reading_it_from_the_rows() {
    for (extra, used) in [
        ("", false),
        (r#","usedPreAggregations":{}"#, false),
        (r#","usedPreAggregations":null"#, false),
        (r#","usedPreAggregations":"none""#, false),
        (r#","usedPreAggregations":[]"#, false),
        (r#","usedPreAggregations":[{}]"#, true),
        (
            r#","usedPreAggregations":{"totals":{"lastUpdatedAt":1}}"#,
            true,
        ),
        (r#","usedPre\u0041ggregations":{"totals":null}"#, true),
    ] {
        let body =
            format!(r#"{{"annotation":{{}},"data":[{{"sku":"usedPreAggregations"}}]{extra}}}"#);
        let csv = render(body.as_bytes(), &columns(), None).unwrap();
        let batch = read_columns(body.as_bytes(), &columns()).unwrap();
        assert_eq!(csv.used_rollup, used, "{body}");
        assert_eq!(batch.used_rollup, used, "{body}");
    }
    // Defer duplicate metadata to JSON.parse, which uses the last value.
    let repeated =
        br#"{"annotation":{},"data":[],"usedPreAggregations":{},"usedPreAggregations":{"x":1}}"#;
    assert!(render(repeated, &columns(), None).is_none());
    assert!(read_columns(repeated, &columns()).is_none());
}

#[test]
fn boolean_dimensions_keep_false_null_and_literal_text_distinct() {
    let input = br#"{"annotation":{},"data":[
        {"sku":false,"sum":"3"},
        {"sku":null,"sum":"2"},
        {"sku":true,"sum":"1"},
        {"sku":"=false","sum":null}
    ]}"#;
    let page = render(input, &columns(), None).unwrap();
    assert_eq!(
        page.chunks.concat(),
        "false,3,\r\n,2,\r\ntrue,1,\r\n'=false,0,\r\n"
    );
    let batch = read_columns(input, &columns()).unwrap();
    let Values::Json(values) = &batch.fields[0] else {
        panic!("expected the original non-numeric values");
    };
    assert_eq!(values, r#"[false,null,true,"=false"]"#);
}

#[test]
fn distinguishes_current_page_length_from_the_total_before_rendering() {
    let header = read_header(
        br#"{"total":90000,"data":[{"name":"},["},{"ignored":{"nested":[1, 2]}}],"annotation":{}}"#,
    )
    .unwrap();
    assert_eq!(header.count, 2);
    assert_eq!(header.total, Some(90000));
    assert_eq!(
        read_header(br#"{"data":[],"annotation":{}}"#)
            .unwrap()
            .count,
        0
    );
    assert!(read_header(br#"{"data":{},"annotation":{}}"#).is_none());
}
