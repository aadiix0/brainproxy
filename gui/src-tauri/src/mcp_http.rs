//! Burp-style localhost HTTP MCP server for the desktop app.
//!
//! Binds strictly to `127.0.0.1:<port>`, validates `Host` against localhost (blocking DNS
//! rebinding), and requires a persisted Bearer token (saved owner-only in the per-user
//! brainproxy data directory and updated on rotation) on `POST /mcp`. Every valid
//! JSON-RPC 2.0 request is forwarded to `brainproxy --project <target> mcp serve`, where
//! `active_project` is updated live whenever the user opens or switches a project in the GUI.
//! When `inbox_project` is configured (Shared Universal DB mode), only inbox operations
//! (`mcp_inbox_list`, `mcp_inbox_clear`, and `brainproxy://inbox`) route to `inbox_project`;
//! all other tools remain on `active_project`. This reuses 100% of the CLI's MCP implementation,
//! exclusions, secret checks, and `guard.rs` scope enforcement without duplicating protocol logic
//! or weakening guards.

use std::collections::hash_map::RandomState;
use std::collections::VecDeque;
use std::fs::{self, DirBuilder, OpenOptions};
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

pub const DEFAULT_PORT: u16 = 9876;
const MAX_BODY_BYTES: usize = 10 * 1024 * 1024;
const MAX_LOG_ENTRIES: usize = 100;
const SOCKET_READ_TIMEOUT: Duration = Duration::from_secs(30);
const SOCKET_WRITE_TIMEOUT: Duration = Duration::from_secs(120);
const MCP_CALL_TIMEOUT: Duration = Duration::from_secs(120);

/// Shared state for the embedded localhost HTTP MCP server.
pub struct McpHttpState {
    inner: Mutex<Inner>,
}

struct Inner {
    running: bool,
    port: u16,
    token: Arc<Mutex<String>>,
    token_file: PathBuf,
    active_project: Arc<Mutex<String>>,
    inbox_project: Arc<Mutex<String>>,
    stop: Option<Arc<AtomicBool>>,
    calls: Arc<Mutex<CallLog>>,
}

struct CallLog {
    next_seq: u64,
    entries: VecDeque<Value>,
}

const TOKEN_FILE_NAME: &str = "mcp-http-token";

/// Same per-user data directory convention as `crates/cli/src/proxy_cmd.rs::resolve_home`.
fn default_token_file_path() -> PathBuf {
    let home = std::env::var_os("BRAINPROXY_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()).map(|d| PathBuf::from(d).join("brainproxy")))
        .or_else(|| {
            std::env::var_os("APPDATA")
                .filter(|_| cfg!(windows))
                .filter(|v| !v.is_empty())
                .map(|d| PathBuf::from(d).join("brainproxy"))
        })
        .or_else(|| std::env::var_os("HOME").filter(|v| !v.is_empty()).map(|h| PathBuf::from(h).join(".local/share/brainproxy")))
        .unwrap_or_else(|| PathBuf::from(".brainproxy"));
    home.join(TOKEN_FILE_NAME)
}

fn is_valid_token(tok: &str) -> bool {
    (32..=256).contains(&tok.len()) && tok.bytes().all(|b| b.is_ascii_hexdigit())
}

fn read_token_file(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
    }
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    is_valid_token(trimmed).then(|| trimmed.to_string())
}

fn write_token_file(path: &Path, token: &str) -> std::io::Result<()> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "refusing to write MCP token to a symlink",
            ));
        }
    }
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        let mut dir_builder = DirBuilder::new();
        dir_builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            dir_builder.mode(0o700);
        }
        dir_builder.create(parent)?;
    }
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let tmp = path.with_file_name(format!("{TOKEN_FILE_NAME}.tmp-{}-{stamp}", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let write_res = (|| -> std::io::Result<()> {
        let mut f = opts.open(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = f.set_permissions(fs::Permissions::from_mode(0o600));
        }
        f.write_all(token.as_bytes())?;
        f.flush()?;
        let _ = f.sync_all();
        drop(f);
        fs::rename(&tmp, path)
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    write_res
}

fn load_or_create_token_at(path: &Path) -> String {
    if let Some(existing) = read_token_file(path) {
        return existing;
    }
    let next = random_token();
    let _ = write_token_file(path, &next);
    next
}

impl Default for McpHttpState {
    fn default() -> Self {
        let token_file = default_token_file_path();
        let token = load_or_create_token_at(&token_file);
        Self {
            inner: Mutex::new(Inner {
                running: false,
                port: DEFAULT_PORT,
                token: Arc::new(Mutex::new(token)),
                token_file,
                active_project: Arc::new(Mutex::new(String::new())),
                inbox_project: Arc::new(Mutex::new(String::new())),
                stop: None,
                calls: Arc::new(Mutex::new(CallLog { next_seq: 1, entries: VecDeque::new() })),
            }),
        }
    }
}

/// 256 random bits as hex using OS-seeded `RandomState` (matching `temp.rs`).
fn random_token() -> String {
    let mut out = String::with_capacity(64);
    for _ in 0..4 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| u64::try_from(d.as_nanos()).unwrap_or(0)),
        );
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let (ab, bb) = (a.as_bytes(), b.as_bytes());
    let len = ab.len().max(bb.len());
    let mut diff: u8 = u8::from(ab.len() != bb.len());
    for i in 0..len {
        let x = ab.get(i).copied().unwrap_or(0);
        let y = bb.get(i).copied().unwrap_or(0);
        diff |= x ^ y;
    }
    diff == 0 && !ab.is_empty()
}

fn is_localhost_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return false;
    }
    if let Some(rest) = h.strip_prefix("[::1]") {
        return rest.is_empty() || rest.strip_prefix(':').is_some_and(|p| p.parse::<u16>().is_ok());
    }
    let name = match h.rsplit_once(':') {
        Some((n, p)) if p.parse::<u16>().is_ok() => n,
        _ => h.as_str(),
    };
    name == "127.0.0.1" || name == "localhost"
}

fn url_for(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp")
}

fn iso_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn push_call(calls: &Arc<Mutex<CallLog>>, mut entry: Value) {
    let mut log = calls.lock().unwrap_or_else(|e| e.into_inner());
    let seq = log.next_seq;
    log.next_seq += 1;
    if let Some(obj) = entry.as_object_mut() {
        obj.insert("seq".into(), json!(seq));
    }
    log.entries.push_back(entry);
    while log.entries.len() > MAX_LOG_ENTRIES {
        log.entries.pop_front();
    }
}

fn is_inbox_rpc(rpc: &Value) -> bool {
    let Some(method) = rpc.get("method").and_then(Value::as_str) else {
        return false;
    };
    let params = rpc.get("params");
    match method {
        "tools/call" => {
            matches!(params.and_then(|p| p.get("name")).and_then(Value::as_str), Some("mcp_inbox_list" | "mcp_inbox_clear"))
        }
        "resources/read" => params.and_then(|p| p.get("uri")).and_then(Value::as_str) == Some("brainproxy://inbox"),
        _ => false,
    }
}

fn resolve_target_project(rpc: &Value, active_project: &str, inbox_project: &str) -> String {
    if is_inbox_rpc(rpc) && !inbox_project.trim().is_empty() {
        inbox_project.to_string()
    } else {
        active_project.to_string()
    }
}

impl McpHttpState {
    pub fn start(
        &self,
        port: Option<u16>,
        active_project: Option<String>,
        inbox_project: Option<String>,
    ) -> Result<Value, String> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(p) = active_project {
            let mut ap = inner.active_project.lock().unwrap_or_else(|e| e.into_inner());
            *ap = p;
        }
        if let Some(ip) = inbox_project {
            let mut ip_guard = inner.inbox_project.lock().unwrap_or_else(|e| e.into_inner());
            *ip_guard = ip;
        }
        if inner.running {
            let token = inner.token.lock().unwrap_or_else(|e| e.into_inner()).clone();
            let ap = inner.active_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
            let ip = inner.inbox_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
            return Ok(json!({
                "running": true,
                "port": inner.port,
                "url": url_for(inner.port),
                "token": token,
                "token_file": inner.token_file.to_string_lossy(),
                "active_project": ap,
                "inbox_project": ip,
            }));
        }
        let chosen = port.unwrap_or(inner.port);
        if chosen < 1024 {
            return Err("port must be between 1024 and 65535".into());
        }
        let addr = SocketAddr::from(([127, 0, 0, 1], chosen));
        let listener = TcpListener::bind(addr)
            .map_err(|e| format!("cannot bind 127.0.0.1:{chosen}: {e}"))?;
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let token_bg = Arc::clone(&inner.token);
        let project_bg = Arc::clone(&inner.active_project);
        let inbox_bg = Arc::clone(&inner.inbox_project);
        let calls_bg = Arc::clone(&inner.calls);

        std::thread::spawn(move || {
            for incoming in listener.incoming() {
                if stop_bg.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = incoming else { continue };
                let token_c = Arc::clone(&token_bg);
                let project_c = Arc::clone(&project_bg);
                let inbox_c = Arc::clone(&inbox_bg);
                let calls_c = Arc::clone(&calls_bg);
                std::thread::spawn(move || {
                    let _ = handle_connection(stream, &token_c, &project_c, &inbox_c, &calls_c);
                });
            }
        });

        inner.running = true;
        inner.port = chosen;
        inner.stop = Some(stop);
        let token = inner.token.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ap = inner.active_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ip = inner.inbox_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
        Ok(json!({
            "running": true,
            "port": chosen,
            "url": url_for(chosen),
            "token": token,
            "token_file": inner.token_file.to_string_lossy(),
            "active_project": ap,
            "inbox_project": ip,
        }))
    }

    pub fn stop(&self) -> Value {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(stop) = inner.stop.take() {
            stop.store(true, Ordering::SeqCst);
            let _ = TcpStream::connect_timeout(
                &SocketAddr::from(([127, 0, 0, 1], inner.port)),
                Duration::from_millis(200),
            );
        }
        inner.running = false;
        json!({ "running": false, "port": inner.port, "url": url_for(inner.port) })
    }

    pub fn status(&self) -> Value {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let token = inner.token.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ap = inner.active_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ip = inner.inbox_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let call_count = inner.calls.lock().unwrap_or_else(|e| e.into_inner()).entries.len();
        json!({
            "running": inner.running,
            "port": inner.port,
            "url": url_for(inner.port),
            "token": token,
            "token_file": inner.token_file.to_string_lossy(),
            "active_project": ap,
            "inbox_project": ip,
            "call_count": call_count,
        })
    }

    pub fn set_project(&self, project: String, inbox_project: Option<String>) -> Value {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut ap = inner.active_project.lock().unwrap_or_else(|e| e.into_inner());
        *ap = project.clone();
        drop(ap);
        let mut ip_guard = inner.inbox_project.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ip) = inbox_project {
            *ip_guard = ip;
        }
        let ip_out = ip_guard.clone();
        json!({ "active_project": project, "inbox_project": ip_out })
    }

    pub fn rotate_token(&self) -> Value {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let next = random_token();
        let persisted = write_token_file(&inner.token_file, &next).is_ok();
        let mut tok = inner.token.lock().unwrap_or_else(|e| e.into_inner());
        *tok = next.clone();
        json!({
            "token": next,
            "token_file": inner.token_file.to_string_lossy(),
            "persisted": persisted,
        })
    }

    pub fn calls_since(&self, since_seq: u64) -> Value {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let log = inner.calls.lock().unwrap_or_else(|e| e.into_inner());
        let calls: Vec<Value> = log
            .entries
            .iter()
            .filter(|e| e.get("seq").and_then(Value::as_u64).unwrap_or(0) > since_seq)
            .cloned()
            .collect();
        let latest_seq = log.next_seq.saturating_sub(1);
        json!({ "seq": latest_seq, "calls": calls })
    }
}

fn send_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         Cache-Control: no-store\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes())?;
    stream.write_all(body.as_bytes())?;
    stream.flush()
}

fn handle_connection(
    mut stream: TcpStream,
    token: &Arc<Mutex<String>>,
    active_project: &Arc<Mutex<String>>,
    inbox_project: &Arc<Mutex<String>>,
    calls: &Arc<Mutex<CallLog>>,
) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(SOCKET_READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(SOCKET_WRITE_TIMEOUT));

    let mut reader = BufReader::new(stream.try_clone()?);
    let mut req_line = String::new();
    if reader.read_line(&mut req_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = req_line.trim_end().split_whitespace().collect();
    if parts.len() < 2 {
        return send_http(&mut stream, "400 Bad Request", "application/json", r#"{"error":"bad request"}"#);
    }
    let (method, path) = (parts[0], parts[1]);

    let mut host = String::new();
    let mut auth = String::new();
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let vt = v.trim();
            if kl == "host" {
                host = vt.to_string();
            } else if kl == "authorization" {
                auth = vt.to_string();
            } else if kl == "content-length" {
                content_length = vt.parse::<usize>().unwrap_or(0);
            }
        }
    }

    if !is_localhost_host(&host) {
        return send_http(&mut stream, "403 Forbidden", "application/json", r#"{"error":"localhost host required"}"#);
    }

    let clean_path = path.split('?').next().unwrap_or(path);
    if method == "GET" && clean_path == "/health" {
        return send_http(
            &mut stream,
            "200 OK",
            "application/json",
            r#"{"ok":true,"running":true,"protocol":"mcp-http"}"#,
        );
    }

    if method != "POST" || clean_path != "/mcp" {
        return send_http(&mut stream, "404 Not Found", "application/json", r#"{"error":"not found"}"#);
    }

    let expected = token.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let given = auth
        .trim()
        .get(..7)
        .filter(|p| p.eq_ignore_ascii_case("bearer "))
        .and_then(|_| auth.trim().get(7..))
        .unwrap_or("")
        .trim();
    if !constant_time_eq(given, &expected) {
        return send_http(&mut stream, "401 Unauthorized", "application/json", r#"{"error":"invalid bearer token"}"#);
    }

    if content_length > MAX_BODY_BYTES {
        return send_http(&mut stream, "413 Payload Too Large", "application/json", r#"{"error":"body too large"}"#);
    }

    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body)?;
    }
    let rpc: Value = match serde_json::from_slice::<Value>(&body) {
        Ok(v) if v.is_object() => v,
        _ => {
            return send_http(
                &mut stream,
                "400 Bad Request",
                "application/json",
                r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"invalid json"}}"#,
            );
        }
    };

    let rpc_method = rpc.get("method").and_then(Value::as_str).unwrap_or("unknown").to_string();
    let tool_or_uri = rpc
        .get("params")
        .and_then(|p| p.get("name").or_else(|| p.get("uri")))
        .and_then(Value::as_str)
        .unwrap_or(rpc_method.as_str())
        .to_string();
    let client_name = rpc
        .get("params")
        .and_then(|p| {
            p.get("clientInfo")
                .or_else(|| p.get("_meta").and_then(|m| m.get("io.modelcontextprotocol/clientInfo")))
        })
        .and_then(|c| c.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("HTTP MCP Client")
        .to_string();
    let active_proj = active_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let inbox_proj = inbox_project.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let project = resolve_target_project(&rpc, &active_proj, &inbox_proj);
    let is_notification = rpc.get("id").is_none();

    if is_notification {
        push_call(
            calls,
            json!({
                "time_ms": iso_now_ms(),
                "client": client_name,
                "method": rpc_method,
                "tool_or_uri": tool_or_uri,
                "project": project,
                "status": "ok",
                "duration_ms": 0,
            }),
        );
        return send_http(&mut stream, "202 Accepted", "application/json", "");
    }

    if project.trim().is_empty() {
        let id = rpc.get("id").cloned().unwrap_or(Value::Null);
        let msg = json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32000, "message": "No active project is open in Brainproxy." }
        });
        return send_http(&mut stream, "200 OK", "application/json", &msg.to_string());
    }

    let started = Instant::now();
    let response_json = forward_to_cli_mcp(&project, &rpc);
    let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

    let is_err = response_json.get("error").is_some()
        || response_json.get("result").and_then(|r| r.get("isError")).and_then(Value::as_bool).unwrap_or(false);
    push_call(
        calls,
        json!({
            "time_ms": iso_now_ms(),
            "client": client_name,
            "method": rpc_method,
            "tool_or_uri": tool_or_uri,
            "project": project,
            "status": if is_err { "error" } else { "ok" },
            "duration_ms": duration_ms,
        }),
    );

    send_http(&mut stream, "200 OK", "application/json", &response_json.to_string())
}

fn forward_to_cli_mcp(project: &str, rpc: &Value) -> Value {
    let mut cmd = Command::new(crate::binary());
    cmd.args(["--project", project, "mcp", "serve"]);
    // CREATE_NO_WINDOW on Windows avoids flashing a console window per HTTP MCP request.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    forward_command_mcp(&mut cmd, rpc, MCP_CALL_TIMEOUT)
}

fn rpc_error_response(id: &Value, code: i64, message: String) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message }
    })
}

fn finish_child(child: &mut std::process::Child, grace: Duration) {
    let deadline = Instant::now() + grace;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(15)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
        }
    }
}

fn forward_command_mcp(cmd: &mut Command, rpc: &Value, timeout: Duration) -> Value {
    let req_id = rpc.get("id").cloned().unwrap_or(Value::Null);
    let expected_id = rpc.get("id");
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return rpc_error_response(&req_id, -32603, format!("failed to launch brainproxy mcp serve: {e}")),
    };

    // Keep stdin open until the matching JSON-RPC response arrives: `brainproxy mcp serve`
    // cancels and joins active `tools/call` worker threads as soon as stdin reaches EOF.
    let mut stdin = child.stdin.take();
    if let Some(pipe) = stdin.as_mut() {
        let line = format!("{rpc}\n");
        if let Err(e) = pipe.write_all(line.as_bytes()).and_then(|()| pipe.flush()) {
            drop(stdin);
            finish_child(&mut child, Duration::from_secs(1));
            return rpc_error_response(&req_id, -32603, format!("failed to write to mcp serve stdin: {e}"));
        }
    }

    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        })
    });

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(pipe) = child.stdout.take() {
        std::thread::spawn(move || {
            let reader = BufReader::new(pipe);
            for line in reader.lines() {
                match line {
                    Ok(l) => {
                        if tx.send(l).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
    } else {
        drop(tx);
    }

    let deadline = Instant::now() + timeout;
    let mut matched: Option<Value> = None;
    let mut timed_out = false;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            timed_out = true;
            break;
        }
        match rx.recv_timeout(remaining) {
            Ok(line) => {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if v.get("jsonrpc").is_some() {
                        let id_matches = expected_id.is_some() && v.get("id") == expected_id;
                        let proto_error = v.get("id").is_some_and(Value::is_null) && v.get("error").is_some();
                        if id_matches || proto_error {
                            matched = Some(v);
                            break;
                        }
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                timed_out = true;
                break;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    // Close stdin so `mcp serve` sees EOF and exits cleanly.
    drop(stdin);
    drop(rx);

    if timed_out {
        let _ = child.kill();
        let _ = child.wait();
        return rpc_error_response(
            &req_id,
            -32603,
            format!("mcp serve timed out after {}ms", timeout.as_millis()),
        );
    }

    if let Some(resp) = matched {
        finish_child(&mut child, Duration::from_secs(2));
        return resp;
    }

    finish_child(&mut child, Duration::from_secs(2));
    let stderr = stderr_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    rpc_error_response(
        &req_id,
        -32603,
        if stderr.trim().is_empty() {
            "empty response from mcp serve".into()
        } else {
            stderr.trim().to_string()
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_validation_accepts_only_loopback() {
        assert!(is_localhost_host("127.0.0.1"));
        assert!(is_localhost_host("127.0.0.1:9876"));
        assert!(is_localhost_host("localhost:9876"));
        assert!(is_localhost_host("[::1]:9876"));
        assert!(!is_localhost_host("evil.com"));
        assert!(!is_localhost_host("127.0.0.1.evil.com:9876"));
        assert!(!is_localhost_host(""));
    }

    #[test]
    fn token_comparison_and_generation_work() {
        let t1 = random_token();
        let t2 = random_token();
        assert_eq!(t1.len(), 64);
        assert_ne!(t1, t2);
        assert!(constant_time_eq(&t1, &t1));
        assert!(!constant_time_eq(&t1, &t2));
        assert!(!constant_time_eq("", ""));
    }

    #[test]
    fn token_persists_across_reload_and_updates_on_rotation() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let dir = std::env::temp_dir().join(format!("bp-mcp-tok-test-{}-{stamp}", std::process::id()));
        let token_path = dir.join("mcp-http-token");

        let first = load_or_create_token_at(&token_path);
        assert!(is_valid_token(&first));
        let reloaded = load_or_create_token_at(&token_path);
        assert_eq!(first, reloaded);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&token_path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        let rotated = random_token();
        write_token_file(&token_path, &rotated).unwrap();
        assert_ne!(first, rotated);
        assert_eq!(load_or_create_token_at(&token_path), rotated);

        // Corrupted token file is safely replaced.
        fs::write(&token_path, "not-a-valid-token").unwrap();
        let regenerated = load_or_create_token_at(&token_path);
        assert!(is_valid_token(&regenerated));
        assert_ne!(regenerated, "not-a-valid-token");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn routes_only_inbox_rpcs_to_inbox_project() {
        let active = "/projects/active.bpdb";
        let shared = "/projects/shared.bpdb";

        let list_rpc = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "mcp_inbox_list", "arguments": {}}});
        let clear_rpc = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "mcp_inbox_clear", "arguments": {}}});
        let res_inbox = json!({"jsonrpc": "2.0", "id": 3, "method": "resources/read", "params": {"uri": "brainproxy://inbox"}});
        let history_rpc = json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "history_list", "arguments": {}}});
        let send_rpc = json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "send", "arguments": {}}});
        let res_schema = json!({"jsonrpc": "2.0", "id": 6, "method": "resources/read", "params": {"uri": "brainproxy://schema"}});
        let tools_list = json!({"jsonrpc": "2.0", "id": 7, "method": "tools/list", "params": {}});

        assert_eq!(resolve_target_project(&list_rpc, active, shared), shared);
        assert_eq!(resolve_target_project(&clear_rpc, active, shared), shared);
        assert_eq!(resolve_target_project(&res_inbox, active, shared), shared);
        assert_eq!(resolve_target_project(&history_rpc, active, shared), active);
        assert_eq!(resolve_target_project(&send_rpc, active, shared), active);
        assert_eq!(resolve_target_project(&res_schema, active, shared), active);
        assert_eq!(resolve_target_project(&tools_list, active, shared), active);

        // When inbox_project is empty, inbox RPCs fall back to active_project.
        assert_eq!(resolve_target_project(&list_rpc, active, ""), active);
        assert_eq!(resolve_target_project(&clear_rpc, active, "   "), active);
        assert_eq!(resolve_target_project(&res_inbox, active, ""), active);
    }

    #[test]
    fn notifications_return_202_without_spawning_cli() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let token = Arc::new(Mutex::new("test-token-123".to_string()));
        let active = Arc::new(Mutex::new(String::new()));
        let inbox = Arc::new(Mutex::new(String::new()));
        let calls = Arc::new(Mutex::new(CallLog { next_seq: 1, entries: VecDeque::new() }));

        let t_bg = Arc::clone(&token);
        let a_bg = Arc::clone(&active);
        let i_bg = Arc::clone(&inbox);
        let c_bg = Arc::clone(&calls);
        let srv = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let _ = handle_connection(stream, &t_bg, &a_bg, &i_bg, &c_bg);
        });

        let body = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer test-token-123\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            addr.port(),
            body.len(),
            body
        );
        let mut client = TcpStream::connect(addr).unwrap();
        client.write_all(req.as_bytes()).unwrap();
        client.flush().unwrap();
        let mut resp = String::new();
        client.read_to_string(&mut resp).unwrap();
        srv.join().unwrap();

        assert!(resp.starts_with("HTTP/1.1 202 Accepted\r\n"), "{resp}");
        assert!(resp.ends_with("\r\n\r\n"), "{resp}");
        let log = calls.lock().unwrap();
        assert_eq!(log.entries.len(), 1);
        assert_eq!(log.entries[0]["status"], "ok");
        assert_eq!(log.entries[0]["method"], "notifications/initialized");
    }

    #[test]
    fn mcp_http_test_child_helper() {
        let Ok(mode) = std::env::var("BRAINPROXY_MCP_HTTP_TEST_MODE") else { return };
        let mut line = String::new();
        {
            let mut stdin = std::io::stdin().lock();
            let _ = stdin.read_line(&mut line);
        }
        let mut stdout = std::io::stdout().lock();
        let rpc: Value = serde_json::from_str(line.trim()).unwrap_or(Value::Null);
        let id = rpc.get("id").cloned().unwrap_or(Value::Null);
        match mode.as_str() {
            "require_open_stdin" => {
                // Mirrors `brainproxy mcp serve`: closing stdin cancels the active call and emits nothing.
                let (tx, rx) = mpsc::channel();
                let eof = Arc::new(AtomicBool::new(false));
                let eof_bg = Arc::clone(&eof);
                std::thread::spawn(move || {
                    let mut buf = Vec::new();
                    let _ = std::io::stdin().read_to_end(&mut buf);
                    eof_bg.store(true, Ordering::SeqCst);
                    let _ = tx.send(());
                });
                std::thread::sleep(Duration::from_millis(120));
                if !eof.load(Ordering::SeqCst) {
                    let _ = writeln!(
                        stdout,
                        "\n{}",
                        json!({"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progress": 1}})
                    );
                    let _ = writeln!(
                        stdout,
                        "{}",
                        json!({"jsonrpc": "2.0", "id": 999, "result": {"wrong_id": true}})
                    );
                    let _ = writeln!(
                        stdout,
                        "{}",
                        json!({"jsonrpc": "2.0", "id": id, "result": {"content": [{"type": "text", "text": "capabilities-ok"}], "isError": false}})
                    );
                    let _ = stdout.flush();
                }
                let _ = rx.recv_timeout(Duration::from_secs(2));
            }
            "timeout" => {
                std::thread::sleep(Duration::from_secs(5));
            }
            _ => {}
        }
    }

    fn helper_command(mode: &str) -> Command {
        let exe = std::env::current_exe().unwrap();
        let mut cmd = Command::new(exe);
        cmd.args(["mcp_http::tests::mcp_http_test_child_helper", "--exact", "--nocapture"])
            .env("BRAINPROXY_MCP_HTTP_TEST_MODE", mode);
        cmd
    }

    #[test]
    fn forward_keeps_stdin_open_and_matches_response_id() {
        let rpc = json!({"jsonrpc": "2.0", "id": 42, "method": "tools/call", "params": {"name": "capabilities", "arguments": {}}});
        let mut cmd = helper_command("require_open_stdin");
        let resp = forward_command_mcp(&mut cmd, &rpc, Duration::from_secs(5));
        assert_eq!(resp["id"], 42, "{resp}");
        assert_eq!(resp["result"]["isError"], false, "{resp}");
        assert_eq!(resp["result"]["content"][0]["text"], "capabilities-ok", "{resp}");
    }

    #[test]
    fn forward_returns_error_on_timeout() {
        let rpc = json!({"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "slow", "arguments": {}}});
        let mut cmd = helper_command("timeout");
        let started = Instant::now();
        let resp = forward_command_mcp(&mut cmd, &rpc, Duration::from_millis(200));
        assert_eq!(resp["id"], 7, "{resp}");
        assert!(resp["error"]["message"].as_str().unwrap_or("").contains("timed out"), "{resp}");
        assert!(started.elapsed() < Duration::from_secs(3));
    }
}
