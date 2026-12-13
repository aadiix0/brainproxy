//! `js`: JavaScript recon and static analysis CLI commands (LinkFinder + GAP + JS Miner + DOM/postMessage Sinks).

use std::io::Read;
use std::path::Path;
use std::time::Duration;

use brainproxy_core::capture::{decode_body, Capture};
use brainproxy_core::guard::Guard;
use brainproxy_core::http::request::split_head_body;
use brainproxy_core::http::{parse_response_head, Client, RawRequest, SendOptions};
use brainproxy_core::js_recon::{decode_inline_sourcemap_sources, JsConfig};
use brainproxy_core::store::Store;
use brainproxy_core::Error;
use clap::Subcommand;
use serde_json::{json, Value};

use crate::output::Out;

#[derive(Subcommand)]
pub enum JsCmd {
    /// Incrementally analyze captured JavaScript, JSON, and inline scripts (or re-scan all with --rescan).
    Scan {
        /// Re-analyze all captured history rows from scratch.
        #[arg(long)]
        rescan: bool,
        /// Restrict analysis to a single host.
        #[arg(long)]
        host: Option<String>,
        /// Analyze a single history entry by id.
        #[arg(long)]
        history_id: Option<i64>,
    },
    /// Domain rollups and analyzed JavaScript file inventory.
    Summary {
        /// Hide scripts matching vendor/exclusion patterns.
        #[arg(long)]
        hide_vendor: bool,
        /// Include inline <script> blocks extracted from HTML pages.
        #[arg(long, default_value_t = true, action = clap::ArgAction::Set)]
        include_inline: bool,
    },
    /// List merged, deduplicated LinkFinder + GAP endpoints extracted from JS files.
    Endpoints {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        file_id: Option<i64>,
        #[arg(long)]
        hide_vendor: bool,
        #[arg(long)]
        search: Option<String>,
    },
    /// List GAP parameters with suspected/special security review tags and Origin/Referer info.
    Params {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        file_id: Option<i64>,
        #[arg(long)]
        hide_vendor: bool,
        /// Only show parameters matching suspected security review categories.
        #[arg(long)]
        special_only: bool,
        /// Filter by a single suspected tag (redirect, ssrf, idor, lfi, xss, sqli, rce, auth).
        #[arg(long)]
        tag: Option<String>,
        #[arg(long)]
        search: Option<String>,
    },
    /// List GAP target-specific wordlist entries harvested from JS responses.
    Words {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        file_id: Option<i64>,
        #[arg(long)]
        hide_vendor: bool,
        #[arg(long, default_value_t = 3)]
        min_len: usize,
        #[arg(long)]
        search: Option<String>,
    },
    /// List JS Miner secrets, cloud URLs, subdomains, source maps, DOM XSS sinks, and postMessage handlers.
    Findings {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        file_id: Option<i64>,
        #[arg(long)]
        hide_vendor: bool,
        /// Filter by category: secret, cloud, subdomain, sourcemap, dom_sink, postmessage.
        #[arg(long)]
        category: Option<String>,
        /// Filter by severity: high, medium, low, info.
        #[arg(long)]
        severity: Option<String>,
        #[arg(long)]
        search: Option<String>,
    },
    /// Return a prettified JS source context window around a match byte offset.
    Context {
        /// Analyzed JS file id.
        file_id: i64,
        /// Byte offset of the matched item inside the script.
        #[arg(long, default_value_t = 0)]
        offset: usize,
    },
    /// Inspect an inline source map passively, or fetch an external .js.map within engagement scope (--fetch).
    Sourcemap {
        /// External source map URL or inline data: URL.
        url: String,
        /// Fetch an external .js.map URL through the engagement scope guard and parse its sources list.
        #[arg(long)]
        fetch: bool,
    },
    /// Dump captured JS files for offline analysis (JS Miner Static Files Dumper).
    Dump {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        hide_vendor: bool,
    },
    /// Import and immediately analyze a JS file or pasted script from stdin.
    Analyze {
        /// Target URL to associate with this script (e.g. https://app.example.com/static/app.js).
        #[arg(long)]
        url: String,
        /// Optional originating page Referer URL.
        #[arg(long)]
        referer: Option<String>,
    },
    /// Read or update project JS analyzer toggles, exclusions, and notification preferences.
    #[command(subcommand)]
    Config(JsConfigCmd),
}

#[derive(Subcommand)]
pub enum JsConfigCmd {
    /// Show the current project JS analysis configuration.
    Get,
    /// Save JS analysis configuration JSON from stdin.
    Set,
}

pub fn js(project: &Path, cmd: JsCmd, out: &Out) -> Result<(), Error> {
    match cmd {
        JsCmd::Scan { rescan, host, history_id } => {
            let mut store = Store::open(project)?;
            let report = store.js_scan(rescan, host.as_deref(), history_id)?;
            out.ok(serde_json::to_value(&report).unwrap_or_else(|_| json!({})), || {
                format!(
                    "analyzed {} JS file(s): {} endpoints, {} params, {} findings",
                    report.files_analyzed, report.endpoints_found, report.params_found, report.findings_found
                )
            });
        }
        JsCmd::Summary { hide_vendor, include_inline } => {
            let store = Store::open(project)?;
            let val = store.js_summary(hide_vendor, include_inline)?;
            let n = val["files"].as_array().map(|a| a.len()).unwrap_or(0);
            out.ok(val, || format!("{n} analyzed JS file(s)"));
        }
        JsCmd::Endpoints { host, file_id, hide_vendor, search } => {
            let store = Store::open(project)?;
            let val = store.js_endpoints(host.as_deref(), file_id, hide_vendor, search.as_deref())?;
            let n = val["items"].as_array().map(|a| a.len()).unwrap_or(0);
            out.ok(val, || format!("{n} endpoint(s)"));
        }
        JsCmd::Params { host, file_id, hide_vendor, special_only, tag, search } => {
            let store = Store::open(project)?;
            let val = store.js_params(
                host.as_deref(),
                file_id,
                hide_vendor,
                special_only,
                tag.as_deref(),
                search.as_deref(),
            )?;
            let n = val["items"].as_array().map(|a| a.len()).unwrap_or(0);
            out.ok(val, || format!("{n} parameter(s)"));
        }
        JsCmd::Words { host, file_id, hide_vendor, min_len, search } => {
            let store = Store::open(project)?;
            let val = store.js_words(host.as_deref(), file_id, hide_vendor, min_len, search.as_deref())?;
            let n = val["items"].as_array().map(|a| a.len()).unwrap_or(0);
            out.ok(val, || format!("{n} word(s)"));
        }
        JsCmd::Findings { host, file_id, hide_vendor, category, severity, search } => {
            let store = Store::open(project)?;
            let val = store.js_findings(
                host.as_deref(),
                file_id,
                hide_vendor,
                category.as_deref(),
                severity.as_deref(),
                search.as_deref(),
            )?;
            let n = val["items"].as_array().map(|a| a.len()).unwrap_or(0);
            out.ok(val, || format!("{n} finding(s)"));
        }
        JsCmd::Context { file_id, offset } => {
            let store = Store::open(project)?;
            let snippet = store.js_context(file_id, offset)?;
            let line_count = snippet.lines.len();
            out.ok(serde_json::to_value(&snippet).unwrap_or_else(|_| json!({})), || {
                format!("{line_count} context line(s)")
            });
        }
        JsCmd::Sourcemap { url, fetch } => {
            if url.starts_with("data:") {
                let sources = decode_inline_sourcemap_sources(&url).unwrap_or_default();
                let count = sources.len();
                out.ok(json!({ "url": url, "fetched": false, "sources": sources }), || {
                    format!("{count} source file(s) in inline source map")
                });
                return Ok(());
            }
            if !fetch {
                out.ok(
                    json!({ "url": url, "fetched": false, "sources": [], "note": "Pass --fetch to retrieve this .js.map within engagement scope." }),
                    || "source map reference (pass --fetch to inspect)".into(),
                );
                return Ok(());
            }
            let store = Store::open(project)?;
            let guard = Guard::load(store.engagement()?)?;
            let client = Client::new(SendOptions {
                timeout: Duration::from_secs(20),
                verify_tls: false,
                sni: None,
                guard: Some(guard),
                ..Default::default()
            });
            let (req, target) =
                RawRequest::build("GET", &url, &[("Accept".into(), "application/json,*/*".into())], b"")?;
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| Error::Protocol(e.to_string()))?;
            let ex = rt.block_on(client.send(&req, &target))?;
            let cap = Capture::new(
                "send",
                &target,
                req.as_bytes(),
                Some(&ex.response),
                i64::try_from(ex.duration_ms).ok(),
                None,
            );
            let history_id = store.record(&cap)?;
            let head = parse_response_head(&ex.response)?;
            let decoded = decode_body(&head.headers, split_head_body(&ex.response).1);
            let parsed: Value = serde_json::from_slice(&decoded).unwrap_or_default();
            let sources: Vec<String> = parsed
                .get("sources")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default();
            let count = sources.len();
            out.ok(
                json!({
                    "url": url,
                    "fetched": true,
                    "status": head.status,
                    "history_id": history_id,
                    "sources": sources,
                }),
                || format!("fetched source map ({}): {} source file(s)", head.status, count),
            );
        }
        JsCmd::Dump { host, hide_vendor } => {
            let store = Store::open(project)?;
            let val = store.js_dump(host.as_deref(), hide_vendor)?;
            let n = val["count"].as_u64().unwrap_or(0);
            out.ok(val, || format!("dumped {n} JS file(s)"));
        }
        JsCmd::Analyze { url, referer } => {
            let mut input = Vec::new();
            std::io::stdin().take(8 * 1024 * 1024 + 1).read_to_end(&mut input)?;
            if input.len() > 8 * 1024 * 1024 {
                return Err(Error::InvalidInput("JS script exceeds 8 MiB limit".into()));
            }
            let body = String::from_utf8_lossy(&input).into_owned();
            let mut store = Store::open(project)?;
            let report = store.js_import_and_scan(&url, &body, referer.as_deref())?;
            out.ok(serde_json::to_value(&report).unwrap_or_else(|_| json!({})), || {
                format!(
                    "analyzed script: {} endpoints, {} params, {} findings",
                    report.endpoints_found, report.params_found, report.findings_found
                )
            });
        }
        JsCmd::Config(JsConfigCmd::Get) => {
            let store = Store::open(project)?;
            let cfg = store.js_config_get()?;
            out.ok(serde_json::to_value(&cfg).unwrap_or_else(|_| json!({})), || "loaded JS config".into());
        }
        JsCmd::Config(JsConfigCmd::Set) => {
            let mut input = Vec::new();
            std::io::stdin().take(256 * 1024 + 1).read_to_end(&mut input)?;
            if input.len() > 256 * 1024 {
                return Err(Error::InvalidInput("JS config exceeds 256 KiB limit".into()));
            }
            let cfg: JsConfig = serde_json::from_slice(&input)
                .map_err(|e| Error::InvalidInput(format!("invalid JS config JSON: {e}")))?;
            let store = Store::open(project)?;
            store.js_config_set(&cfg)?;
            out.ok(serde_json::to_value(&cfg).unwrap_or_else(|_| json!({})), || "saved JS config".into());
        }
    }
    Ok(())
}
