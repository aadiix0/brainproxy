//! `auth-analyzer`: per-project Auth Analyzer configuration (sessions, colors, Live Proxy Sync
//! rules, filters, settings, columns) and captured endpoint rows, stored in the project file so
//! each `.bpdb` project keeps its own setup permanently.

use std::io::Read;
use std::path::Path;

use brainproxy_core::store::Store;
use brainproxy_core::Error;
use clap::Subcommand;
use serde_json::{json, Value};

use crate::output::Out;

const CONFIG_KEY: &str = "auth_analyzer.config";
const ROWS_KEY: &str = "auth_analyzer.rows";
const MAX_CONFIG_BYTES: usize = 4 * 1024 * 1024;
const MAX_ROWS_BYTES: usize = 16 * 1024 * 1024;

#[derive(Subcommand)]
pub enum AuthAnalyzerCmd {
    /// Show the saved Auth Analyzer configuration (sessions, colors, Live Proxy Sync, filters, settings).
    Show,
    /// Save the Auth Analyzer configuration JSON from stdin into the project file.
    Save,
    /// Show the saved Auth Analyzer captured request rows.
    Rows,
    /// Save (or clear) the Auth Analyzer captured request rows JSON from stdin into the project file.
    SaveRows,
}

fn read_json_object(limit: usize, label: &str) -> Result<String, Error> {
    let mut input = Vec::new();
    std::io::stdin().take(limit as u64 + 1).read_to_end(&mut input)?;
    if input.len() > limit {
        return Err(Error::InvalidInput(format!(
            "{label} exceeds {} MiB limit",
            limit / (1024 * 1024)
        )));
    }
    let parsed: Value =
        serde_json::from_slice(&input).map_err(|e| Error::InvalidInput(format!("{label}: invalid JSON ({e})")))?;
    if !parsed.is_object() {
        return Err(Error::InvalidInput(format!("{label}: expected a JSON object")));
    }
    serde_json::to_string(&parsed).map_err(|e| Error::InvalidInput(format!("{label}: {e}")))
}

pub fn auth_analyzer(project: &Path, cmd: AuthAnalyzerCmd, out: &Out) -> Result<(), Error> {
    match cmd {
        AuthAnalyzerCmd::Show => {
            let store = Store::open(project)?;
            let raw = store.meta_get(CONFIG_KEY)?;
            let config: Option<Value> = match raw {
                Some(ref s) => serde_json::from_str(s).ok(),
                None => None,
            };
            let present = config.is_some();
            out.ok(json!({ "present": present, "config": config }), || {
                if present {
                    "Auth Analyzer configuration saved in project".into()
                } else {
                    "no Auth Analyzer configuration saved in project".into()
                }
            });
        }
        AuthAnalyzerCmd::Save => {
            let json_str = read_json_object(MAX_CONFIG_BYTES, "auth-analyzer config")?;
            let bytes = json_str.len();
            let store = Store::open(project)?;
            store.meta_set(CONFIG_KEY, Some(&json_str))?;
            out.ok(json!({ "saved": true, "bytes": bytes }), || {
                format!("saved Auth Analyzer configuration ({bytes} bytes)")
            });
        }
        AuthAnalyzerCmd::Rows => {
            let store = Store::open(project)?;
            let raw = store.meta_get(ROWS_KEY)?;
            let data: Option<Value> = match raw {
                Some(ref s) => serde_json::from_str(s).ok(),
                None => None,
            };
            let present = data.is_some();
            out.ok(json!({ "present": present, "data": data }), || {
                if present {
                    "Auth Analyzer rows saved in project".into()
                } else {
                    "no Auth Analyzer rows saved in project".into()
                }
            });
        }
        AuthAnalyzerCmd::SaveRows => {
            let json_str = read_json_object(MAX_ROWS_BYTES, "auth-analyzer rows")?;
            let bytes = json_str.len();
            let store = Store::open(project)?;
            store.meta_set(ROWS_KEY, Some(&json_str))?;
            out.ok(json!({ "saved": true, "bytes": bytes }), || {
                format!("saved Auth Analyzer rows ({bytes} bytes)")
            });
        }
    }
    Ok(())
}
