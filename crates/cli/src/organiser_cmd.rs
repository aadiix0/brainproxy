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
    /// List Organiser folders and item counts.
    FolderList,
    /// Create (or reuse) an Organiser folder by name.
    FolderCreate {
        /// Folder name to create or reuse.
        #[arg(long)]
        name: String,
    },
    /// Add a request/response item to an Organiser folder.
    Add {
        /// Target folder name (created if missing).
        #[arg(long, default_value = "AI Findings")]
        folder: String,
        /// Request URL.
        #[arg(long)]
        url: String,
        /// HTTP method.
        #[arg(long, default_value = "GET")]
        method: String,
        /// Optional raw HTTP request text.
        #[arg(long)]
        raw_request: Option<String>,
        /// Optional raw HTTP response text.
        #[arg(long)]
        raw_response: Option<String>,
        /// Optional highlight color (red, orange, yellow, green, blue, none).
        #[arg(long, default_value = "none")]
        color: String,
        /// Optional triage status (new, in_progress, postponed, done, ignored).
        #[arg(long, default_value = "new")]
        status: String,
        /// Optional review note.
        #[arg(long, default_value = "")]
        notes: String,
    },
    /// Update highlight color, status, or notes on an Organiser item.
    Update {
        /// Organiser item ID to update.
        #[arg(long)]
        item_id: u64,
        /// New highlight color.
        #[arg(long)]
        color: Option<String>,
        /// New triage status.
        #[arg(long)]
        status: Option<String>,
        /// New review note.
        #[arg(long)]
        notes: Option<String>,
    },
}

fn default_organiser_state() -> Value {
    json!({
        "v": 1,
        "nextId": 1,
        "activeCollectionId": "inbox",
        "collections": [{ "id": "inbox", "name": "Inbox" }],
        "items": []
    })
}

fn load_organiser_state(store: &Store) -> Result<Value, Error> {
    let raw = store.meta_get(DATA_KEY)?;
    let parsed = raw
        .as_deref()
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(default_organiser_state);
    Ok(parsed)
}

fn slug_folder_id(prefix: &str, name: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in name.chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_alphanumeric() {
            slug.push(low);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
        if slug.len() >= 32 {
            break;
        }
    }
    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        format!("{prefix}-folder")
    } else {
        format!("{prefix}-{trimmed}")
    }
}

fn find_or_create_folder(state: &mut Value, name: &str) -> (String, bool) {
    let clean = name.trim();
    let target_name = if clean.is_empty() { "AI Findings" } else { clean };
    let collections = state
        .as_object_mut()
        .map(|m| m.entry("collections").or_insert_with(|| json!([])))
        .and_then(Value::as_array_mut);
    if let Some(cols) = collections {
        if let Some(found) = cols
            .iter()
            .find(|c| c.get("name").and_then(Value::as_str).is_some_and(|n| n.eq_ignore_ascii_case(target_name)))
        {
            if let Some(id) = found.get("id").and_then(Value::as_str) {
                return (id.to_string(), false);
            }
        }
        let id = slug_folder_id("mcp", target_name);
        cols.push(json!({ "id": id, "name": target_name }));
        return (id, true);
    }
    ("inbox".to_string(), false)
}

fn normalize_status(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().replace(' ', "_").as_str() {
        "in_progress" => "in_progress",
        "postponed" => "postponed",
        "done" => "done",
        "ignored" => "ignored",
        _ => "new",
    }
}

fn read_json_object(limit: usize, label: &str) -> Result<String, Error> {
    let mut input = Vec::new();
    std::io::stdin().take(limit as u64 + 1).read_to_end(&mut input)?;
    if input.len() > limit {
        return Err(Error::InvalidInput(format!("{label} exceeds {} MiB limit", limit / (1024 * 1024))));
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
            out.ok(json!({ "saved": true, "bytes": bytes }), || format!("saved Organiser state ({bytes} bytes)"));
        }
        OrganiserCmd::FolderList => {
            let store = Store::open(project)?;
            let state = load_organiser_state(&store)?;
            let items = state.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
            let folders: Vec<Value> = state
                .get("collections")
                .and_then(Value::as_array)
                .map(|cols| {
                    cols.iter()
                        .map(|c| {
                            let id = c.get("id").and_then(Value::as_str).unwrap_or("inbox");
                            let name = c.get("name").and_then(Value::as_str).unwrap_or("Inbox");
                            let count = items
                                .iter()
                                .filter(|i| i.get("collectionId").and_then(Value::as_str) == Some(id))
                                .count();
                            json!({ "id": id, "name": name, "count": count })
                        })
                        .collect()
                })
                .unwrap_or_default();
            let total = folders.len();
            out.ok(json!({ "folders": folders }), || format!("{total} Organiser folder(s)"));
        }
        OrganiserCmd::FolderCreate { name } => {
            let store = Store::open(project)?;
            let mut state = load_organiser_state(&store)?;
            let (folder_id, created) = find_or_create_folder(&mut state, &name);
            let encoded = serde_json::to_string(&state)
                .map_err(|e| Error::InvalidInput(format!("organiser data: {e}")))?;
            store.meta_set(DATA_KEY, Some(&encoded))?;
            out.ok(
                json!({ "folder_id": folder_id, "name": name.trim(), "created": created }),
                || format!("Organiser folder {folder_id} ready"),
            );
        }
        OrganiserCmd::Add {
            folder,
            url,
            method,
            raw_request,
            raw_response,
            color,
            status,
            notes,
        } => {
            let store = Store::open(project)?;
            let mut state = load_organiser_state(&store)?;
            let (folder_id, created_folder) = find_or_create_folder(&mut state, &folder);
            let next_id = state.get("nextId").and_then(Value::as_u64).unwrap_or(1);
            let upper_method = method.to_ascii_uppercase();
            let origin_client = if crate::mcp::in_tool_call() { "mcp" } else { "cli" };
            let req_text = raw_request.unwrap_or_else(|| format!("{upper_method} / HTTP/1.1\r\n\r\n"));
            let resp_text = raw_response.unwrap_or_default();
            let item = json!({
                "id": next_id,
                "collectionId": folder_id,
                "url": url,
                "method": upper_method,
                "rawRequest": req_text,
                "rawResponse": resp_text,
                "color": color.to_ascii_lowercase(),
                "status": normalize_status(&status),
                "notes": notes,
                "tool": format!("MCP ({origin_client})"),
            });
            if let Some(obj) = state.as_object_mut() {
                obj.insert("nextId".into(), json!(next_id + 1));
                let arr = obj.entry("items").or_insert_with(|| json!([]));
                if let Some(items) = arr.as_array_mut() {
                    items.push(item);
                }
            }
            let encoded = serde_json::to_string(&state)
                .map_err(|e| Error::InvalidInput(format!("organiser data: {e}")))?;
            store.meta_set(DATA_KEY, Some(&encoded))?;
            out.ok(
                json!({
                    "item_id": next_id,
                    "folder_id": folder_id,
                    "folder": folder.trim(),
                    "created_folder": created_folder,
                    "origin": origin_client
                }),
                || format!("added Organiser item #{next_id} to {folder_id}"),
            );
        }
        OrganiserCmd::Update {
            item_id,
            color,
            status,
            notes,
        } => {
            let store = Store::open(project)?;
            let mut state = load_organiser_state(&store)?;
            let mut updated = false;
            if let Some(items) = state.get_mut("items").and_then(Value::as_array_mut) {
                if let Some(obj) = items
                    .iter_mut()
                    .find(|i| i.get("id").and_then(Value::as_u64) == Some(item_id))
                    .and_then(Value::as_object_mut)
                {
                    if let Some(c) = color {
                        obj.insert("color".into(), json!(c.to_ascii_lowercase()));
                    }
                    if let Some(s) = status {
                        obj.insert("status".into(), json!(normalize_status(&s)));
                    }
                    if let Some(n) = notes {
                        obj.insert("notes".into(), json!(n));
                    }
                    updated = true;
                }
            }
            if !updated {
                return Err(Error::NotFound(format!("Organiser item #{item_id} not found")));
            }
            let encoded = serde_json::to_string(&state)
                .map_err(|e| Error::InvalidInput(format!("organiser data: {e}")))?;
            store.meta_set(DATA_KEY, Some(&encoded))?;
            out.ok(json!({ "item_id": item_id, "updated": true }), || {
                format!("updated Organiser item #{item_id}")
            });
        }
    }
    Ok(())
}
