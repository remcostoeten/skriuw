use std::{path::Path, process::Command};

use serde_json::Value;

fn run(arguments: &[&str]) -> String {
    let output = Command::new(env!("CARGO_BIN_EXE_skriuw-cli"))
        .args(arguments)
        .output()
        .expect("run skriuw-cli");
    assert!(
        output.status.success(),
        "{arguments:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).expect("utf-8 output")
}

fn json(arguments: &[&str]) -> Value {
    serde_json::from_str(&run(arguments)).expect("JSON output")
}

fn text(path: &Path) -> &str {
    path.to_str().expect("utf-8 path")
}

/// The fields `docs/cli.md` promises. New fields may appear; these may not go.
fn assert_fields(value: &Value, fields: &[&str]) {
    for field in fields {
        assert!(value.get(field).is_some(), "missing {field} in {value}");
    }
}

#[test]
fn machine_readable_output_keeps_its_documented_fields() {
    let directory = tempfile::tempdir().expect("temporary directory");
    let database = directory.path().join("workspace.db");
    let recovery = directory.path().join("recovery");
    let archive = directory.path().join("archive.json");

    run(&["init", text(&database)]);
    run(&["seed", text(&database)]);

    let snapshot = json(&["snapshot", text(&database)]);
    assert_fields(
        &snapshot,
        &[
            "protocolVersion",
            "activeNoteId",
            "nodes",
            "documents",
            "settings",
            "tags",
            "people",
            "tasks",
        ],
    );
    assert_fields(&snapshot["nodes"][0], &["id", "kind", "parentId", "title"]);
    assert_fields(
        &snapshot["documents"][0],
        &["noteId", "markdown", "revision"],
    );

    let hits = json(&["search", text(&database), "showcase"]);
    assert_fields(&hits[0], &["noteId", "title", "snippet", "score"]);

    run(&["backup-rotate", text(&database), text(&recovery)]);
    let manifest = json(&["backup-manifest", text(&recovery)]);
    assert_fields(&manifest, &["artifacts", "pendingDeletions"]);

    run(&["export", text(&database), text(&archive)]);
    let exported: Value =
        serde_json::from_slice(&std::fs::read(&archive).expect("archive")).expect("archive JSON");
    assert_fields(
        &exported,
        &[
            "archiveVersion",
            "exportedAt",
            "protocolVersion",
            "nodes",
            "documents",
        ],
    );
}
