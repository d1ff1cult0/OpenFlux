//! Arguments that make no sense, and files as Windows writes them.

use std::process::{Command, Output};

fn openflux(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_openflux"))
        .args(args)
        .output()
        .expect("the openflux binary runs")
}

#[test]
fn a_mistake_in_the_arguments_exits_with_1() {
    // An infinite tolerance once made the start a solution.
    for tol in ["inf", "nan", "0", "-1", "x"] {
        let out = openflux(&["solve", "example:ieee14", "--tol", tol]);
        assert_eq!(out.status.code(), Some(1), "{tol}");
        assert!(out.stdout.is_empty());
    }
    assert_eq!(openflux(&["solve", "--nope"]).status.code(), Some(1));
    assert_eq!(openflux(&["--version"]).status.code(), Some(0));
}

#[test]
fn a_file_can_start_with_a_byte_order_mark() {
    let dir = std::env::temp_dir().join(format!("openflux-mark-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for name in ["c.m", "c.raw", "c.json"] {
        let file = dir.join(name);
        let path = file.to_str().unwrap();
        assert!(
            openflux(&["convert", "example:ieee14", "-o", path])
                .status
                .success()
        );
        let text = std::fs::read_to_string(&file).unwrap();
        std::fs::write(&file, format!("\u{feff}{text}")).unwrap();
        let out = openflux(&["check", path]);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
