//! `organiser`: per-project Organiser collections, saved items, workflow statuses, highlight
//! colors, and notes stored in the project file so each `.bpdb` project keeps its own setup.

use std::io::Read;
use std::path::Path;

use brainproxy_core::store::Store;
use brainproxy_core::Error;
use clap::Subcommand;
use serde_json::{json, Value};

use crate::output::Out;

const DATA_KEY: &str = "organiser.data";
const MAX_DATA_BYTES: usize = 16 * 1024 * 1024;

#[derive(Subcommand)]
pub enum OrganiserCmd {
    /// Show the saved Organiser collections and items in the project file.
    Show,
    /// Save the Organiser state JSON from stdin into the project file.
    Save,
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

pub fn organiser(project: &Path, cmd: OrganiserCmd, out: &Out) -> Result<(), Error> {
    match cmd {
        OrganiserCmd::Show => {
            let store = Store::open(project)?;
            let raw = store.meta_get(DATA_KEY)?;
            let data: Option<Value> = match raw {
                Some(ref s) => serde_json::from_str(s).ok(),
                None => None,
            };
            let present = data.is_some();
            out.ok(json!({ "present": present, "data": data }), || {
                if present {
                    "Organiser state saved in project".into()
                } else {
                    "no Organiser state saved in project".into()
                }
            });
        }
        OrganiserCmd::Save => {
            let json_str = read_json_object(MAX_DATA_BYTES, "organiser data")?;
            let bytes = json_str.len();
            let store = Store::open(project)?;
            store.meta_set(DATA_KEY, Some(&json_str))?;
            out.ok(json!({ "saved": true, "bytes": bytes }), || {
                format!("saved Organiser state ({bytes} bytes)")
            });
        }
    }
    Ok(())
}
