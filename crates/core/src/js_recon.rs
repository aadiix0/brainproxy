//! JavaScript static analysis and reconnaissance engine.
//!
//! Combines passive extraction techniques from JS Link Finder (hidden routes and endpoints),
//! GAP / get-all-parameters (endpoints, parameters with suspected-category classification,
//! Origin/Referer provenance, custom wordlists), JS Miner (secrets with Shannon entropy,
//! cloud storage URLs, passive subdomains, HTTP method route inference, source maps, static
//! file dumping), and DOM XSS / `postMessage` sink identification.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::OnceLock;

use base64::Engine as _;
use regex::Regex;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::error::{Error, Result};
use crate::scan::{AlertDef, Confidence, Finding, Message, Risk};
use crate::store::Store;

pub const WATERMARK_KEY: &str = "js.last_id";
pub const CONFIG_KEY: &str = "js.config";

/// Maximum script body size analyzed per resource (8 MiB) so oversized bundles never stall capture.
const MAX_SCRIPT_BYTES: usize = 8 * 1024 * 1024;
const MAX_INLINE_SCRIPTS_PER_HTML: usize = 48;
const MAX_WORDS_PER_FILE: usize = 600;

/// Schema v27 tables for cached JS recon and static analysis results.
pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS js_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    history_id INTEGER NOT NULL,
    scheme TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    url TEXT NOT NULL,
    path TEXT NOT NULL,
    referer TEXT,
    content_type TEXT,
    status INTEGER,
    body_sha256 TEXT NOT NULL,
    is_inline INTEGER NOT NULL DEFAULT 0,
    inline_index INTEGER NOT NULL DEFAULT 0,
    is_vendor INTEGER NOT NULL DEFAULT 0,
    byte_length INTEGER NOT NULL DEFAULT 0,
    endpoint_count INTEGER NOT NULL DEFAULT 0,
    param_count INTEGER NOT NULL DEFAULT 0,
    special_param_count INTEGER NOT NULL DEFAULT 0,
    word_count INTEGER NOT NULL DEFAULT 0,
    secret_count INTEGER NOT NULL DEFAULT 0,
    sink_count INTEGER NOT NULL DEFAULT 0,
    analyzed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    origin TEXT,
    UNIQUE(history_id, is_inline, inline_index)
);
CREATE INDEX IF NOT EXISTS js_files_host ON js_files(scheme, host, port);
CREATE INDEX IF NOT EXISTS js_files_sha ON js_files(body_sha256);

CREATE TABLE IF NOT EXISTS js_endpoints (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    js_file_id INTEGER NOT NULL REFERENCES js_files(id) ON DELETE CASCADE,
    value TEXT NOT NULL,
    kind TEXT NOT NULL,
    http_method TEXT,
    sources TEXT NOT NULL,
    byte_offset INTEGER NOT NULL DEFAULT 0,
    occurrences INTEGER NOT NULL DEFAULT 1,
    UNIQUE(js_file_id, value)
);
CREATE INDEX IF NOT EXISTS js_endpoints_file ON js_endpoints(js_file_id);

CREATE TABLE IF NOT EXISTS js_params (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    js_file_id INTEGER NOT NULL REFERENCES js_files(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    context TEXT NOT NULL,
    suspected_tags TEXT NOT NULL DEFAULT '[]',
    sources TEXT NOT NULL,
    byte_offset INTEGER NOT NULL DEFAULT 0,
    occurrences INTEGER NOT NULL DEFAULT 1,
    UNIQUE(js_file_id, name, context)
);
CREATE INDEX IF NOT EXISTS js_params_file ON js_params(js_file_id);

CREATE TABLE IF NOT EXISTS js_words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    js_file_id INTEGER NOT NULL REFERENCES js_files(id) ON DELETE CASCADE,
    word TEXT NOT NULL,
    occurrences INTEGER NOT NULL DEFAULT 1,
    UNIQUE(js_file_id, word)
);
CREATE INDEX IF NOT EXISTS js_words_file ON js_words(js_file_id);

CREATE TABLE IF NOT EXISTS js_findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    js_file_id INTEGER NOT NULL REFERENCES js_files(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    rule_id TEXT NOT NULL,
    rule_name TEXT NOT NULL,
    severity TEXT NOT NULL,
    confidence TEXT NOT NULL,
    entropy REAL,
    match_value TEXT NOT NULL,
    detail_note TEXT NOT NULL DEFAULT '',
    byte_offset INTEGER NOT NULL DEFAULT 0,
    finding_id INTEGER
);
CREATE INDEX IF NOT EXISTS js_findings_file ON js_findings(js_file_id);
CREATE INDEX IF NOT EXISTS js_findings_cat ON js_findings(category);
";

/// Per-project JS analysis configuration (selective extractor toggles, exclusions, and notifications).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct JsConfig {
    pub links: bool,
    pub params: bool,
    pub words: bool,
    pub secrets: bool,
    pub sinks: bool,
    pub include_inline: bool,
    pub sync_findings: bool,
    pub notify_endpoints: bool,
    pub exclude_patterns: Vec<String>,
    pub exclude_extensions: Vec<String>,
}

impl Default for JsConfig {
    fn default() -> Self {
        Self {
            links: true,
            params: true,
            words: true,
            secrets: true,
            sinks: true,
            include_inline: true,
            sync_findings: true,
            notify_endpoints: false,
            exclude_patterns: default_vendor_patterns().into_iter().map(String::from).collect(),
            exclude_extensions: default_excluded_extensions().into_iter().map(String::from).collect(),
        }
    }
}

pub fn default_vendor_patterns() -> Vec<&'static str> {
    vec![
        "jquery",
        "google-analytics",
        "googletagmanager",
        "gtag/js",
        "analytics.js",
        "fbevents.js",
        "bootstrap",
        "popper",
        "lodash",
        "moment.min",
        "react-dom",
        "react.production",
        "polyfill",
        "webpack-runtime",
        "hot-update",
        "clarity.ms",
        "sentry",
        "intercom",
        "hotjar",
        "recaptcha",
    ]
}

pub fn default_excluded_extensions() -> Vec<&'static str> {
    vec![
        ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp", ".woff", ".woff2", ".ttf", ".eot", ".otf", ".css",
        ".scss", ".less", ".mp4", ".mp3", ".wav", ".webm", ".pdf", ".zip", ".gz",
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtractedEndpoint {
    pub value: String,
    pub kind: String,
    pub http_method: Option<String>,
    pub sources: String,
    pub byte_offset: usize,
    pub occurrences: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtractedParam {
    pub name: String,
    pub context: String,
    pub suspected_tags: Vec<String>,
    pub sources: String,
    pub byte_offset: usize,
    pub occurrences: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtractedWord {
    pub word: String,
    pub occurrences: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtractedFinding {
    pub category: String,
    pub rule_id: String,
    pub rule_name: String,
    pub severity: String,
    pub confidence: String,
    pub entropy: Option<f64>,
    pub match_value: String,
    pub detail_note: String,
    pub byte_offset: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ScriptAnalysis {
    pub endpoints: Vec<ExtractedEndpoint>,
    pub params: Vec<ExtractedParam>,
    pub words: Vec<ExtractedWord>,
    pub findings: Vec<ExtractedFinding>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextLine {
    pub num: usize,
    pub text: String,
    pub is_match: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContextSnippet {
    pub file_id: i64,
    pub history_id: i64,
    pub url: String,
    pub referer: Option<String>,
    pub is_inline: bool,
    pub match_line: usize,
    pub lines: Vec<ContextLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanAlert {
    pub file_id: i64,
    pub url: String,
    pub category: String,
    pub rule_name: String,
    pub severity: String,
    pub match_preview: String,
    pub byte_offset: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanReport {
    pub scanned_history: usize,
    pub files_analyzed: usize,
    pub endpoints_found: usize,
    pub params_found: usize,
    pub findings_found: usize,
    pub synced_findings: usize,
    pub alerts: Vec<ScanAlert>,
}

/// Safe UTF-8 char-boundary floor at or before `idx`.
fn floor_boundary(s: &str, idx: usize) -> usize {
    let mut i = idx.min(s.len());
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// Safe UTF-8 char-boundary ceiling at or after `idx`.
fn ceil_boundary(s: &str, idx: usize) -> usize {
    let mut i = idx.min(s.len());
    while i < s.len() && !s.is_char_boundary(i) {
        i += 1;
    }
    i
}

/// Computes Shannon entropy (bits per byte) of `s` to filter low-entropy secret false positives.
pub fn shannon_entropy(s: &str) -> f64 {
    if s.is_empty() {
        return 0.0;
    }
    let mut counts = [0u32; 256];
    let bytes = s.as_bytes();
    for &b in bytes {
        counts[usize::from(b)] += 1;
    }
    let len = bytes.len() as f64;
    let mut h = 0.0;
    for &c in &counts {
        if c > 0 {
            let p = f64::from(c) / len;
            h -= p * p.log2();
        }
    }
    (h * 100.0).round() / 100.0
}

/// Classifies a parameter name against GAP-style suspected/special security review categories.
pub fn classify_suspected_param(raw: &str) -> Vec<&'static str> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return Vec::new();
    }
    let mut tags = Vec::new();
    let has_any = |needles: &[&str]| {
        needles.iter().any(|&n| lower == n || lower.ends_with(&format!("_{n}")) || lower.starts_with(&format!("{n}_")))
    };

    if has_any(&[
        "redirect",
        "redirect_uri",
        "redirect_url",
        "next",
        "return",
        "return_url",
        "returnto",
        "continue",
        "dest",
        "destination",
        "goto",
        "rurl",
        "checkout_url",
        "callback_url",
        "forward",
        "redir",
    ]) || lower.contains("redirect")
        || lower.contains("returnurl")
    {
        tags.push("redirect");
    }
    if has_any(&[
        "url",
        "uri",
        "webhook",
        "endpoint",
        "host",
        "domain",
        "proxy",
        "fetch",
        "feed",
        "img_url",
        "avatar_url",
        "site",
        "src",
        "target",
        "origin",
        "referer",
        "referrer",
    ]) || lower.ends_with("url")
        || lower.ends_with("uri")
    {
        tags.push("ssrf");
    }
    if has_any(&[
        "id",
        "user_id",
        "userid",
        "uid",
        "account_id",
        "account",
        "order_id",
        "profile_id",
        "org_id",
        "tenant_id",
        "member_id",
        "invoice_id",
        "doc_id",
        "customer_id",
        "uuid",
        "owner",
        "user",
    ]) {
        tags.push("idor");
    }
    if has_any(&[
        "file", "filename", "filepath", "path", "doc", "document", "folder", "root", "pg", "page", "template",
        "include", "dir", "view", "layout", "download", "asset",
    ]) {
        tags.push("lfi");
    }
    if has_any(&[
        "q",
        "query",
        "search",
        "s",
        "keyword",
        "msg",
        "message",
        "error",
        "title",
        "name",
        "text",
        "html",
        "body",
        "comment",
        "callback",
        "jsonp",
        "label",
        "desc",
        "description",
    ]) {
        tags.push("xss");
    }
    if has_any(&[
        "sort", "order", "order_by", "sort_by", "filter", "where", "table", "column", "field", "limit", "offset",
        "group", "select", "category", "item",
    ]) {
        tags.push("sqli");
    }
    if has_any(&[
        "cmd", "command", "exec", "execute", "run", "ping", "shell", "script", "code", "eval", "daemon", "process",
    ]) {
        tags.push("rce");
    }
    if has_any(&[
        "token",
        "api_key",
        "apikey",
        "key",
        "secret",
        "auth",
        "jwt",
        "session",
        "role",
        "admin",
        "is_admin",
        "debug",
        "preview",
        "scope",
        "permission",
        "permissions",
        "tier",
        "price",
        "plan",
        "password",
    ]) {
        tags.push("auth");
    }
    tags
}

/// Returns whether a URL/path matches vendor or user-configured exclusion patterns.
pub fn is_vendor_script(url: &str, cfg: &JsConfig) -> bool {
    let lower = url.to_ascii_lowercase();
    cfg.exclude_patterns.iter().any(|pat| {
        let p = pat.trim().to_ascii_lowercase();
        !p.is_empty() && lower.contains(&p)
    })
}

fn is_excluded_endpoint(value: &str, cfg: &JsConfig) -> bool {
    let clean = value.split(['?', '#']).next().unwrap_or(value).to_ascii_lowercase();
    if clean.len() < 2 || clean.len() > 260 {
        return true;
    }
    if matches!(clean.as_str(), "/" | "//" | "./" | "../" | "http://" | "https://" | "ws://" | "wss://" | "/." | "/..")
    {
        return true;
    }
    // Filter XML namespaces, MIME types, and noisy schema URIs.
    if clean.starts_with("http://www.w3.org/")
        || clean.starts_with("https://www.w3.org/")
        || clean.starts_with("http://schemas.")
        || clean.starts_with("https://schemas.")
        || clean.starts_with("application/")
        || clean.starts_with("text/")
        || clean.starts_with("image/")
        || clean.starts_with("audio/")
        || clean.starts_with("video/")
        || clean.starts_with("font/")
    {
        return true;
    }
    cfg.exclude_extensions.iter().any(|ext| {
        let e = ext.trim().to_ascii_lowercase();
        !e.is_empty() && clean.ends_with(&e)
    })
}

fn classify_endpoint_kind(value: &str) -> &'static str {
    let lower = value.to_ascii_lowercase();
    if lower.starts_with("ws://") || lower.starts_with("wss://") {
        "websocket"
    } else if lower.contains("graphql") || lower.contains("/gql") {
        "graphql"
    } else if lower.starts_with("http://") || lower.starts_with("https://") {
        "full_url"
    } else if lower.contains("/api/")
        || lower.starts_with("/api")
        || lower.contains("/v1/")
        || lower.contains("/v2/")
        || lower.contains("/v3/")
        || lower.contains("/rest/")
        || lower.contains("/rpc/")
    {
        "api"
    } else {
        "relative"
    }
}

fn is_js_keyword(word: &str) -> bool {
    matches!(
        word,
        "abstract"
            | "arguments"
            | "async"
            | "await"
            | "boolean"
            | "break"
            | "byte"
            | "case"
            | "catch"
            | "char"
            | "class"
            | "const"
            | "continue"
            | "debugger"
            | "default"
            | "delete"
            | "do"
            | "double"
            | "else"
            | "enum"
            | "eval"
            | "export"
            | "extends"
            | "false"
            | "final"
            | "finally"
            | "float"
            | "for"
            | "function"
            | "goto"
            | "if"
            | "implements"
            | "import"
            | "in"
            | "instanceof"
            | "int"
            | "interface"
            | "let"
            | "long"
            | "native"
            | "new"
            | "null"
            | "package"
            | "private"
            | "protected"
            | "public"
            | "return"
            | "short"
            | "static"
            | "super"
            | "switch"
            | "synchronized"
            | "this"
            | "throw"
            | "throws"
            | "transient"
            | "true"
            | "try"
            | "typeof"
            | "undefined"
            | "var"
            | "void"
            | "volatile"
            | "while"
            | "with"
            | "yield"
            | "prototype"
            | "constructor"
            | "length"
            | "toString"
            | "valueOf"
            | "hasOwnProperty"
            | "object"
            | "string"
            | "number"
            | "symbol"
            | "window"
            | "document"
            | "console"
            | "module"
            | "exports"
            | "require"
    )
}

struct Patterns {
    linkfinder: Regex,
    gap_method_call: Regex,
    gap_xhr_open: Regex,
    gap_route_prop: Regex,
    gap_fetch_call: Regex,
    query_param: Regex,
    js_param_call: Regex,
    json_key: Regex,
    html_input_name: Regex,
    word_token: Regex,
    sourcemap_comment: Regex,
    cloud_url: Regex,
    host_in_url: Regex,
    secrets: Vec<(&'static str, &'static str, &'static str, Regex, bool)>,
    generic_secret: Regex,
    dom_sinks: Vec<(&'static str, &'static str, Regex)>,
    dom_sources: Regex,
    pm_listener: Regex,
    pm_sender: Regex,
    inline_script: Regex,
}

fn patterns() -> &'static Patterns {
    static PATS: OnceLock<Patterns> = OnceLock::new();
    PATS.get_or_init(|| {
        let re = |p: &str| Regex::new(p).expect("static js_recon regex must compile");
        Patterns {
            // LinkFinder-style string literal route/URL matcher.
            linkfinder: re(
                r#"["'`]((?:https?|wss?)://[a-zA-Z0-9._~:/?#\[\]@!$&()*+,;=%-]{4,220}|(?:/|\.\./|\./)[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.~:${}-]+){0,12}(?:\?[a-zA-Z0-9_=&%./:+~-]+)?|[a-zA-Z0-9_.-]+/(?:[a-zA-Z0-9_.-]+/)*[a-zA-Z0-9_.-]+\.(?:php|asp|aspx|jsp|json|action|do|cfm|cgi|graphql|gql|map)(?:\?[a-zA-Z0-9_=&%./:+~-]+)?)["'`]"#,
            ),
            // GAP + JS Miner HTTP method route inference.
            gap_method_call: re(
                r#"(?i)\b(?:axios|http|api|client|request|\$http|\$)\.(get|post|put|delete|patch|head|options)\s*\(\s*["'`]([^"'`\s]{2,220})["'`]"#,
            ),
            gap_xhr_open: re(
                r#"(?i)\.open\s*\(\s*["'`](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)["'`]\s*,\s*["'`]([^"'`\s]{2,220})["'`]"#,
            ),
            gap_route_prop: re(
                r#"(?i)\b(?:url|endpoint|apiUrl|api_url|baseUrl|base_url|path|route|action)\s*[:=]\s*["'`]((?:https?://|wss?://|/)[^"'`\s]{1,220})["'`]"#,
            ),
            gap_fetch_call: re(r#"\bfetch\s*\(\s*["'`]([^"'`\s]{2,220})["'`]"#),
            query_param: re(r#"[?&]([a-zA-Z_][a-zA-Z0-9_.-]{0,48})="#),
            js_param_call: re(
                r#"(?:\.(?:append|set|get|delete|has)\s*\(\s*["'`]([a-zA-Z_][a-zA-Z0-9_.-]{0,48})["'`])"#,
            ),
            json_key: re(r#"["']([a-zA-Z_][a-zA-Z0-9_-]{1,40})["']\s*:"#),
            html_input_name: re(r#"(?i)<(?:input|select|textarea)\b[^>]*\bname\s*=\s*["']([a-zA-Z0-9_.\[\]-]{1,48})["']"#),
            word_token: re(r#"\b[a-zA-Z][a-zA-Z0-9_-]{2,39}\b"#),
            sourcemap_comment: re(r#"(?m)[/@][#@]\s*sourceMappingURL\s*=\s*([^\s"'<>]+)"#),
            cloud_url: re(
                r#"https?://(?:[a-zA-Z0-9.-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:/[^\s"'`<>]*)?|s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com/[a-zA-Z0-9._-]+(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.cloudfront\.net(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.blob\.core\.windows\.net(?:/[^\s"'`<>]*)?|storage\.googleapis\.com/[a-zA-Z0-9._-]+(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.storage\.googleapis\.com(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.firebaseio\.com(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.firebaseapp\.com(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.digitaloceanspaces\.com(?:/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.aliyuncs\.com(?:/[^\s"'`<>]*)?)"#,
            ),
            host_in_url: re(r#"https?://([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9-]{1,63})+)"#),
            secrets: vec![
                ("aws_access_key", "AWS Access Key ID", "high", re(r#"\b((?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16})\b"#), false),
                ("google_api_key", "Google / Firebase API Key", "medium", re(r#"\b(AIza[0-9A-Za-z\-_]{35})\b"#), false),
                ("stripe_live_key", "Stripe Live Secret Key", "high", re(r#"\b((?:sk|rk)_live_[0-9a-zA-Z]{24,})\b"#), false),
                ("stripe_pub_key", "Stripe Publishable Key", "low", re(r#"\b(pk_live_[0-9a-zA-Z]{24,})\b"#), false),
                ("github_pat", "GitHub Personal Access Token", "high", re(r#"\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b"#), false),
                ("gitlab_pat", "GitLab Personal Access Token", "high", re(r#"\b(glpat-[A-Za-z0-9\-_]{20,})\b"#), false),
                ("slack_token", "Slack Token", "high", re(r#"\b(xox[baprs]-[0-9A-Za-z-]{10,48})\b"#), false),
                ("slack_webhook", "Slack Webhook URL", "high", re(r#"(https://hooks\.slack\.com/services/T[A-Z0-9]{8,}/B[A-Z0-9]{8,}/[A-Za-z0-9]{20,})"#), false),
                ("sendgrid_key", "SendGrid API Key", "high", re(r#"\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b"#), false),
                ("twilio_sid", "Twilio Account SID", "medium", re(r#"\b(AC[a-f0-9]{32})\b"#), false),
                ("private_key", "Embedded Private Key Block", "high", re(r#"(-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----)"#), false),
                ("jwt_token", "Hardcoded JWT Token", "medium", re(r#"\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b"#), true),
                ("bearer_token", "Hardcoded Bearer Authorization", "high", re(r#"["'`]Bearer\s+([A-Za-z0-9._\-+/=]{20,})["'`]"#), true),
            ],
            generic_secret: re(
                r#"(?i)\b([a-z0-9_]*(?:api_?key|api_?secret|client_?secret|access_?token|auth_?token|secret_?key|private_?key|signing_?key|db_?pass(?:word)?|app_?secret)[a-z0-9_]*)\s*[:=]\s*["'`]([A-Za-z0-9_+/=.:-]{12,120})["'`]"#,
            ),
            dom_sinks: vec![
                ("dom_inner_html", "DOM Sink: innerHTML / outerHTML", re(r#"\.(?:innerHTML|outerHTML)\s*(?:\+?=)"#)),
                ("dom_insert_adj", "DOM Sink: insertAdjacentHTML", re(r#"\.insertAdjacentHTML\s*\("#)),
                ("dom_doc_write", "DOM Sink: document.write", re(r#"\bdocument\.write(?:ln)?\s*\("#)),
                ("dom_eval", "DOM Sink: eval / Function", re(r#"(?:\beval\s*\(|\bnew\s+Function\s*\()"#)),
                ("dom_timer_str", "DOM Sink: setTimeout / setInterval string", re(r#"\b(?:setTimeout|setInterval)\s*\(\s*(?:["'`]|[^,)]*\+)"#)),
                ("dom_location", "DOM Sink: location redirect / open", re(r#"(?:\blocation(?:\.href)?\s*=|\blocation\.(?:assign|replace)\s*\(|\bwindow\.open\s*\()"#)),
                ("dom_react_html", "DOM Sink: dangerouslySetInnerHTML / v-html", re(r#"\b(?:dangerouslySetInnerHTML|v-html)\b"#)),
                ("dom_jquery_html", "DOM Sink: jQuery .html() / .append()", re(r#"\$\([^)]{1,80}\)\.(?:html|append|prepend|after|before)\s*\("#)),
                ("dom_script_src", "DOM Sink: dynamic script/iframe src", re(r#"\b(?:script|iframe|el|elem|node)\.src\s*="#)),
            ],
            dom_sources: re(
                r#"\b(?:location\.(?:search|hash|href|pathname)|document\.(?:URL|documentURI|referrer|cookie)|window\.name|URLSearchParams|localStorage\.getItem|sessionStorage\.getItem)\b"#,
            ),
            pm_listener: re(r#"(?:\baddEventListener\s*\(\s*["'`]message["'`]|\bonmessage\s*=)"#),
            pm_sender: re(r#"\.postMessage\s*\([^)]{1,180}\)"#),
            inline_script: re(r#"(?is)<script\b([^>]*)>(.*?)</script>"#),
        }
    })
}

/// Extracts inline `<script>` bodies (excluding `<script src=...>` and JSON-LD) from an HTML body.
pub fn extract_inline_scripts(html: &str) -> Vec<String> {
    let pats = patterns();
    let mut out = Vec::new();
    for cap in pats.inline_script.captures_iter(html) {
        if out.len() >= MAX_INLINE_SCRIPTS_PER_HTML {
            break;
        }
        let attrs = cap.get(1).map(|m| m.as_str()).unwrap_or("").to_ascii_lowercase();
        if attrs.contains("src=") || attrs.contains("application/ld+json") {
            continue;
        }
        let body = cap.get(2).map(|m| m.as_str().trim()).unwrap_or("");
        if body.len() >= 16 {
            out.push(body.to_string());
        }
    }
    out
}

/// Extracts the `Referer` header value from `history.req_headers` JSON (`[[name, val], ...]`).
pub fn extract_referer(req_headers_json: &str) -> Option<String> {
    let rows: Vec<[String; 2]> = serde_json::from_str(req_headers_json).ok()?;
    rows.into_iter()
        .find(|[k, _]| k.eq_ignore_ascii_case("referer"))
        .map(|[_, v]| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Extracts cookie names and non-standard headers from `history.req_headers` for GAP parameter coverage.
pub fn extract_header_params(req_headers_json: &str) -> Vec<(String, &'static str)> {
    let Ok(rows) = serde_json::from_str::<Vec<[String; 2]>>(req_headers_json) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for [k, v] in rows {
        if k.eq_ignore_ascii_case("cookie") {
            for part in v.split(';') {
                if let Some((name, _)) = part.split_once('=') {
                    let n = name.trim();
                    if !n.is_empty() && n.len() <= 48 {
                        out.push((n.to_string(), "cookie"));
                    }
                }
            }
        } else if k.to_ascii_lowercase().starts_with("x-") && !k.eq_ignore_ascii_case("x-requested-with") {
            out.push((k, "header"));
        }
    }
    out
}

/// Runs the full combined LinkFinder + GAP + JS Miner + DOM/postMessage analysis over one script.
pub fn analyze_script(
    body: &str,
    url: &str,
    host: &str,
    query: Option<&str>,
    req_headers_json: Option<&str>,
    cfg: &JsConfig,
) -> ScriptAnalysis {
    let slice = if body.len() > MAX_SCRIPT_BYTES { &body[..floor_boundary(body, MAX_SCRIPT_BYTES)] } else { body };
    let pats = patterns();
    let mut analysis = ScriptAnalysis::default();

    // ---- 1. Combined Endpoints (LinkFinder + GAP + HTTP method inference) ----
    type EpInfo = (&'static str, Option<String>, bool, bool, usize, usize);
    if cfg.links {
        // value -> (kind, http_method, has_lf, has_gap, first_offset, count)
        let mut ep_map: BTreeMap<String, EpInfo> = BTreeMap::new();
        let mut record_ep = |raw: &str, method: Option<&str>, is_lf: bool, is_gap: bool, offset: usize| {
            let trimmed = raw.trim();
            if is_excluded_endpoint(trimmed, cfg) {
                return;
            }
            let kind = classify_endpoint_kind(trimmed);
            let entry = ep_map.entry(trimmed.to_string()).or_insert((
                kind,
                method.map(|m| m.to_ascii_uppercase()),
                false,
                false,
                offset,
                0,
            ));
            if entry.1.is_none() && method.is_some() {
                entry.1 = method.map(|m| m.to_ascii_uppercase());
            }
            entry.2 |= is_lf;
            entry.3 |= is_gap;
            entry.4 = entry.4.min(offset);
            entry.5 += 1;
        };

        for cap in pats.linkfinder.captures_iter(slice) {
            if let Some(m) = cap.get(1) {
                record_ep(m.as_str(), None, true, false, m.start());
            }
        }
        for cap in pats.gap_method_call.captures_iter(slice) {
            if let (Some(meth), Some(ep)) = (cap.get(1), cap.get(2)) {
                record_ep(ep.as_str(), Some(meth.as_str()), false, true, ep.start());
            }
        }
        for cap in pats.gap_xhr_open.captures_iter(slice) {
            if let (Some(meth), Some(ep)) = (cap.get(1), cap.get(2)) {
                record_ep(ep.as_str(), Some(meth.as_str()), false, true, ep.start());
            }
        }
        for cap in pats.gap_route_prop.captures_iter(slice) {
            if let Some(ep) = cap.get(1) {
                record_ep(ep.as_str(), None, false, true, ep.start());
            }
        }
        for cap in pats.gap_fetch_call.captures_iter(slice) {
            if let Some(ep) = cap.get(1) {
                record_ep(ep.as_str(), Some("GET"), false, true, ep.start());
            }
        }

        analysis.endpoints = ep_map
            .into_iter()
            .map(|(value, (kind, http_method, lf, gap, byte_offset, occurrences))| {
                let sources = match (lf, gap) {
                    (true, true) => "both",
                    (true, false) => "linkfinder",
                    _ => "gap",
                };
                ExtractedEndpoint {
                    value,
                    kind: kind.to_string(),
                    http_method,
                    sources: sources.to_string(),
                    byte_offset,
                    occurrences,
                }
            })
            .collect();
    }

    // ---- 2. GAP Parameters + Suspected/Special Parameter Classification ----
    if cfg.params {
        // (name, context) -> (first_offset, count)
        let mut p_map: BTreeMap<(String, &'static str), (usize, usize)> = BTreeMap::new();
        let mut record_param = |name: &str, ctx: &'static str, offset: usize| {
            let n = name.trim();
            if n.is_empty() || n.len() > 48 || is_js_keyword(n) {
                return;
            }
            let e = p_map.entry((n.to_string(), ctx)).or_insert((offset, 0));
            e.0 = e.0.min(offset);
            e.1 += 1;
        };

        if let Some(q) = query {
            for part in q.split('&') {
                if let Some((k, _)) = part.split_once('=') {
                    record_param(k, "query", 0);
                }
            }
        }
        if let Some(hdrs) = req_headers_json {
            for (name, ctx) in extract_header_params(hdrs) {
                record_param(&name, ctx, 0);
            }
        }
        for cap in pats.query_param.captures_iter(slice) {
            if let Some(m) = cap.get(1) {
                record_param(m.as_str(), "query", m.start());
            }
        }
        for cap in pats.js_param_call.captures_iter(slice) {
            if let Some(m) = cap.get(1) {
                record_param(m.as_str(), "js", m.start());
            }
        }
        for cap in pats.json_key.captures_iter(slice) {
            if let Some(m) = cap.get(1) {
                record_param(m.as_str(), "json", m.start());
            }
        }
        for cap in pats.html_input_name.captures_iter(slice) {
            if let Some(m) = cap.get(1) {
                record_param(m.as_str(), "form", m.start());
            }
        }

        analysis.params = p_map
            .into_iter()
            .map(|((name, ctx), (byte_offset, occurrences))| {
                let suspected_tags = classify_suspected_param(&name).into_iter().map(String::from).collect();
                ExtractedParam {
                    name,
                    context: ctx.to_string(),
                    suspected_tags,
                    sources: "gap".to_string(),
                    byte_offset,
                    occurrences,
                }
            })
            .collect();
    }

    // ---- 3. GAP Words Mode (Target-Specific Dictionary) ----
    if cfg.words {
        let mut word_counts: HashMap<String, usize> = HashMap::new();
        for m in pats.word_token.find_iter(slice) {
            let tok = m.as_str();
            if tok.len() >= 3 && tok.len() <= 40 && !is_js_keyword(tok) {
                *word_counts.entry(tok.to_string()).or_insert(0) += 1;
            }
        }
        let mut words: Vec<ExtractedWord> =
            word_counts.into_iter().map(|(word, occurrences)| ExtractedWord { word, occurrences }).collect();
        words.sort_by(|a, b| b.occurrences.cmp(&a.occurrences).then_with(|| a.word.cmp(&b.word)));
        words.truncate(MAX_WORDS_PER_FILE);
        analysis.words = words;
    }

    // ---- 4. JS Miner Stage (Secrets w/ Entropy, Cloud URLs, Subdomains, Source Maps) ----
    let mut seen_findings: HashSet<(String, String, String)> = HashSet::new();
    let mut push_finding = |f: ExtractedFinding| {
        let discriminator = if matches!(f.category.as_str(), "dom_sink" | "postmessage") {
            f.byte_offset.to_string()
        } else {
            f.match_value.clone()
        };
        let key = (f.category.clone(), f.rule_id.clone(), discriminator);
        if seen_findings.insert(key) {
            analysis.findings.push(f);
        }
    };

    if cfg.secrets {
        for (rule_id, rule_name, severity, re, check_entropy) in &pats.secrets {
            for cap in re.captures_iter(slice) {
                let Some(m) = cap.get(1) else { continue };
                let val = m.as_str();
                let ent = shannon_entropy(val);
                if *check_entropy && ent < 3.4 {
                    continue;
                }
                let confidence = if !*check_entropy || ent >= 4.2 {
                    "high"
                } else if ent >= 3.7 {
                    "medium"
                } else {
                    "low"
                };
                push_finding(ExtractedFinding {
                    category: "secret".to_string(),
                    rule_id: (*rule_id).to_string(),
                    rule_name: (*rule_name).to_string(),
                    severity: (*severity).to_string(),
                    confidence: confidence.to_string(),
                    entropy: Some(ent),
                    match_value: val.to_string(),
                    detail_note: format!("Shannon entropy: {ent:.2} bits/char"),
                    byte_offset: m.start(),
                });
            }
        }

        // Generic high-entropy secret assignments (JS Miner style).
        for cap in pats.generic_secret.captures_iter(slice) {
            let (Some(var_m), Some(val_m)) = (cap.get(1), cap.get(2)) else { continue };
            let val = val_m.as_str();
            let lower_val = val.to_ascii_lowercase();
            if lower_val.contains("example")
                || lower_val.contains("placeholder")
                || lower_val.contains("your_")
                || lower_val.starts_with("http")
            {
                continue;
            }
            let ent = shannon_entropy(val);
            if ent < 3.6 {
                continue;
            }
            let (severity, confidence) = if ent >= 4.3 {
                ("high", "high")
            } else if ent >= 3.9 {
                ("medium", "medium")
            } else {
                ("low", "low")
            };
            push_finding(ExtractedFinding {
                category: "secret".to_string(),
                rule_id: "generic_high_entropy_secret".to_string(),
                rule_name: format!("High-Entropy Secret ({})", var_m.as_str()),
                severity: severity.to_string(),
                confidence: confidence.to_string(),
                entropy: Some(ent),
                match_value: val.to_string(),
                detail_note: format!("Assigned to `{}` · Shannon entropy {ent:.2}", var_m.as_str()),
                byte_offset: val_m.start(),
            });
        }

        // Cloud storage URLs (AWS S3, CloudFront, Azure Blob, GCS, Firebase, DigitalOcean, Alibaba).
        for m in pats.cloud_url.find_iter(slice) {
            push_finding(ExtractedFinding {
                category: "cloud".to_string(),
                rule_id: "cloud_storage_url".to_string(),
                rule_name: "Cloud Storage / Service URL".to_string(),
                severity: "info".to_string(),
                confidence: "high".to_string(),
                entropy: None,
                match_value: m.as_str().to_string(),
                detail_note: "Embedded cloud asset or storage endpoint".to_string(),
                byte_offset: m.start(),
            });
        }

        // Passive Subdomains related to the target's base domain.
        let base_domain = root_domain(host);
        if let Some(root) = base_domain {
            let mut subs = BTreeSet::new();
            for cap in pats.host_in_url.captures_iter(slice) {
                if let Some(m) = cap.get(1) {
                    let h = m.as_str().to_ascii_lowercase();
                    if (h == root || h.ends_with(&format!(".{root}")))
                        && h != host.to_ascii_lowercase()
                        && subs.insert(h.clone())
                    {
                        push_finding(ExtractedFinding {
                            category: "subdomain".to_string(),
                            rule_id: "passive_subdomain".to_string(),
                            rule_name: "Passive Subdomain Reference".to_string(),
                            severity: "info".to_string(),
                            confidence: "high".to_string(),
                            entropy: None,
                            match_value: h,
                            detail_note: format!("Related to target domain `{root}`"),
                            byte_offset: m.start(),
                        });
                    }
                }
            }
        }

        // Source Maps (external .js.map reference or inline base64 map).
        for cap in pats.sourcemap_comment.captures_iter(slice) {
            let Some(m) = cap.get(1) else { continue };
            let map_ref = m.as_str().trim();
            if map_ref.starts_with("data:") {
                let sources_note = decode_inline_sourcemap_sources(map_ref)
                    .map(|srcs| {
                        format!(
                            "Inline source map ({} source files): {}",
                            srcs.len(),
                            srcs.into_iter().take(6).collect::<Vec<_>>().join(", ")
                        )
                    })
                    .unwrap_or_else(|| "Inline base64 source map detected".to_string());
                push_finding(ExtractedFinding {
                    category: "sourcemap".to_string(),
                    rule_id: "inline_sourcemap".to_string(),
                    rule_name: "Inline JavaScript Source Map".to_string(),
                    severity: "low".to_string(),
                    confidence: "high".to_string(),
                    entropy: None,
                    match_value: "data:application/json;base64,...".to_string(),
                    detail_note: sources_note,
                    byte_offset: m.start(),
                });
            } else {
                let resolved = resolve_relative_url(url, map_ref);
                push_finding(ExtractedFinding {
                    category: "sourcemap".to_string(),
                    rule_id: "external_sourcemap".to_string(),
                    rule_name: "JavaScript Source Map Reference".to_string(),
                    severity: "low".to_string(),
                    confidence: "high".to_string(),
                    entropy: None,
                    match_value: resolved,
                    detail_note: format!("Referenced via sourceMappingURL={map_ref}"),
                    byte_offset: m.start(),
                });
            }
        }
    }

    // ---- 5. DOM XSS Sinks & postMessage Audit ----
    if cfg.sinks {
        for (rule_id, rule_name, re) in &pats.dom_sinks {
            for m in re.find_iter(slice).take(25) {
                let win_start = floor_boundary(slice, m.start().saturating_sub(350));
                let win_end = ceil_boundary(slice, m.end().saturating_add(350));
                let window = &slice[win_start..win_end];
                let nearby_sources: Vec<String> = pats
                    .dom_sources
                    .find_iter(window)
                    .map(|s| s.as_str().to_string())
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect();
                let (severity, detail) = if nearby_sources.is_empty() {
                    ("medium", "Dangerous DOM sink; verify whether untrusted input reaches this assignment".to_string())
                } else {
                    ("high", format!("Controllable DOM source nearby: {}", nearby_sources.join(", ")))
                };
                let snippet_end = ceil_boundary(slice, m.end().saturating_add(48));
                let preview = slice[m.start()..snippet_end].lines().next().unwrap_or(m.as_str()).trim();
                push_finding(ExtractedFinding {
                    category: "dom_sink".to_string(),
                    rule_id: (*rule_id).to_string(),
                    rule_name: (*rule_name).to_string(),
                    severity: severity.to_string(),
                    confidence: if nearby_sources.is_empty() { "medium" } else { "high" }.to_string(),
                    entropy: None,
                    match_value: preview.to_string(),
                    detail_note: detail,
                    byte_offset: m.start(),
                });
            }
        }

        // postMessage listeners (check whether `.origin` validation appears in the handler body).
        for m in pats.pm_listener.find_iter(slice).take(25) {
            let handler_window = extract_handler_window(slice, m.start(), m.len() + 650);
            let has_origin_check = handler_window.contains(".origin")
                || handler_window.contains("origin===")
                || handler_window.contains("origin!==")
                || handler_window.contains("origin ==")
                || handler_window.contains("origin !=");
            let (severity, detail) = if has_origin_check {
                ("low", "Origin check detected near message listener — verify exact allowlist logic".to_string())
            } else {
                (
                    "high",
                    "No origin check detected near postMessage listener — inspect handler for DOM XSS/CSRF".to_string(),
                )
            };
            let snippet_end = ceil_boundary(slice, m.end().saturating_add(60));
            let preview = slice[m.start()..snippet_end].lines().next().unwrap_or(m.as_str()).trim();
            push_finding(ExtractedFinding {
                category: "postmessage".to_string(),
                rule_id: "postmessage_listener".to_string(),
                rule_name: "postMessage Listener".to_string(),
                severity: severity.to_string(),
                confidence: if has_origin_check { "medium" } else { "high" }.to_string(),
                entropy: None,
                match_value: preview.to_string(),
                detail_note: detail,
                byte_offset: m.start(),
            });
        }

        // postMessage senders (flag wildcard '*' targetOrigin).
        for m in pats.pm_sender.find_iter(slice).take(25) {
            let call = m.as_str();
            let wildcard = call.contains("\"*\"") || call.contains("'*'") || call.contains("`*`");
            push_finding(ExtractedFinding {
                category: "postmessage".to_string(),
                rule_id: if wildcard { "postmessage_wildcard_sender" } else { "postmessage_sender" }.to_string(),
                rule_name: if wildcard { "postMessage Wildcard Target Origin (*)" } else { "postMessage Sender" }
                    .to_string(),
                severity: if wildcard { "medium" } else { "info" }.to_string(),
                confidence: "high".to_string(),
                entropy: None,
                match_value: call.lines().next().unwrap_or(call).trim().to_string(),
                detail_note: if wildcard {
                    "Wildcard '*' targetOrigin allows any embedding origin to receive the message".to_string()
                } else {
                    "Outbound postMessage call — inspect payload sensitivity and targetOrigin".to_string()
                },
                byte_offset: m.start(),
            });
        }
    }

    analysis
}

fn extract_handler_window(slice: &str, start: usize, max_len: usize) -> &str {
    let end_limit = ceil_boundary(slice, start.saturating_add(max_len));
    let sub = &slice[start..end_limit];
    let mut depth: usize = 0;
    let mut opened = false;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (idx, ch) in sub.char_indices() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '\'' | '"' | '`' => quote = Some(ch),
            '{' => {
                depth += 1;
                opened = true;
            }
            '}' => {
                depth = depth.saturating_sub(1);
                if opened && depth == 0 {
                    return &sub[..idx + ch.len_utf8()];
                }
            }
            _ => {}
        }
    }
    sub
}

/// Decodes a `data:application/json;...;base64,...` inline source map and returns its `sources` list.
pub fn decode_inline_sourcemap_sources(data_url: &str) -> Option<Vec<String>> {
    let (_, b64) = data_url.split_once("base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok()?;
    let val: Value = serde_json::from_slice(&bytes).ok()?;
    let sources =
        val.get("sources")?.as_array()?.iter().filter_map(|v| v.as_str().map(String::from)).collect::<Vec<_>>();
    Some(sources)
}

fn root_domain(host: &str) -> Option<String> {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() || h == "localhost" || h.parse::<std::net::IpAddr>().is_ok() {
        return None;
    }
    let parts: Vec<&str> = h.split('.').filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return None;
    }
    Some(format!("{}.{}", parts[parts.len() - 2], parts[parts.len() - 1]))
}

fn resolve_relative_url(base_url: &str, rel: &str) -> String {
    if rel.starts_with("http://") || rel.starts_with("https://") {
        return rel.to_string();
    }
    if let Ok(base) = url::Url::parse(base_url) {
        if let Ok(joined) = base.join(rel) {
            return joined.to_string();
        }
    }
    rel.to_string()
}

/// Formats a bounded, prettified JS code window around `byte_offset` so minified bundles are readable.
pub fn format_context_lines(body: &str, byte_offset: usize, radius: usize) -> (Vec<ContextLine>, usize) {
    if body.is_empty() {
        return (Vec::new(), 1);
    }
    let clamped = floor_boundary(body, byte_offset.min(body.len()));
    let win_start = floor_boundary(body, clamped.saturating_sub(radius));
    let win_end = ceil_boundary(body, clamped.saturating_add(radius));
    let rel_target = clamped.saturating_sub(win_start);
    let snippet = &body[win_start..win_end];

    let mut formatted = String::with_capacity(snippet.len() + 256);
    let mut indent: usize = 0;
    let mut in_quote: Option<char> = None;
    let mut escaped = false;
    let mut target_line = 1usize;
    let mut current_line = 1usize;
    let mut target_recorded = false;

    for (idx, ch) in snippet.char_indices() {
        if !target_recorded && idx >= rel_target {
            target_line = current_line;
            target_recorded = true;
        }
        if let Some(q) = in_quote {
            formatted.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                in_quote = None;
            }
            if ch == '\n' {
                current_line += 1;
            }
            continue;
        }
        match ch {
            '\'' | '"' | '`' => {
                in_quote = Some(ch);
                formatted.push(ch);
            }
            '{' => {
                formatted.push('{');
                formatted.push('\n');
                current_line += 1;
                indent = (indent + 1).min(8);
                for _ in 0..indent {
                    formatted.push_str("  ");
                }
            }
            '}' => {
                indent = indent.saturating_sub(1);
                if !formatted.ends_with('\n') {
                    formatted.push('\n');
                    current_line += 1;
                }
                for _ in 0..indent {
                    formatted.push_str("  ");
                }
                formatted.push('}');
            }
            ';' => {
                formatted.push(';');
                formatted.push('\n');
                current_line += 1;
                for _ in 0..indent {
                    formatted.push_str("  ");
                }
            }
            '\n' => {
                if !formatted.ends_with('\n') {
                    formatted.push('\n');
                    current_line += 1;
                    for _ in 0..indent {
                        formatted.push_str("  ");
                    }
                }
            }
            '\r' => {}
            _ => formatted.push(ch),
        }
    }

    let all_lines: Vec<String> = formatted.lines().map(String::from).collect();
    if all_lines.is_empty() {
        return (Vec::new(), 1);
    }
    let start_idx = target_line.saturating_sub(16);
    let end_idx = (target_line + 16).min(all_lines.len());
    let lines = all_lines[start_idx..end_idx]
        .iter()
        .enumerate()
        .map(|(i, text)| {
            let num = start_idx + i + 1;
            ContextLine { num, text: text.clone(), is_match: num == target_line }
        })
        .collect();
    (lines, target_line)
}

fn is_js_or_json_response(path: &str, content_type: Option<&str>) -> bool {
    let ct = content_type.unwrap_or("").to_ascii_lowercase();
    if ct.contains("javascript") || ct.contains("ecmascript") || ct.contains("application/json") {
        return true;
    }
    let p = path.to_ascii_lowercase();
    p.ends_with(".js") || p.ends_with(".mjs") || p.ends_with(".cjs") || p.ends_with(".jsx") || p.ends_with(".json")
}

fn is_html_response(path: &str, content_type: Option<&str>) -> bool {
    let ct = content_type.unwrap_or("").to_ascii_lowercase();
    if ct.contains("text/html") || ct.contains("application/xhtml") {
        return true;
    }
    let p = path.to_ascii_lowercase();
    p.ends_with(".html") || p.ends_with(".htm")
}

fn js_alert_def(category: &str) -> &'static AlertDef {
    static SECRET_DEF: OnceLock<AlertDef> = OnceLock::new();
    static CLOUD_DEF: OnceLock<AlertDef> = OnceLock::new();
    static MAP_DEF: OnceLock<AlertDef> = OnceLock::new();
    static SINK_DEF: OnceLock<AlertDef> = OnceLock::new();
    static PM_DEF: OnceLock<AlertDef> = OnceLock::new();
    static LINK_DEF: OnceLock<AlertDef> = OnceLock::new();

    match category {
        "secret" => SECRET_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-miner:secret",
            name: "Hardcoded Secret or API Key in JavaScript",
            risk: Risk::High,
            confidence: Confidence::Medium,
            cwe: 798,
            wasc: 13,
            description: "A client-side JavaScript or JSON response contains a hardcoded credential, API key, token, or high-entropy secret.",
            solution: "Revoke and rotate exposed credentials immediately. Move privileged secrets to server-side configuration and use scoped, short-lived tokens.",
            references: &["https://owasp.org/Top10/A02_2021-Cryptographic_Failures/"],
            tags: &["js-miner", "secrets"],
        }),
        "cloud" => CLOUD_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-miner:cloud-url",
            name: "Cloud Storage URL Referenced in JavaScript",
            risk: Risk::Info,
            confidence: Confidence::High,
            cwe: 200,
            wasc: 13,
            description: "A cloud storage bucket or service URL was found embedded in client-side JavaScript.",
            solution: "Verify bucket ACLs and public listing/write permissions on referenced cloud storage endpoints.",
            references: &[],
            tags: &["js-miner", "cloud"],
        }),
        "sourcemap" => MAP_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-miner:sourcemap",
            name: "JavaScript Source Map Exposed",
            risk: Risk::Low,
            confidence: Confidence::High,
            cwe: 540,
            wasc: 13,
            description: "A JavaScript source map reference or inline base64 source map was found, which may reveal original unminified source code and internal paths.",
            solution: "Strip sourceMappingURL comments and avoid serving .js.map files in production environments.",
            references: &[],
            tags: &["js-miner", "sourcemap"],
        }),
        "dom_sink" => SINK_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-recon:dom-sink",
            name: "Potential DOM XSS Sink in JavaScript",
            risk: Risk::Medium,
            confidence: Confidence::Medium,
            cwe: 79,
            wasc: 8,
            description: "Client-side JavaScript writes to a dangerous DOM execution or HTML injection sink near controllable DOM sources.",
            solution: "Use safe DOM APIs (such as textContent instead of innerHTML) and sanitize untrusted HTML with a vetted sanitizer.",
            references: &["https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html"],
            tags: &["js-recon", "dom-xss"],
        }),
        "postmessage" => PM_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-recon:postmessage",
            name: "Web Messaging (postMessage) Handler Review",
            risk: Risk::Medium,
            confidence: Confidence::Medium,
            cwe: 345,
            wasc: 14,
            description: "Client-side JavaScript registers a window message listener without an obvious event.origin allowlist check, or sends messages to wildcard '*' targetOrigin.",
            solution: "Validate event.origin against an exact allowlist before processing message payloads, and specify an explicit targetOrigin when calling postMessage.",
            references: &[],
            tags: &["js-recon", "postmessage"],
        }),
        _ => LINK_DEF.get_or_init(|| AlertDef {
            alert_ref: "js-link-finder:endpoints",
            name: "JavaScript Endpoints Discovered",
            risk: Risk::Info,
            confidence: Confidence::High,
            cwe: 200,
            wasc: 13,
            description: "Hidden or relative API endpoints were extracted passively from a client-side JavaScript resource.",
            solution: "Ensure all discovered backend routes enforce proper authentication and authorization.",
            references: &[],
            tags: &["js-link-finder", "recon"],
        }),
    }
}

fn mask_secret_preview(category: &str, value: &str) -> String {
    if category != "secret" || value.len() <= 12 {
        return value.to_string();
    }
    let head = &value[..floor_boundary(value, 6)];
    let tail = &value[ceil_boundary(value, value.len().saturating_sub(4))..];
    format!("{head}••••{tail}")
}

impl Store {
    pub fn js_config_get(&self) -> Result<JsConfig> {
        match self.meta_get(CONFIG_KEY)? {
            Some(raw) => Ok(serde_json::from_str(&raw).unwrap_or_default()),
            None => Ok(JsConfig::default()),
        }
    }

    pub fn js_config_set(&self, cfg: &JsConfig) -> Result<()> {
        let json = serde_json::to_string(cfg).map_err(|e| Error::InvalidInput(e.to_string()))?;
        self.meta_set(CONFIG_KEY, Some(&json))?;
        Ok(())
    }

    /// Incrementally analyzes new `history` rows (or all rows when `rescan` is true).
    pub fn js_scan(&mut self, rescan: bool, host_filter: Option<&str>, history_id: Option<i64>) -> Result<ScanReport> {
        let cfg = self.js_config_get()?;
        let watermark: i64 = if rescan || history_id.is_some() {
            0
        } else {
            self.meta_get(WATERMARK_KEY)?.and_then(|s| s.parse().ok()).unwrap_or(0)
        };

        if rescan && host_filter.is_none() && history_id.is_none() {
            self.conn.execute_batch("DELETE FROM js_files;")?;
        }

        struct HistRow {
            id: i64,
            scheme: String,
            host: String,
            port: i64,
            method: String,
            url: String,
            path: String,
            query: Option<String>,
            req_headers: String,
            resp_headers: Option<String>,
            resp_content_type: Option<String>,
            status: Option<i64>,
            resp_body_text: Option<String>,
        }

        let rows: Vec<HistRow> = {
            let mut stmt = self.conn.prepare(
                "SELECT id, scheme, host, port, method, url, path, query, req_headers, resp_headers,
                        resp_content_type, status, resp_body_text
                 FROM history
                 WHERE id > ?1
                   AND (?2 IS NULL OR host = ?2)
                   AND (?3 IS NULL OR id = ?3)
                   AND resp_body_text IS NOT NULL
                   AND source NOT IN ('scan', 'fuzz')
                 ORDER BY id ASC",
            )?;
            let mapped = stmt.query_map(params![watermark, host_filter, history_id], |r| {
                Ok(HistRow {
                    id: r.get(0)?,
                    scheme: r.get(1)?,
                    host: r.get(2)?,
                    port: r.get(3)?,
                    method: r.get(4)?,
                    url: r.get(5)?,
                    path: r.get(6)?,
                    query: r.get(7)?,
                    req_headers: r.get(8)?,
                    resp_headers: r.get(9)?,
                    resp_content_type: r.get(10)?,
                    status: r.get(11)?,
                    resp_body_text: r.get(12)?,
                })
            })?;
            let mut v = Vec::new();
            for row in mapped {
                v.push(row?);
            }
            v
        };

        let mut report = ScanReport {
            scanned_history: rows.len(),
            files_analyzed: 0,
            endpoints_found: 0,
            params_found: 0,
            findings_found: 0,
            synced_findings: 0,
            alerts: Vec::new(),
        };

        let mut max_id = watermark;
        let provenance = crate::provenance::origin();

        for row in rows {
            max_id = max_id.max(row.id);
            let Some(body) = row.resp_body_text.as_deref() else { continue };
            let mut scripts: Vec<(bool, i64, String)> = Vec::new();
            if is_js_or_json_response(&row.path, row.resp_content_type.as_deref()) {
                scripts.push((false, 0, body.to_string()));
            } else if cfg.include_inline && is_html_response(&row.path, row.resp_content_type.as_deref()) {
                for (idx, inline) in extract_inline_scripts(body).into_iter().enumerate() {
                    scripts.push((true, i64::try_from(idx + 1).unwrap_or(1), inline));
                }
            }
            if scripts.is_empty() {
                continue;
            }

            let referer = extract_referer(&row.req_headers);
            let is_vendor = is_vendor_script(&row.url, &cfg);

            for (is_inline, inline_idx, script_text) in scripts {
                let sha = hex::encode(Sha256::digest(script_text.as_bytes()));
                let analysis = analyze_script(
                    &script_text,
                    &row.url,
                    &row.host,
                    row.query.as_deref(),
                    Some(&row.req_headers),
                    &cfg,
                );
                let special_params = analysis.params.iter().filter(|p| !p.suspected_tags.is_empty()).count();
                let secret_cnt = analysis
                    .findings
                    .iter()
                    .filter(|f| matches!(f.category.as_str(), "secret" | "cloud" | "subdomain" | "sourcemap"))
                    .count();
                let sink_cnt = analysis
                    .findings
                    .iter()
                    .filter(|f| matches!(f.category.as_str(), "dom_sink" | "postmessage"))
                    .count();

                self.conn.execute(
                    "DELETE FROM js_files WHERE history_id = ?1 AND is_inline = ?2 AND inline_index = ?3",
                    params![row.id, i64::from(is_inline), inline_idx],
                )?;

                self.conn.execute(
                    "INSERT INTO js_files (
                        history_id, scheme, host, port, url, path, referer, content_type, status,
                        body_sha256, is_inline, inline_index, is_vendor, byte_length,
                        endpoint_count, param_count, special_param_count, word_count,
                        secret_count, sink_count, origin
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
                    params![
                        row.id,
                        row.scheme,
                        row.host,
                        row.port,
                        row.url,
                        row.path,
                        referer,
                        row.resp_content_type,
                        row.status,
                        sha,
                        i64::from(is_inline),
                        inline_idx,
                        i64::from(is_vendor),
                        i64::try_from(script_text.len()).unwrap_or(i64::MAX),
                        i64::try_from(analysis.endpoints.len()).unwrap_or(i64::MAX),
                        i64::try_from(analysis.params.len()).unwrap_or(i64::MAX),
                        i64::try_from(special_params).unwrap_or(i64::MAX),
                        i64::try_from(analysis.words.len()).unwrap_or(i64::MAX),
                        i64::try_from(secret_cnt).unwrap_or(i64::MAX),
                        i64::try_from(sink_cnt).unwrap_or(i64::MAX),
                        provenance,
                    ],
                )?;
                let file_id = self.conn.last_insert_rowid();

                for ep in &analysis.endpoints {
                    self.conn.execute(
                        "INSERT OR IGNORE INTO js_endpoints (js_file_id, value, kind, http_method, sources, byte_offset, occurrences)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            file_id,
                            ep.value,
                            ep.kind,
                            ep.http_method,
                            ep.sources,
                            i64::try_from(ep.byte_offset).unwrap_or(0),
                            i64::try_from(ep.occurrences).unwrap_or(1),
                        ],
                    )?;
                }

                for p in &analysis.params {
                    let tags_json = serde_json::to_string(&p.suspected_tags).unwrap_or_else(|_| "[]".into());
                    self.conn.execute(
                        "INSERT OR IGNORE INTO js_params (js_file_id, name, context, suspected_tags, sources, byte_offset, occurrences)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            file_id,
                            p.name,
                            p.context,
                            tags_json,
                            p.sources,
                            i64::try_from(p.byte_offset).unwrap_or(0),
                            i64::try_from(p.occurrences).unwrap_or(1),
                        ],
                    )?;
                }

                for w in &analysis.words {
                    self.conn.execute(
                        "INSERT OR IGNORE INTO js_words (js_file_id, word, occurrences) VALUES (?1, ?2, ?3)",
                        params![file_id, w.word, i64::try_from(w.occurrences).unwrap_or(1)],
                    )?;
                }

                let mut bridge_findings: Vec<Finding> = Vec::new();
                for f in &analysis.findings {
                    self.conn.execute(
                        "INSERT INTO js_findings (
                            js_file_id, category, rule_id, rule_name, severity, confidence,
                            entropy, match_value, detail_note, byte_offset
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            file_id,
                            f.category,
                            f.rule_id,
                            f.rule_name,
                            f.severity,
                            f.confidence,
                            f.entropy,
                            f.match_value,
                            f.detail_note,
                            i64::try_from(f.byte_offset).unwrap_or(0),
                        ],
                    )?;
                    if !is_vendor && matches!(f.severity.as_str(), "high" | "medium") {
                        if report.alerts.len() < 20 {
                            report.alerts.push(ScanAlert {
                                file_id,
                                url: row.url.clone(),
                                category: f.category.clone(),
                                rule_name: f.rule_name.clone(),
                                severity: f.severity.clone(),
                                match_preview: mask_secret_preview(&f.category, &f.match_value),
                                byte_offset: f.byte_offset,
                            });
                        }
                        if cfg.sync_findings
                            && matches!(f.category.as_str(), "secret" | "sourcemap" | "dom_sink" | "postmessage")
                        {
                            let def = js_alert_def(&f.category);
                            bridge_findings.push(
                                def.raise(f.rule_name.clone(), mask_secret_preview(&f.category, &f.match_value))
                                    .risk(Risk::parse(&f.severity).unwrap_or(def.risk))
                                    .confidence(Confidence::parse(&f.confidence).unwrap_or(def.confidence))
                                    .other_info(f.detail_note.clone()),
                            );
                        }
                    }
                }

                if cfg.notify_endpoints && !is_vendor && !analysis.endpoints.is_empty() && report.alerts.len() < 20 {
                    report.alerts.push(ScanAlert {
                        file_id,
                        url: row.url.clone(),
                        category: "endpoint".to_string(),
                        rule_name: format!("{} JS endpoint(s) discovered", analysis.endpoints.len()),
                        severity: "info".to_string(),
                        match_preview: analysis.endpoints[0].value.clone(),
                        byte_offset: analysis.endpoints[0].byte_offset,
                    });
                }

                if !bridge_findings.is_empty() {
                    let resp_headers = row
                        .resp_headers
                        .as_deref()
                        .and_then(|s| serde_json::from_str::<Vec<[String; 2]>>(s).ok())
                        .map(|v| v.into_iter().map(|[k, val]| (k, val)).collect())
                        .unwrap_or_default();
                    let msg = Message::new(
                        row.id,
                        row.method.clone(),
                        row.url.clone(),
                        row.scheme.clone(),
                        row.host.clone(),
                        u16::try_from(row.port).unwrap_or(443),
                        row.path.clone(),
                        row.query.clone(),
                        Vec::new(),
                        Vec::new(),
                        u16::try_from(row.status.unwrap_or(200)).unwrap_or(200),
                        resp_headers,
                        script_text.as_bytes().to_vec(),
                    );
                    report.synced_findings += self.record_findings("passive", &msg, &bridge_findings)?;
                }

                report.files_analyzed += 1;
                report.endpoints_found += analysis.endpoints.len();
                report.params_found += analysis.params.len();
                report.findings_found += analysis.findings.len();
            }
        }

        if host_filter.is_none() && history_id.is_none() && max_id > watermark {
            self.meta_set(WATERMARK_KEY, Some(&max_id.to_string()))?;
        }

        Ok(report)
    }

    pub fn js_summary(&self, hide_vendor: bool, include_inline: bool) -> Result<Value> {
        let mut stmt = self.conn.prepare(
            "SELECT id, history_id, scheme, host, port, url, path, referer, content_type, status,
                    body_sha256, is_inline, inline_index, is_vendor, byte_length,
                    endpoint_count, param_count, special_param_count, word_count,
                    secret_count, sink_count, analyzed_at
             FROM js_files
             WHERE (?1 = 0 OR is_vendor = 0)
               AND (?2 = 1 OR is_inline = 0)
             ORDER BY host ASC, path ASC, id DESC",
        )?;
        let rows = stmt.query_map(params![i64::from(hide_vendor), i64::from(include_inline)], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "history_id": r.get::<_, i64>(1)?,
                "scheme": r.get::<_, String>(2)?,
                "host": r.get::<_, String>(3)?,
                "port": r.get::<_, i64>(4)?,
                "url": r.get::<_, String>(5)?,
                "path": r.get::<_, String>(6)?,
                "referer": r.get::<_, Option<String>>(7)?,
                "content_type": r.get::<_, Option<String>>(8)?,
                "status": r.get::<_, Option<i64>>(9)?,
                "body_sha256": r.get::<_, String>(10)?,
                "is_inline": r.get::<_, i64>(11)? != 0,
                "inline_index": r.get::<_, i64>(12)?,
                "is_vendor": r.get::<_, i64>(13)? != 0,
                "byte_length": r.get::<_, i64>(14)?,
                "endpoint_count": r.get::<_, i64>(15)?,
                "param_count": r.get::<_, i64>(16)?,
                "special_param_count": r.get::<_, i64>(17)?,
                "word_count": r.get::<_, i64>(18)?,
                "secret_count": r.get::<_, i64>(19)?,
                "sink_count": r.get::<_, i64>(20)?,
                "analyzed_at": r.get::<_, String>(21)?,
            }))
        })?;
        let mut files = Vec::new();
        for row in rows {
            files.push(row?);
        }

        type DomainSummary = (String, String, i64, i64, i64, i64, i64, i64, i64);
        let mut domain_map: BTreeMap<String, DomainSummary> = BTreeMap::new();
        for f in &files {
            let scheme = f["scheme"].as_str().unwrap_or("https").to_string();
            let host = f["host"].as_str().unwrap_or("").to_string();
            let port = f["port"].as_i64().unwrap_or(443);
            let def = (scheme == "http" && port == 80) || (scheme == "https" && port == 443);
            let origin = if def { format!("{scheme}://{host}") } else { format!("{scheme}://{host}:{port}") };
            let entry = domain_map.entry(origin).or_insert((scheme, host, port, 0, 0, 0, 0, 0, 0));
            entry.3 += 1;
            entry.4 += f["endpoint_count"].as_i64().unwrap_or(0);
            entry.5 += f["param_count"].as_i64().unwrap_or(0);
            entry.6 += f["special_param_count"].as_i64().unwrap_or(0);
            entry.7 += f["secret_count"].as_i64().unwrap_or(0);
            entry.8 += f["sink_count"].as_i64().unwrap_or(0);
        }
        let domains: Vec<Value> = domain_map
            .into_iter()
            .map(
                |(
                    origin,
                    (
                        scheme,
                        host,
                        port,
                        file_count,
                        endpoint_count,
                        param_count,
                        special_param_count,
                        secret_count,
                        sink_count,
                    ),
                )| {
                    json!({
                        "origin": origin,
                        "scheme": scheme,
                        "host": host,
                        "port": port,
                        "file_count": file_count,
                        "endpoint_count": endpoint_count,
                        "param_count": param_count,
                        "special_param_count": special_param_count,
                        "secret_count": secret_count,
                        "sink_count": sink_count,
                    })
                },
            )
            .collect();

        Ok(json!({ "domains": domains, "files": files }))
    }

    pub fn js_endpoints(
        &self,
        host: Option<&str>,
        file_id: Option<i64>,
        hide_vendor: bool,
        search: Option<&str>,
    ) -> Result<Value> {
        let like = search.filter(|s| !s.is_empty()).map(|s| format!("%{}%", s.to_ascii_lowercase()));
        let mut stmt = self.conn.prepare(
            "SELECT e.id, e.js_file_id, e.value, e.kind, e.http_method, e.sources, e.byte_offset, e.occurrences,
                    f.url, f.path, f.host, f.scheme, f.port, f.referer, f.history_id
             FROM js_endpoints e
             JOIN js_files f ON f.id = e.js_file_id
             WHERE (?1 IS NULL OR f.host = ?1)
               AND (?2 IS NULL OR e.js_file_id = ?2)
               AND (?3 = 0 OR f.is_vendor = 0)
               AND (?4 IS NULL OR lower(e.value) LIKE ?4 OR lower(f.path) LIKE ?4)
             ORDER BY e.occurrences DESC, e.value ASC
             LIMIT 5000",
        )?;
        let rows = stmt.query_map(params![host, file_id, i64::from(hide_vendor), like], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "js_file_id": r.get::<_, i64>(1)?,
                "value": r.get::<_, String>(2)?,
                "kind": r.get::<_, String>(3)?,
                "http_method": r.get::<_, Option<String>>(4)?,
                "sources": r.get::<_, String>(5)?,
                "byte_offset": r.get::<_, i64>(6)?,
                "occurrences": r.get::<_, i64>(7)?,
                "file_url": r.get::<_, String>(8)?,
                "file_path": r.get::<_, String>(9)?,
                "host": r.get::<_, String>(10)?,
                "scheme": r.get::<_, String>(11)?,
                "port": r.get::<_, i64>(12)?,
                "referer": r.get::<_, Option<String>>(13)?,
                "history_id": r.get::<_, i64>(14)?,
            }))
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(json!({ "items": items }))
    }

    pub fn js_params(
        &self,
        host: Option<&str>,
        file_id: Option<i64>,
        hide_vendor: bool,
        special_only: bool,
        tag: Option<&str>,
        search: Option<&str>,
    ) -> Result<Value> {
        let like = search.filter(|s| !s.is_empty()).map(|s| format!("%{}%", s.to_ascii_lowercase()));
        let tag_like = tag.filter(|s| !s.is_empty()).map(|t| format!("%\"{}\"%", t.to_ascii_lowercase()));
        let mut stmt = self.conn.prepare(
            "SELECT p.id, p.js_file_id, p.name, p.context, p.suspected_tags, p.sources, p.byte_offset, p.occurrences,
                    f.url, f.path, f.host, f.referer, f.history_id
             FROM js_params p
             JOIN js_files f ON f.id = p.js_file_id
             WHERE (?1 IS NULL OR f.host = ?1)
               AND (?2 IS NULL OR p.js_file_id = ?2)
               AND (?3 = 0 OR f.is_vendor = 0)
               AND (?4 = 0 OR p.suspected_tags != '[]')
               AND (?5 IS NULL OR p.suspected_tags LIKE ?5)
               AND (?6 IS NULL OR lower(p.name) LIKE ?6 OR lower(f.path) LIKE ?6)
             ORDER BY (p.suspected_tags != '[]') DESC, p.occurrences DESC, p.name ASC
             LIMIT 5000",
        )?;
        let rows = stmt.query_map(
            params![host, file_id, i64::from(hide_vendor), i64::from(special_only), tag_like, like],
            |r| {
                let tags_raw: String = r.get(4)?;
                let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
                Ok(json!({
                    "id": r.get::<_, i64>(0)?,
                    "js_file_id": r.get::<_, i64>(1)?,
                    "name": r.get::<_, String>(2)?,
                    "context": r.get::<_, String>(3)?,
                    "suspected_tags": tags,
                    "sources": r.get::<_, String>(5)?,
                    "byte_offset": r.get::<_, i64>(6)?,
                    "occurrences": r.get::<_, i64>(7)?,
                    "file_url": r.get::<_, String>(8)?,
                    "file_path": r.get::<_, String>(9)?,
                    "host": r.get::<_, String>(10)?,
                    "referer": r.get::<_, Option<String>>(11)?,
                    "history_id": r.get::<_, i64>(12)?,
                }))
            },
        )?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(json!({ "items": items }))
    }

    pub fn js_words(
        &self,
        host: Option<&str>,
        file_id: Option<i64>,
        hide_vendor: bool,
        min_len: usize,
        search: Option<&str>,
    ) -> Result<Value> {
        let like = search.filter(|s| !s.is_empty()).map(|s| format!("%{}%", s.to_ascii_lowercase()));
        let mut stmt = self.conn.prepare(
            "SELECT w.word, SUM(w.occurrences) AS total_occ, COUNT(DISTINCT w.js_file_id) AS file_cnt
             FROM js_words w
             JOIN js_files f ON f.id = w.js_file_id
             WHERE (?1 IS NULL OR f.host = ?1)
               AND (?2 IS NULL OR w.js_file_id = ?2)
               AND (?3 = 0 OR f.is_vendor = 0)
               AND length(w.word) >= ?4
               AND (?5 IS NULL OR lower(w.word) LIKE ?5)
             GROUP BY w.word
             ORDER BY total_occ DESC, w.word ASC
             LIMIT 3000",
        )?;
        let rows = stmt.query_map(
            params![host, file_id, i64::from(hide_vendor), i64::try_from(min_len).unwrap_or(3), like],
            |r| {
                Ok(json!({
                    "word": r.get::<_, String>(0)?,
                    "occurrences": r.get::<_, i64>(1)?,
                    "files": r.get::<_, i64>(2)?,
                }))
            },
        )?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(json!({ "items": items }))
    }

    pub fn js_findings(
        &self,
        host: Option<&str>,
        file_id: Option<i64>,
        hide_vendor: bool,
        category: Option<&str>,
        severity: Option<&str>,
        search: Option<&str>,
    ) -> Result<Value> {
        let like = search.filter(|s| !s.is_empty()).map(|s| format!("%{}%", s.to_ascii_lowercase()));
        let mut stmt = self.conn.prepare(
            "SELECT jf.id, jf.js_file_id, jf.category, jf.rule_id, jf.rule_name, jf.severity, jf.confidence,
                    jf.entropy, jf.match_value, jf.detail_note, jf.byte_offset, jf.finding_id,
                    f.url, f.path, f.host, f.referer, f.history_id
             FROM js_findings jf
             JOIN js_files f ON f.id = jf.js_file_id
             WHERE (?1 IS NULL OR f.host = ?1)
               AND (?2 IS NULL OR jf.js_file_id = ?2)
               AND (?3 = 0 OR f.is_vendor = 0)
               AND (?4 IS NULL OR jf.category = ?4)
               AND (?5 IS NULL OR jf.severity = ?5)
               AND (?6 IS NULL OR lower(jf.rule_name) LIKE ?6 OR lower(jf.match_value) LIKE ?6 OR lower(jf.detail_note) LIKE ?6)
             ORDER BY
               CASE jf.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END,
               jf.id DESC
             LIMIT 5000",
        )?;
        let rows = stmt.query_map(params![host, file_id, i64::from(hide_vendor), category, severity, like], |r| {
            let cat: String = r.get(2)?;
            let raw_val: String = r.get(8)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "js_file_id": r.get::<_, i64>(1)?,
                "category": cat,
                "rule_id": r.get::<_, String>(3)?,
                "rule_name": r.get::<_, String>(4)?,
                "severity": r.get::<_, String>(5)?,
                "confidence": r.get::<_, String>(6)?,
                "entropy": r.get::<_, Option<f64>>(7)?,
                "match_value": raw_val,
                "match_preview": mask_secret_preview(&cat, &raw_val),
                "detail_note": r.get::<_, String>(9)?,
                "byte_offset": r.get::<_, i64>(10)?,
                "finding_id": r.get::<_, Option<i64>>(11)?,
                "file_url": r.get::<_, String>(12)?,
                "file_path": r.get::<_, String>(13)?,
                "host": r.get::<_, String>(14)?,
                "referer": r.get::<_, Option<String>>(15)?,
                "history_id": r.get::<_, i64>(16)?,
            }))
        })?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row?);
        }
        Ok(json!({ "items": items }))
    }

    /// Returns a bounded, prettified JS source context around `byte_offset` for `file_id`.
    pub fn js_context(&self, file_id: i64, byte_offset: usize) -> Result<ContextSnippet> {
        type ContextRow = (i64, String, Option<String>, i64, i64, Option<String>);
        let row: Option<ContextRow> = self
            .conn
            .query_row(
                "SELECT f.history_id, f.url, f.referer, f.is_inline, f.inline_index, h.resp_body_text
                 FROM js_files f
                 JOIN history h ON h.id = f.history_id
                 WHERE f.id = ?1",
                [file_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .optional()?;
        let (history_id, url, referer, is_inline, inline_idx, body_opt) =
            row.ok_or_else(|| Error::NotFound(format!("JS file {file_id} not found")))?;
        let raw_body = body_opt.unwrap_or_default();
        let script = if is_inline != 0 {
            let idx = usize::try_from(inline_idx.saturating_sub(1)).unwrap_or(0);
            extract_inline_scripts(&raw_body).into_iter().nth(idx).unwrap_or(raw_body)
        } else {
            raw_body
        };
        let (lines, match_line) = format_context_lines(&script, byte_offset, 1200);
        Ok(ContextSnippet { file_id, history_id, url, referer, is_inline: is_inline != 0, match_line, lines })
    }

    /// Static Files Dumper (JS Miner): returns captured JS file metadata and bodies for export.
    pub fn js_dump(&self, host: Option<&str>, hide_vendor: bool) -> Result<Value> {
        let mut stmt = self.conn.prepare(
            "SELECT f.id, f.host, f.path, f.url, f.is_inline, f.inline_index, h.resp_body_text
             FROM js_files f
             JOIN history h ON h.id = f.history_id
             WHERE (?1 IS NULL OR f.host = ?1)
               AND (?2 = 0 OR f.is_vendor = 0)
             ORDER BY f.host ASC, f.path ASC
             LIMIT 200",
        )?;
        let rows = stmt.query_map(params![host, i64::from(hide_vendor)], |r| {
            let is_inline: i64 = r.get(4)?;
            let inline_idx: i64 = r.get(5)?;
            let body: String = r.get::<_, Option<String>>(6)?.unwrap_or_default();
            let content = if is_inline != 0 {
                let idx = usize::try_from(inline_idx.saturating_sub(1)).unwrap_or(0);
                extract_inline_scripts(&body).into_iter().nth(idx).unwrap_or(body)
            } else {
                body
            };
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "host": r.get::<_, String>(1)?,
                "path": r.get::<_, String>(2)?,
                "url": r.get::<_, String>(3)?,
                "is_inline": is_inline != 0,
                "content": content,
            }))
        })?;
        let mut files = Vec::new();
        for row in rows {
            files.push(row?);
        }
        Ok(json!({ "count": files.len(), "files": files }))
    }

    /// Records a local or pasted JS snippet into history (source `import`) and analyzes it immediately.
    pub fn js_import_and_scan(&mut self, url_str: &str, body: &str, referer: Option<&str>) -> Result<ScanReport> {
        let parsed =
            url::Url::parse(url_str).map_err(|e| Error::InvalidInput(format!("invalid JS URL {url_str:?}: {e}")))?;
        let scheme = parsed.scheme().to_string();
        let host = parsed.host_str().ok_or_else(|| Error::InvalidInput("URL must include a host".into()))?.to_string();
        let port = parsed.port_or_known_default().unwrap_or(if scheme == "http" { 80 } else { 443 });
        let target = crate::http::Target { scheme, host: host.clone(), port };
        let path_q = match parsed.query() {
            Some(q) => format!("{}?{q}", parsed.path()),
            None => parsed.path().to_string(),
        };
        let mut req_text = format!("GET {path_q} HTTP/1.1\r\nHost: {host}\r\n");
        if let Some(r) = referer.filter(|s| !s.trim().is_empty()) {
            req_text.push_str(&format!("Referer: {}\r\n", r.trim()));
        }
        req_text.push_str("\r\n");
        let resp_text = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/javascript; charset=utf-8\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        let cap = crate::capture::Capture::new(
            "import",
            &target,
            req_text.as_bytes(),
            Some(resp_text.as_bytes()),
            Some(0),
            None,
        );
        let history_id = self.record(&cap)?;
        self.js_scan(false, None, Some(history_id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_combined_linkfinder_and_gap_endpoints_and_params() {
        let script = r#"
            const cfg = { apiUrl: "/api/v2/users?redirect_url=/home&user_id=42" };
            axios.post("/api/v2/orders", { account_id: 1, next: "/done", role: "member" });
            fetch("https://cdn.example.com/v1/profile?search=abc");
            const ws = new WebSocket("wss://api.example.com/ws/events");
            //# sourceMappingURL=app.bundle.js.map
        "#;
        let res = analyze_script(
            script,
            "https://app.example.com/static/app.js",
            "app.example.com",
            None,
            None,
            &JsConfig::default(),
        );
        assert!(res.endpoints.iter().any(|e| e.value.contains("/api/v2/users") && e.sources == "both"));
        assert!(res.endpoints.iter().any(|e| e.value == "/api/v2/orders" && e.http_method.as_deref() == Some("POST")));
        assert!(res.endpoints.iter().any(|e| e.kind == "websocket"));
        assert!(res
            .params
            .iter()
            .any(|p| p.name == "redirect_url" && p.suspected_tags.contains(&"redirect".to_string())));
        assert!(res.params.iter().any(|p| p.name == "user_id" && p.suspected_tags.contains(&"idor".to_string())));
        assert!(res
            .findings
            .iter()
            .any(|f| f.category == "sourcemap" && f.match_value.ends_with("/static/app.bundle.js.map")));
    }

    #[test]
    fn detects_secrets_entropy_cloud_dom_sinks_and_postmessage() {
        let script = r#"
            const aws = "AKIAIOSFODNN7EXAMPLE";
            const bucket = "https://acme-backups.s3.amazonaws.com/export.json";
            const sub = "https://internal-admin.example.com/health";
            const q = new URLSearchParams(location.search).get("msg");
            el.innerHTML = q;
            window.addEventListener("message", function(e) {
                document.getElementById("out").innerHTML = e.data;
            });
            window.parent.postMessage({ ready: true }, "*");
        "#;
        let res = analyze_script(
            script,
            "https://app.example.com/main.js",
            "app.example.com",
            None,
            None,
            &JsConfig::default(),
        );
        assert!(res.findings.iter().any(|f| f.category == "secret" && f.rule_id == "aws_access_key"));
        assert!(res.findings.iter().any(|f| f.category == "cloud" && f.match_value.contains("s3.amazonaws.com")));
        assert!(res
            .findings
            .iter()
            .any(|f| f.category == "subdomain" && f.match_value == "internal-admin.example.com"));
        assert!(res.findings.iter().any(|f| f.category == "dom_sink" && f.severity == "high"));
        assert!(res
            .findings
            .iter()
            .any(|f| f.category == "postmessage" && f.rule_id == "postmessage_listener" && f.severity == "high"));
        assert!(res.findings.iter().any(|f| f.category == "postmessage" && f.rule_id == "postmessage_wildcard_sender"));
    }

    #[test]
    fn formats_minified_context_safely() {
        let minified = "function a(){const x=1;el.innerHTML=location.hash;return x;}";
        let off = minified.find("innerHTML").expect("needle exists");
        let (lines, match_line) = format_context_lines(minified, off, 200);
        assert!(!lines.is_empty());
        assert!(lines.iter().any(|l| l.num == match_line && l.is_match && l.text.contains("innerHTML")));
    }
}
