//! `openflux solve --format csv` holds the numbers of the JSON result.

use std::path::PathBuf;
use std::process::Command;

use serde_json::Value;

fn solve(args: &[&str]) -> String {
    let case = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../validation/cases/pglib/pglib_opf_case14_ieee.m");
    let out = Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("solve")
        .arg(case)
        .args(args)
        .output()
        .expect("the openflux binary runs");
    assert!(out.status.success());
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn csv_tables_hold_the_fields_of_the_json_result() {
    let doc: Value = serde_json::from_str(&solve(&["--format", "json"])).unwrap();
    for table in ["buses", "branches", "generators"] {
        let csv = solve(&["--format", "csv", "--table", table]);
        let mut lines = csv.lines().map(|l| l.split(',').collect::<Vec<_>>());
        let columns = lines.next().unwrap();
        let rows = doc[table].as_array().unwrap();
        assert_eq!(columns.len(), rows[0].as_object().unwrap().len(), "{table}");
        let mut count = 0;
        for (cells, row) in lines.zip(rows) {
            assert_eq!(cells.len(), columns.len());
            for (cell, column) in cells.iter().zip(&columns) {
                let value = match &row[*column] {
                    Value::Null => String::new(),
                    Value::String(s) => s.clone(),
                    v => v.to_string(),
                };
                assert_eq!(*cell, value, "{table} {column}");
            }
            count += 1;
        }
        assert_eq!(count, rows.len(), "{table}");
    }
}
