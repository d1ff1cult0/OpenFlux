//! Files of other programs say how to get one that opens.

use openflux_io::import_text;

fn message(text: &str, name: &str) -> String {
    import_text(text, name).unwrap_err().to_string()
}

#[test]
fn a_file_of_another_program_says_what_to_do() {
    for (name, advice) in [
        ("net.xlsx", "pandapower.to_json(net, \"net.json\")"),
        ("case.mat", "savecase(\"case.m\", mpc)"),
        ("Case.SAV", "RAW file"),
        ("case.pwb", "Save Case As"),
        ("model.zip", "from_cim"),
        ("net.uct", "from_ucte"),
        ("net.nc", "from_pypsa"),
        ("feeder.dss", "balanced"),
        ("lines.csv", "MATPOWER (.m)"),
    ] {
        let message = message("PK", name);
        assert!(message.contains(advice), "{name}: {message}");
    }
    assert!(message("", "net.abc").contains("cannot infer the format of net.abc"));
}

#[test]
fn json_of_another_program_is_not_blamed_on_a_field() {
    let foreign = message(r#"{"source_version": "2.0", "bus": {}}"#, "net.json");
    assert!(foreign.contains("not a network of OpenFlux"), "{foreign}");
    assert!(message("[1, 2]", "net.json").contains("not a network of OpenFlux"));
    // Mistakes in our own format and in the syntax keep their exact place.
    for own in [r#"{"format": 1}"#, r#"{"buses": 3}"#, r#"{"a": "#] {
        let own = message(own, "net.json");
        assert!(own.contains("line 1"), "{own}");
    }
}
