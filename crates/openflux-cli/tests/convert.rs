//! `openflux convert` picks the output format from the file name or `--to`.

use std::path::PathBuf;
use std::process::Command;

fn convert(args: &[&str]) -> String {
    let case = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../openflux-io/tests/data/powermodels/case30.raw");
    let out = Command::new(env!("CARGO_BIN_EXE_openflux"))
        .arg("convert")
        .arg(case)
        .args(args)
        .output()
        .expect("the openflux binary runs");
    assert!(out.status.success());
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn the_output_format_follows_the_extension_unless_it_is_given() {
    let target = std::env::temp_dir().join(format!("openflux-{}.m", std::process::id()));
    let path = target.to_str().unwrap();
    let written = |args: &[&str]| {
        assert_eq!(convert(args), "");
        std::fs::read_to_string(&target).unwrap()
    };
    let matpower = written(&["-o", path]);
    let json = written(&["-o", path, "--to", "json"]);
    std::fs::remove_file(&target).unwrap();
    assert!(matpower.starts_with("function mpc = case30\n"));
    assert!(json.starts_with('{'));
    assert_eq!(convert(&[]), json);
    assert_eq!(convert(&["--to", "matpower"]), matpower);
    assert!(convert(&["--to", "raw"]).starts_with("0, 100.0, 33, "));
}
