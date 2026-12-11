//! Per-project Auth Analyzer persistence (`auth-analyzer show/save/rows/save-rows`).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{json, Value};

struct Env {
    dir: PathBuf,
    project_a: PathBuf,
    project_b: PathBuf,
}

impl Env {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("bp-aa-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let env = Self { project_a: dir.join("a.bpdb"), project_b: dir.join("b.bpdb"), dir };
        env.ok(&env.project_a, &["project", "init"], None);
        env.ok(&env.project_b, &["project", "init"], None);
        env
    }

    fn ok(&self, project: &Path, args: &[&str], stdin_data: Option<&str>) -> Value {
        let mut c = Command::new(env!("CARGO_BIN_EXE_brainproxy"));
        c.env_remove("BRAINPROXY_PROJECT")
            .args(["--format", "json", "--home"])
            .arg(self.dir.join("home"))
            .arg("--project")
            .arg(project)
            .args(args);
        if stdin_data.is_some() {
            c.stdin(Stdio::piped());
        }
        c.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = c.spawn().unwrap();
        if let Some(body) = stdin_data {
            child.stdin.take().unwrap().write_all(body.as_bytes()).unwrap();
        }
        let out = child.wait_with_output().unwrap();
        let v: Value = serde_json::from_slice(&out.stdout)
            .unwrap_or_else(|e| panic!("bad JSON ({e}): {}", String::from_utf8_lossy(&out.stdout)));
        assert_eq!(out.status.code().unwrap(), 0, "{args:?} -> {v}");
        v["data"].clone()
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn config_and_rows_persist_per_project_and_clear() {
    let env = Env::new("persist");

    // Empty initially
    let empty_cfg = env.ok(&env.project_a, &["auth-analyzer", "show"], None);
    assert_eq!(empty_cfg["present"], false);

    // Save config (session + color + Live Proxy Sync) to project A
    let cfg_a = json!({
        "v": 1,
        "sessions": [{
            "id": "s1",
            "name": "attacker",
            "color": "#e06c75",
            "autoSyncList": [{
                "id": "sync-1",
                "triggerHeaderName": "X-PwnFox-Color",
                "triggerHeaderValue": "red",
                "sourceHeaderName": "Cookie",
                "targetTokenName": "session",
                "currentValue": "tok-abc"
            }]
        }]
    });
    env.ok(&env.project_a, &["auth-analyzer", "save"], Some(&cfg_a.to_string()));

    // Project A restores it; Project B remains isolated
    let loaded_a = env.ok(&env.project_a, &["auth-analyzer", "show"], None);
    assert_eq!(loaded_a["present"], true);
    assert_eq!(loaded_a["config"]["sessions"][0]["name"], "attacker");
    assert_eq!(loaded_a["config"]["sessions"][0]["color"], "#e06c75");
    assert_eq!(loaded_a["config"]["sessions"][0]["autoSyncList"][0]["currentValue"], "tok-abc");

    let loaded_b = env.ok(&env.project_b, &["auth-analyzer", "show"], None);
    assert_eq!(loaded_b["present"], false);

    // Save rows and verify Clear overwrites rows with []
    let rows_a = json!({
        "v": 1,
        "nextRowId": 2,
        "processedHistoryIds": [42],
        "rows": [{ "id": 1, "url": "https://app.example.com/me" }]
    });
    env.ok(&env.project_a, &["auth-analyzer", "save-rows"], Some(&rows_a.to_string()));
    let got_rows = env.ok(&env.project_a, &["auth-analyzer", "rows"], None);
    assert_eq!(got_rows["present"], true);
    assert_eq!(got_rows["data"]["rows"].as_array().unwrap().len(), 1);

    let cleared = json!({ "v": 1, "nextRowId": 2, "processedHistoryIds": [42], "rows": [] });
    env.ok(&env.project_a, &["auth-analyzer", "save-rows"], Some(&cleared.to_string()));
    let got_cleared = env.ok(&env.project_a, &["auth-analyzer", "rows"], None);
    assert_eq!(got_cleared["data"]["rows"].as_array().unwrap().len(), 0);
    assert_eq!(got_cleared["data"]["processedHistoryIds"][0], 42);
}
