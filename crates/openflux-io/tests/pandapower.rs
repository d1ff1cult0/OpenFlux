//! Reading the files of `pandapower.to_json`. The net and the voltages that
//! pandapower finds in it are written by `tests/data/pandapower_net.py`; that
//! many more nets agree is tested in `crates/openflux-python/tests/test_pandapower.py`.

use openflux_core::BusKind;
use openflux_io::{Import, IoError, import_text};
use openflux_solver::{AcOptions, solve_ac};
use serde_json::{Value, json};

const NET: &str = include_str!("data/pandapower_net.json");
const EXPECTED: &str = include_str!("data/pandapower_net.expected.json");

fn read(text: &str) -> Result<Import, IoError> {
    import_text(text, "net.json")
}

/// The largest difference in voltage (pu, degrees) from the results of pandapower.
fn difference(import: &Import) -> (f64, f64) {
    let options = AcOptions {
        tolerance_pu: 1e-11,
        ..AcOptions::default()
    };
    let solution = solve_ac(&import.network, &options).unwrap();
    let expected: Value = serde_json::from_str(EXPECTED).unwrap();
    let rows = expected["vm_pu_va_degree"].as_object().unwrap();
    let (mut dv, mut da) = (0f64, 0f64);
    let mut compared = 0;
    for (id, row) in rows {
        let Some(bus) = import.network.bus_by_external_id(id.parse().unwrap()) else {
            continue;
        };
        compared += 1;
        dv = dv.max((solution.vm_pu[bus.index()] - row[0].as_f64().unwrap()).abs());
        da = da.max((solution.va_rad[bus.index()].to_degrees() - row[1].as_f64().unwrap()).abs());
    }
    // One of the nine is joined with another by a switch.
    assert_eq!(compared, 8);
    (dv, da)
}

/// The net with a table changed: `change` gets its columns and its rows.
fn with(text: &str, table: &str, change: impl Fn(&mut Vec<Value>, &mut Vec<Value>)) -> String {
    let mut file: Value = serde_json::from_str(text).unwrap();
    let frame = &mut file["_object"][table]["_object"];
    let mut content: Value = serde_json::from_str(frame.as_str().unwrap()).unwrap();
    let mut columns = content["columns"].as_array().unwrap().clone();
    let mut rows = content["data"].as_array().unwrap().clone();
    change(&mut columns, &mut rows);
    content["index"] = (0..rows.len()).collect();
    content["columns"] = columns.into();
    content["data"] = rows.into();
    *frame = content.to_string().into();
    file.to_string()
}

fn at(columns: &[Value], name: &str) -> usize {
    columns.iter().position(|c| c == name).unwrap()
}

#[test]
fn every_element_has_the_effect_that_it_has_in_pandapower() {
    let import = read(NET).unwrap();
    let (dv, da) = difference(&import);
    assert!(dv < 1e-9 && da < 1e-7, "{dv:e} pu, {da:e} degrees");
    let notes = import.notes.join("\n");
    for text in [
        "joined",
        "star of three",
        "open end",
        "voltage limit",
        "2 buses without a connection",
    ] {
        assert!(notes.contains(text), "{text} is not in {notes}");
    }
    let net = &import.network;
    assert_eq!(net.name, "every element");
    assert_eq!(net.frequency_hz, Some(50.0));
    let grid = net.bus(net.bus_by_external_id(0).unwrap());
    assert_eq!(
        (grid.name.as_deref(), grid.kind),
        (Some("Grid"), BusKind::Slack)
    );
    assert!(net.bus_by_external_id(3).is_none(), "joined with bus 2");
    let off = net.bus_by_external_id(9).unwrap();
    assert_eq!(net.bus(off).kind, BusKind::Isolated);
}

#[test]
fn files_of_older_versions_open_too() {
    // Version 2 had no type of tap changer, and 2.0 wrote the net as text.
    let mut older = NET.to_owned();
    for table in ["trafo", "trafo3w"] {
        older = with(&older, table, |columns, rows| {
            let k = at(columns, "tap_changer_type");
            columns[k] = "tap_phase_shifter".into();
            rows[0][k] = false.into();
        });
    }
    let mut file: Value = serde_json::from_str(&older).unwrap();
    file["_object"] = file["_object"].to_string().into();
    let (dv, da) = difference(&read(&file.to_string()).unwrap());
    assert!(dv < 1e-9 && da < 1e-7, "{dv:e} pu, {da:e} degrees");
}

#[test]
fn numbers_that_json_does_not_have_are_no_problem() {
    let text = NET.replacen(
        "\"_object\": {",
        "\"_object\": {\"a \\\" NaN\": NaN, \"b\": -Infinity,",
        1,
    );
    assert_ne!(text, NET);
    let (dv, _) = difference(&read(&text).unwrap());
    assert!(dv < 1e-9);
}

#[test]
fn what_cannot_be_represented_is_named() {
    let message = |text: String| read(&text).unwrap_err().to_string();
    let uneven = with(NET, "impedance", |columns, rows| {
        rows[0][at(columns, "rtf_pu")] = json!(0.5);
    });
    assert!(message(uneven).contains("1 impedance that differs in the two directions"));
    let tables = with(NET, "trafo", |columns, rows| {
        rows[0][at(columns, "tap_dependency_table")] = json!(true);
    });
    // The table itself is missing, or has no row for the position.
    let lost = message(tables);
    assert!(
        lost.contains("id_characteristic_table") || lost.contains("has no row"),
        "{lost}"
    );
    let nothing = with(NET, "ext_grid", |_, rows| rows.clear());
    assert!(message(nothing).contains("no external grid"));
    let lost = with(NET, "load", |columns, rows| {
        rows[1][at(columns, "bus")] = json!(77)
    });
    assert!(message(lost).contains("load 1 refers to bus 77"));
    let boundary = with(NET, "load", |columns, rows| {
        rows[1][at(columns, "bus")] = Value::Null;
    });
    assert!(message(boundary).contains("load 1 has no bus. In a net made from a CIM"));
    // Version 1 wrote the tables without their types.
    let first = r#"{"bus":{"vn_kv":{"0":110.0}},"ext_grid":{"bus":{"0":0}}}"#;
    assert!(message(first.to_owned()).contains("save it again"));
}

#[test]
fn a_branch_whose_ends_are_joined_is_left_out() {
    let text = with(NET, "switch", |columns, rows| {
        let mut row = rows[0].clone();
        row[at(columns, "bus")] = json!(4);
        row[at(columns, "element")] = json!(6);
        rows.push(row);
    });
    let import = read(&text).unwrap();
    assert!(
        import
            .notes
            .iter()
            .any(|n| n.starts_with("1 branch is left out"))
    );
    solve_ac(&import.network, &AcOptions::default()).unwrap();
}

#[test]
fn bus_zero_gets_another_number_where_the_format_starts_at_one() {
    // A MATPOWER case has no loads that depend on the voltage.
    let net = with_constant_power(&read(NET).unwrap().network);
    let before = solve_ac(&net, &AcOptions::default()).unwrap();
    let raw = openflux_io::psse_writer::to_psse(&net, "").unwrap();
    let case = openflux_io::matpower_writer::to_matpower(&net, "");
    for ((text, notes), name) in [(raw, "net.raw"), (case, "net.m")] {
        assert!(notes.iter().any(|n| n.contains("0 is now 3")), "{notes:?}");
        let back = import_text(&text, name).unwrap().network;
        let after = solve_ac(&back, &AcOptions::default()).unwrap();
        for (a, b) in before.vm_pu.iter().zip(&after.vm_pu) {
            assert!((a - b).abs() < 1e-8, "{name}: {a} {b}");
        }
    }
}

fn with_constant_power(net: &openflux_core::Network) -> openflux_core::Network {
    let mut doc = openflux_io::json::to_doc(net);
    for l in &mut doc.loads {
        l.const_z_p_percent = 0.0;
        l.const_i_p_percent = 0.0;
        l.const_z_q_percent = 0.0;
        l.const_i_q_percent = 0.0;
    }
    openflux_io::json::from_doc(&doc).unwrap()
}

#[test]
fn coordinates_put_every_bus_in_its_place() {
    assert!(read(NET).unwrap().places.is_none(), "this net has none");
    let text = with(NET, "bus", |columns, rows| {
        let geo = at(columns, "geo");
        for (k, row) in rows.iter_mut().enumerate() {
            // Metres, so that they are not taken for degrees.
            let point = json!({ "type": "Point", "coordinates": [1000 * k, 500] });
            row[geo] = point.to_string().into();
        }
    });
    let import = read(&text).unwrap();
    let places = import.places.unwrap();
    let place = |id| places[import.network.bus_by_external_id(id).unwrap().index()];
    assert_eq!(place(0), [0.0, 500.0]);
    assert_eq!(place(8), [8000.0, 500.0]);
    // The open end at bus 4 of the line from bus 5 is four fifths of the way.
    let named = |name: &str| {
        let bus = |b: &openflux_core::Bus| b.name.as_deref() == Some(name);
        places[import.network.buses().iter().position(bus).unwrap()]
    };
    let open = named("open end of line 2");
    assert!((open[0] - 4200.0).abs() < 1e-9 && open[1] == 500.0);
    // Between buses 1, 2 and 7.
    let star = named("star point of trafo3w 0");
    assert!((star[0] - 10000.0 / 3.0).abs() < 1e-9);
}

#[test]
fn a_table_that_lacks_values_is_refused() {
    let short = with(NET, "line", |_, rows| {
        rows[1].as_array_mut().unwrap().pop();
    });
    let error = read(&short).unwrap_err().to_string();
    assert!(error.contains("the table line"), "{error}");
}
