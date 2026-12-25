// Pure MCP workbench data model, tool catalog, client snippet generators,
// approval policy engine, and JSON-RPC audit log helpers.

export type McpSubTab = "connect" | "inbox" | "tools" | "approvals" | "logs" | "tester";
export type McpTransport = "stdio" | "http" | "both";
export type McpClientId =
  | "claude"
  | "cursor"
  | "vscode"
  | "codex"
  | "opencode"
  | "orchestrator"
  | "generic";
export type McpAutoApproveMode = "manual_write" | "read_only" | "all_in_scope";
export type McpToolGroupId =
  | "proxy_replay"
  | "scanner_findings_oob"
  | "scope_sitemap_auth"
  | "fuzz_codec_diff_seq";
export type McpApprovalRule = "policy" | "always" | "auto";
export type McpRiskLevel = "low" | "medium" | "high" | "critical";
export type McpScopeStatus = "in_scope" | "out_of_scope" | "local";
export type McpCallStatus = "ok" | "error" | "denied" | "pending" | "cancelled";

export interface McpToolAnnotations {
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  openWorld: boolean;
}

export interface McpParamSpec {
  name: string;
  flag?: string;
  type: "string" | "number" | "boolean" | "json";
  required?: boolean;
  positional?: boolean;
  description: string;
  defaultValue?: string | number | boolean;
  placeholder?: string;
}

export interface McpToolDef {
  name: string;
  group: McpToolGroupId;
  cliPath: readonly string[];
  summary: string;
  annotations: McpToolAnnotations;
  riskLevel: McpRiskLevel;
  untrustedContent: boolean;
  params: readonly McpParamSpec[];
  exampleArgs: Record<string, unknown>;
}

export interface McpResourceDef {
  uri: string;
  cliPath: readonly string[];
  name: string;
  description: string;
  mimeType: string;
}

export interface McpExcludedDef {
  command: string;
  category: "server" | "destructive" | "review" | "system" | "signing";
  reason: string;
}

export interface McpServerConfig {
  running: boolean;
  transport: McpTransport;
  host: string;
  port: number;
  protocolVersion: "2025-11-25" | "2026-07-28";
  maxOutputBytes: number;
  timeoutSecs: number;
  maxConcurrent: number;
  readOnlyMode: boolean;
  requireScope: boolean;
  autoApprove: boolean;
  autoApproveMode: McpAutoApproveMode;
  secretEnvNames: string[];
  startedAt: string | null;
}

export interface McpApprovalItem {
  id: string;
  time: string;
  client: string;
  tool: string;
  args: Record<string, unknown>;
  riskLevel: McpRiskLevel;
  scopeStatus: McpScopeStatus;
  status: "pending" | "approved" | "denied";
  reason?: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface McpLogEntry {
  id: string;
  time: string;
  client: string;
  method: string;
  toolOrUri: string;
  origin: "mcp";
  status: McpCallStatus;
  durationMs: number;
  untrustedContent: boolean;
  scopeStatus: McpScopeStatus;
  requestPayload: unknown;
  responsePayload: unknown;
  errorMessage?: string;
}

export interface McpPersistedState {
  config: McpServerConfig;
  disabledTools: string[];
  toolRules: Record<string, McpApprovalRule>;
  approvals: McpApprovalItem[];
  logs: McpLogEntry[];
}

export interface McpToolGroupMeta {
  id: McpToolGroupId;
  label: string;
  short: string;
  description: string;
}

export const MCP_SUBTABS: readonly (readonly [McpSubTab, string])[] = [
  ["connect", "Server & Connect"],
  ["inbox", "Inbox"],
  ["tools", "Tools"],
  ["approvals", "Approvals"],
  ["logs", "Call Log"],
  ["tester", "Tester"],
];

export const MCP_TOOL_GROUPS: readonly McpToolGroupMeta[] = [
  {
    id: "proxy_replay",
    label: "Proxy, HTTP History & Replay",
    short: "Proxy & Replay",
    description: "Inspect proxy state, query HTTP/WS/SSE history, manage intercepts and rules, and send raw requests.",
  },
  {
    id: "scanner_findings_oob",
    label: "Scanner, Findings & OOB Callbacks",
    short: "Scanner & OOB",
    description: "Run passive/active scans, triage and verify findings, manage jobs, inspect JS recon, and poll callbacks.",
  },
  {
    id: "scope_sitemap_auth",
    label: "Target Scope, Site Map & Auth/Access",
    short: "Scope & Auth",
    description: "Check engagement scope, explore the site map, crawl targets, import specs, and run access-control matrices.",
  },
  {
    id: "fuzz_codec_diff_seq",
    label: "Fuzzer, Codec, Diff & Sequencer",
    short: "Fuzz & Utilities",
    description: "Run payload fuzzing, race groups, wordlists, encode/decode transforms, response diffs, and entropy analysis.",
  },
];

export const MCP_CLIENT_META: readonly {
  id: McpClientId;
  label: string;
  fileName: string;
  where: string;
  supportsRemote: boolean;
  hint: string;
}[] = [
  {
    id: "claude",
    label: "Claude Desktop",
    fileName: "claude_desktop_config.json",
    where: "~/Library/Application Support/Claude/ (macOS) or %APPDATA%\\Claude\\ (Windows)",
    supportsRemote: true,
    hint: "Paste under the root mcpServers object and restart Claude Desktop.",
  },
  {
    id: "cursor",
    label: "Cursor",
    fileName: "mcp.json",
    where: ".cursor/mcp.json (project) or ~/.cursor/mcp.json (global)",
    supportsRemote: true,
    hint: "Add to your project or global Cursor MCP settings and reload the window.",
  },
  {
    id: "vscode",
    label: "VS Code",
    fileName: "mcp.json",
    where: ".vscode/mcp.json (workspace)",
    supportsRemote: true,
    hint: "VS Code uses the top-level servers key with an explicit transport type.",
  },
  {
    id: "codex",
    label: "Codex",
    fileName: "config.toml",
    where: "~/.codex/config.toml",
    supportsRemote: true,
    hint: "Append this TOML block to your Codex CLI configuration.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    fileName: "opencode.json",
    where: "./opencode.json (project) or ~/.config/opencode/opencode.json (global)",
    supportsRemote: true,
    hint: "Uses OpenCode's mcp.servers schema with local (stdio command array) or remote (HTTP/SSE url).",
  },
  {
    id: "orchestrator",
    label: "HuntBot / HackBot",
    fileName: "hackbot-mcp.json",
    where: "Orchestrator agent config (HuntBot / HackBot / custom runner)",
    supportsRemote: true,
    hint: "Pre-configured multi-agent profile with engagement scope enforcement, origin tracking, and env-var secret refs.",
  },
  {
    id: "generic",
    label: "Generic JSON",
    fileName: "mcp-config.json",
    where: "Any MCP-compatible client or SDK",
    supportsRemote: true,
    hint: "Standard mcpServers JSON plus the exact CLI invocation for scripts and harnesses.",
  },
];

const RO = { readOnly: true, destructive: false, idempotent: true, openWorld: false };
const RO_UNTRUSTED = { readOnly: true, destructive: false, idempotent: true, openWorld: false };
const WRITE = { readOnly: false, destructive: false, idempotent: false, openWorld: false };
const DESTRUCT = { readOnly: false, destructive: true, idempotent: true, openWorld: false };
const NET = { readOnly: false, destructive: false, idempotent: false, openWorld: true };

export const MCP_TOOLS: readonly McpToolDef[] = [
  // Group 1: Proxy, HTTP History & Replay
  {
    name: "proxy_status",
    group: "proxy_replay",
    cliPath: ["proxy", "status"],
    summary: "Return proxy listener status, pending intercept count, and agent change alerts.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "proxy_start",
    group: "proxy_replay",
    cliPath: ["proxy", "start"],
    summary: "Start the intercepting HTTP/S proxy listener for the active project.",
    annotations: NET,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "listen", flag: "--listen", type: "string", description: "Bind address and port", defaultValue: "127.0.0.1:8080", placeholder: "127.0.0.1:8080" },
    ],
    exampleArgs: { listen: "127.0.0.1:8080" },
  },
  {
    name: "proxy_stop",
    group: "proxy_replay",
    cliPath: ["proxy", "stop"],
    summary: "Stop the running intercepting proxy listener.",
    annotations: DESTRUCT,
    riskLevel: "medium",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "history_list",
    group: "proxy_replay",
    cliPath: ["history", "list"],
    summary: "List recorded HTTP requests/responses with optional origin, host, or status filters.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "limit", flag: "--limit", type: "number", description: "Maximum entries to return", defaultValue: 50 },
      { name: "origin", flag: "--origin", type: "string", description: "Filter by origin (gui, cli, mcp)", placeholder: "mcp" },
      { name: "search", flag: "--search", type: "string", description: "Search URL or body", placeholder: "/api/" },
    ],
    exampleArgs: { limit: 25 },
  },
  {
    name: "history_show",
    group: "proxy_replay",
    cliPath: ["history", "show"],
    summary: "Fetch full raw request and response details for a history entry ID.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "History entry ID", defaultValue: 1 },
      { name: "max_body", flag: "--max-body", type: "number", description: "Max body bytes", defaultValue: 65536 },
    ],
    exampleArgs: { id: 1, max_body: 65536 },
  },
  {
    name: "history_note",
    group: "proxy_replay",
    cliPath: ["history", "note"],
    summary: "Attach an audit note to a recorded HTTP history entry (tagged origin: mcp).",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "History entry ID", defaultValue: 1 },
      { name: "note", flag: "--note", type: "string", required: true, description: "Note text", defaultValue: "Reviewed via MCP agent" },
    ],
    exampleArgs: { id: 1, note: "Interesting auth header" },
  },
  {
    name: "history_tag",
    group: "proxy_replay",
    cliPath: ["history", "tag"],
    summary: "Add or update triage tags on a recorded HTTP history entry.",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "History entry ID", defaultValue: 1 },
      { name: "tag", flag: "--tag", type: "string", required: true, description: "Tag label", defaultValue: "idor-check" },
    ],
    exampleArgs: { id: 1, tag: "idor-check" },
  },
  {
    name: "send",
    group: "proxy_replay",
    cliPath: ["send"],
    summary: "Send an HTTP/1.1, HTTP/2, or HTTP/3 request through the scope-guarded Replay engine.",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "url", positional: true, type: "string", required: true, description: "Target URL within engagement scope", defaultValue: "https://example.test/api/me", placeholder: "https://target.example/path" },
      { name: "method", flag: "--method", type: "string", description: "HTTP method", defaultValue: "GET" },
      { name: "header", flag: "--header", type: "string", description: "Custom header (Name: Value)", placeholder: "Accept: application/json" },
    ],
    exampleArgs: { url: "https://example.test/api/me", method: "GET" },
  },
  {
    name: "intercept_list",
    group: "proxy_replay",
    cliPath: ["intercept", "list"],
    summary: "List requests or responses currently paused in the proxy intercept queue.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "intercept_forward",
    group: "proxy_replay",
    cliPath: ["intercept", "forward"],
    summary: "Forward a paused intercept item (recorded with resolved_by: mcp).",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Intercept item ID", defaultValue: 1 },
    ],
    exampleArgs: { id: 1 },
  },
  {
    name: "intercept_drop",
    group: "proxy_replay",
    cliPath: ["intercept", "drop"],
    summary: "Drop a paused intercept item from the proxy queue.",
    annotations: DESTRUCT,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Intercept item ID", defaultValue: 1 },
    ],
    exampleArgs: { id: 1 },
  },
  {
    name: "replay_tabs_list",
    group: "proxy_replay",
    cliPath: ["replay", "tabs", "list"],
    summary: "Read saved Replay tabs and folders from the active project.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "replay_folder_list",
    group: "proxy_replay",
    cliPath: ["replay", "tabs", "list"],
    summary: "List all Replay folders and tab counts inside the active workspace.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "replay_folder_create",
    group: "proxy_replay",
    cliPath: ["replay", "folder", "create"],
    summary: "Create a new Replay folder (find-or-create safe) so AI can group requests cleanly.",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "name", type: "string", required: true, description: "New Replay folder name", defaultValue: "IDOR Probes" },
    ],
    exampleArgs: { name: "IDOR Probes" },
  },
  {
    name: "replay_add",
    group: "proxy_replay",
    cliPath: ["replay", "add"],
    summary: "Add an HTTP request tab into a Replay folder (auto-creates the folder when missing).",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "folder", type: "string", description: "Target Replay folder name", defaultValue: "IDOR Probes" },
      { name: "title", type: "string", description: "Replay tab title", defaultValue: "GET /api/users/42" },
      { name: "url", type: "string", required: true, description: "Target URL", defaultValue: "https://example.test/api/users/42" },
      { name: "method", type: "string", description: "HTTP method", defaultValue: "GET" },
      { name: "raw", type: "string", description: "Optional full raw HTTP request" },
    ],
    exampleArgs: { folder: "IDOR Probes", title: "GET /api/users/42", url: "https://example.test/api/users/42", method: "GET" },
  },
  {
    name: "replay_edit",
    group: "proxy_replay",
    cliPath: ["replay", "edit"],
    summary: "Modify a Replay tab's method, path, headers, or body (e.g. swap IDs or strip auth).",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "title", type: "string", description: "Tab title match (or latest in folder)", defaultValue: "GET /api/users/42" },
      { name: "folder", type: "string", description: "Folder name filter", defaultValue: "IDOR Probes" },
      { name: "method", type: "string", description: "Optional new HTTP method" },
      { name: "path", type: "string", description: "Optional new path", defaultValue: "/api/users/43" },
      { name: "set_headers", type: "json", description: "Headers JSON object to add/replace" },
      { name: "body", type: "string", description: "Optional replacement body" },
    ],
    exampleArgs: { folder: "IDOR Probes", title: "GET /api/users/42", path: "/api/users/43" },
  },
  {
    name: "replay_share_batch",
    group: "proxy_replay",
    cliPath: ["replay", "share", "batch"],
    summary: "Create/reuse a Replay folder and populate it with multiple requests in one call.",
    annotations: WRITE,
    riskLevel: "high",
    untrustedContent: false,
    params: [
      { name: "folder", type: "string", required: true, description: "Folder name to create or reuse", defaultValue: "AI Auth Batch" },
      { name: "requests", type: "json", required: true, description: "Array of {title, url, method, raw?}" },
      { name: "send", type: "boolean", description: "Immediately send each tab for live responses", defaultValue: false },
    ],
    exampleArgs: {
      folder: "AI Auth Batch",
      requests: [
        { title: "User 42", url: "https://example.test/api/users/42", method: "GET" },
        { title: "User 43", url: "https://example.test/api/users/43", method: "GET" },
      ],
      send: false,
    },
  },
  {
    name: "replay_send",
    group: "proxy_replay",
    cliPath: ["replay", "send"],
    summary: "Trigger Send on a Replay tab or whole folder, returning live response + baseline diff.",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "folder", type: "string", description: "Replay folder name to send", defaultValue: "IDOR Probes" },
      { name: "title", type: "string", description: "Optional single tab title in the folder" },
    ],
    exampleArgs: { folder: "IDOR Probes" },
  },
  {
    name: "organiser_folder_list",
    group: "proxy_replay",
    cliPath: ["organiser", "show"],
    summary: "List all Organiser folders/collections and item counts.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "organiser_folder_create",
    group: "proxy_replay",
    cliPath: ["organiser", "folder", "create"],
    summary: "Create a new folder/collection inside Organiser (find-or-create safe).",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "name", type: "string", required: true, description: "Organiser folder name", defaultValue: "AI Findings" },
    ],
    exampleArgs: { name: "AI Findings" },
  },
  {
    name: "organiser_add",
    group: "proxy_replay",
    cliPath: ["organiser", "add"],
    summary: "Save a request, response, or both into an Organiser folder with color/status/notes.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "folder", type: "string", description: "Target Organiser folder name", defaultValue: "AI Findings" },
      { name: "url", type: "string", required: true, description: "Request URL", defaultValue: "https://example.test/api/users/43" },
      { name: "method", type: "string", description: "HTTP method", defaultValue: "GET" },
      { name: "raw_request", type: "string", description: "Raw HTTP request" },
      { name: "raw_response", type: "string", description: "Raw HTTP response" },
      { name: "color", type: "string", description: "red|orange|yellow|green|blue|none", defaultValue: "orange" },
      { name: "status", type: "string", description: "Triage status", defaultValue: "New" },
      { name: "notes", type: "string", description: "Review notes", defaultValue: "Shared by MCP agent" },
    ],
    exampleArgs: {
      folder: "AI Findings",
      url: "https://example.test/api/users/43",
      method: "GET",
      color: "orange",
      notes: "Shared by MCP agent",
    },
  },
  {
    name: "organiser_share_batch",
    group: "proxy_replay",
    cliPath: ["organiser", "share", "batch"],
    summary: "Create/reuse an Organiser folder and save multiple request/response items at once.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "folder", type: "string", required: true, description: "Folder name to create or reuse", defaultValue: "AI Findings" },
      { name: "items", type: "json", required: true, description: "Array of {url, method, raw_request?, raw_response?, color?, notes?}" },
    ],
    exampleArgs: {
      folder: "AI Findings",
      items: [
        { url: "https://example.test/api/users/42", method: "GET", color: "blue", notes: "Baseline" },
        { url: "https://example.test/api/users/43", method: "GET", color: "red", notes: "Potential IDOR" },
      ],
    },
  },
  {
    name: "organiser_update",
    group: "proxy_replay",
    cliPath: ["organiser", "update"],
    summary: "Update color highlight, triage status, or review notes on Organiser items.",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "item_id", type: "number", required: true, description: "Organiser item ID", defaultValue: 1 },
      { name: "color", type: "string", description: "red|orange|yellow|green|blue|none", defaultValue: "red" },
      { name: "status", type: "string", description: "New|In progress|Done|Postponed|Ignored", defaultValue: "In progress" },
      { name: "notes", type: "string", description: "Updated review note", defaultValue: "Flagged by AI agent" },
    ],
    exampleArgs: { item_id: 1, color: "red", status: "In progress", notes: "Flagged by AI agent" },
  },
  {
    name: "mcp_inbox_list",
    group: "proxy_replay",
    cliPath: ["mcp", "inbox-list"],
    summary: "Fetch requests, responses, and the live prompt sent via right-click Send to MCP / AI.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      {
        name: "source_project",
        type: "string",
        flag: "--source-project",
        description: "Optional project path or filename substring to filter shared inbox items.",
      },
    ],
    exampleArgs: {},
  },
  {
    name: "mcp_inbox_clear",
    group: "proxy_replay",
    cliPath: ["mcp", "inbox-clear"],
    summary: "Clear items currently queued in the MCP Inbox (or only one source project when filtered).",
    annotations: DESTRUCT,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      {
        name: "source_project",
        type: "string",
        flag: "--source-project",
        description: "Optional project path or filename substring; clears only matching items.",
      },
    ],
    exampleArgs: {},
  },
  {
    name: "rules_list",
    group: "proxy_replay",
    cliPath: ["rules", "list"],
    summary: "List active match-and-replace proxy rules.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "rules_add",
    group: "proxy_replay",
    cliPath: ["rules", "add"],
    summary: "Add a match-and-replace rule (tagged origin: mcp; edits recorded in history).",
    annotations: WRITE,
    riskLevel: "high",
    untrustedContent: false,
    params: [
      { name: "match", flag: "--match", type: "string", required: true, description: "Pattern to match", defaultValue: "X-Debug: false" },
      { name: "replace", flag: "--replace", type: "string", required: true, description: "Replacement value", defaultValue: "X-Debug: true" },
    ],
    exampleArgs: { match: "X-Debug: false", replace: "X-Debug: true" },
  },
  {
    name: "history_to_folder",
    group: "proxy_replay",
    cliPath: ["history", "to-folder"],
    summary: "Search proxy history (method, status, path, origin) and batch-share matches into a Replay or Organiser folder.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "destination", type: "string", required: true, description: "replay or organiser", defaultValue: "replay" },
      { name: "folder", type: "string", required: true, description: "Target folder name to create or reuse", defaultValue: "AI History Batch" },
      { name: "search", type: "string", description: "URL substring filter", placeholder: "/api/" },
      { name: "method", type: "string", description: "HTTP method filter (GET, POST, …)", placeholder: "POST" },
      { name: "status", type: "string", description: "Exact status (403) or class (4xx)", placeholder: "4xx" },
      { name: "origin", type: "string", description: "Filter by provenance (gui, cli, mcp)" },
      { name: "limit", type: "number", description: "Max items to copy (1–50)", defaultValue: 15 },
    ],
    exampleArgs: { destination: "replay", folder: "AI Auth Review", search: "/api/", status: "4xx", limit: 15 },
  },
  {
    name: "ws_list",
    group: "proxy_replay",
    cliPath: ["ws", "list"],
    summary: "List captured WebSocket connections and frame counts.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "ws_messages",
    group: "proxy_replay",
    cliPath: ["ws", "messages"],
    summary: "Read captured frames for a WebSocket connection ID.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "WebSocket connection ID", defaultValue: 1 },
      { name: "limit", flag: "--limit", type: "number", description: "Max frames to return", defaultValue: 50 },
    ],
    exampleArgs: { id: 1, limit: 50 },
  },
  {
    name: "ws_send",
    group: "proxy_replay",
    cliPath: ["ws", "send"],
    summary: "Open an in-scope WebSocket connection, send a message frame, and read replies.",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "url", positional: true, type: "string", required: true, description: "ws:// or wss:// URL within scope", defaultValue: "wss://example.test/socket" },
      { name: "message", flag: "--message", type: "string", required: true, description: "Text payload frame to send", defaultValue: "{\"type\":\"ping\"}" },
    ],
    exampleArgs: { url: "wss://example.test/socket", message: "{\"type\":\"ping\"}" },
  },
  {
    name: "sse_list",
    group: "proxy_replay",
    cliPath: ["sse", "list"],
    summary: "List captured Server-Sent Events (SSE) streams.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },

  // Group 2: Scanner, Findings & OOB Callbacks
  {
    name: "scan_passive",
    group: "scanner_findings_oob",
    cliPath: ["scan", "passive"],
    summary: "Run passive checks over recorded proxy history (preserves human triage).",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "rescan", flag: "--rescan", type: "boolean", description: "Re-evaluate existing traffic", defaultValue: false },
    ],
    exampleArgs: { rescan: false },
  },
  {
    name: "scan_active",
    group: "scanner_findings_oob",
    cliPath: ["scan", "active"],
    summary: "Launch an active vulnerability scan against in-scope targets.",
    annotations: NET,
    riskLevel: "critical",
    untrustedContent: true,
    params: [
      { name: "target", flag: "--target", type: "string", required: true, description: "Target URL", defaultValue: "https://example.test/" },
      { name: "background", flag: "--background", type: "boolean", description: "Run as background job", defaultValue: true },
    ],
    exampleArgs: { target: "https://example.test/", background: true },
  },
  {
    name: "job_list",
    group: "scanner_findings_oob",
    cliPath: ["job", "list"],
    summary: "List background scan, crawl, fuzz, and import jobs.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "limit", flag: "--limit", type: "number", description: "Max jobs to return", defaultValue: 25 },
    ],
    exampleArgs: { limit: 25 },
  },
  {
    name: "job_status",
    group: "scanner_findings_oob",
    cliPath: ["job", "status"],
    summary: "Fetch progress counters and state for a background job ID.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Job ID", defaultValue: 1 },
    ],
    exampleArgs: { id: 1 },
  },
  {
    name: "job_wait",
    group: "scanner_findings_oob",
    cliPath: ["job", "wait"],
    summary: "Wait for a background job to reach completion or timeout.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Job ID", defaultValue: 1 },
      { name: "timeout", flag: "--timeout", type: "number", description: "Wait timeout seconds", defaultValue: 60 },
    ],
    exampleArgs: { id: 1, timeout: 60 },
  },
  {
    name: "findings_list",
    group: "scanner_findings_oob",
    cliPath: ["findings", "list"],
    summary: "List paginated security findings with risk, confidence, host, and triage state.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "limit", flag: "--limit", type: "number", description: "Page size", defaultValue: 50 },
      { name: "all", flag: "--all", type: "boolean", description: "Include all states", defaultValue: true },
    ],
    exampleArgs: { limit: 50, all: true },
  },
  {
    name: "findings_show",
    group: "scanner_findings_oob",
    cliPath: ["findings", "show"],
    summary: "Show full finding evidence, request/response links, solution, and timeline.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Finding ID", defaultValue: 1 },
    ],
    exampleArgs: { id: 1 },
  },
  {
    name: "findings_posture",
    group: "scanner_findings_oob",
    cliPath: ["findings", "posture"],
    summary: "Return aggregate risk counts across open issues, instances, and hosts.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "findings_add",
    group: "scanner_findings_oob",
    cliPath: ["findings", "add"],
    summary: "Record a manually discovered finding attributed to origin: mcp.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "name", flag: "--name", type: "string", required: true, description: "Finding title", defaultValue: "Potential IDOR on /api/orders" },
      { name: "risk", flag: "--risk", type: "string", required: true, description: "critical|high|medium|low|info", defaultValue: "high" },
      { name: "url", flag: "--url", type: "string", required: true, description: "Affected URL", defaultValue: "https://example.test/api/orders/42" },
    ],
    exampleArgs: { name: "Potential IDOR on /api/orders", risk: "high", url: "https://example.test/api/orders/42" },
  },
  {
    name: "findings_mark",
    group: "scanner_findings_oob",
    cliPath: ["findings", "mark"],
    summary: "Propose or mark a triage state on specific finding IDs with a rationale note.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "id", flag: "--id", type: "number", required: true, description: "Finding ID", defaultValue: 1 },
      { name: "state", flag: "--state", type: "string", required: true, description: "confirmed|false_positive|fixed", defaultValue: "confirmed" },
      { name: "note", flag: "--note", type: "string", description: "Audit note", defaultValue: "Verified reproduction via replay" },
    ],
    exampleArgs: { id: 1, state: "confirmed", note: "Verified reproduction via replay" },
  },
  {
    name: "findings_verify",
    group: "scanner_findings_oob",
    cliPath: ["findings", "verify"],
    summary: "Re-send a finding's attack and baseline requests to check reproducibility.",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "id", positional: true, type: "number", required: true, description: "Finding ID", defaultValue: 1 },
    ],
    exampleArgs: { id: 1 },
  },
  {
    name: "poc_csrf",
    group: "scanner_findings_oob",
    cliPath: ["poc", "csrf"],
    summary: "Generate a self-contained HTML CSRF proof-of-concept from a recorded history ID.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "history_id", positional: true, type: "number", required: true, description: "History entry ID", defaultValue: 1 },
    ],
    exampleArgs: { history_id: 1 },
  },
  {
    name: "poc_clickjacking",
    group: "scanner_findings_oob",
    cliPath: ["poc", "clickjacking"],
    summary: "Generate an HTML clickjacking framing test PoC for an in-scope target URL.",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "url", positional: true, type: "string", required: true, description: "Target URL to frame", defaultValue: "https://example.test/settings" },
    ],
    exampleArgs: { url: "https://example.test/settings" },
  },
  {
    name: "report_summary_show",
    group: "scanner_findings_oob",
    cliPath: ["report-summary", "show"],
    summary: "Read the current engagement executive summary draft.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "report_summary_set",
    group: "scanner_findings_oob",
    cliPath: ["report-summary", "set"],
    summary: "Draft or update the report executive summary (human sign-off via report-summary review remains excluded).",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: false,
    params: [
      { name: "summary", flag: "--text", type: "string", required: true, description: "Executive summary draft markdown", defaultValue: "Summary drafted via MCP agent — pending human review." },
    ],
    exampleArgs: { summary: "Summary drafted via MCP agent — pending human review." },
  },
  {
    name: "report",
    group: "scanner_findings_oob",
    cliPath: ["report"],
    summary: "Generate a structured engagement report (markdown, json, html, or sarif).",
    annotations: RO_UNTRUSTED,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "format", flag: "--format", type: "string", description: "Output format", defaultValue: "markdown" },
    ],
    exampleArgs: { format: "markdown" },
  },
  {
    name: "oob_status",
    group: "scanner_findings_oob",
    cliPath: ["oob", "status"],
    summary: "Check the Collaborator-style out-of-band callback listener status.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "oob_payload",
    group: "scanner_findings_oob",
    cliPath: ["oob", "payload"],
    summary: "Issue a unique DNS/HTTP callback payload token for blind vuln detection.",
    annotations: WRITE,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "note", flag: "--note", type: "string", description: "Payload purpose", defaultValue: "SSRF webhook probe" },
    ],
    exampleArgs: { note: "SSRF webhook probe" },
  },
  {
    name: "oob_interactions",
    group: "scanner_findings_oob",
    cliPath: ["oob", "interactions"],
    summary: "List captured out-of-band DNS/HTTP callback interactions.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "js_summary",
    group: "scanner_findings_oob",
    cliPath: ["js", "summary"],
    summary: "Summarize discovered JavaScript bundles, endpoints, and secrets.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "js_endpoints",
    group: "scanner_findings_oob",
    cliPath: ["js", "endpoints"],
    summary: "List API routes extracted from captured JavaScript bundles.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "js_findings",
    group: "scanner_findings_oob",
    cliPath: ["js", "findings"],
    summary: "List potential secrets, tokens, and dangerous sinks found in JS assets.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },

  // Group 3: Target Scope, Site Map & Auth/Access
  {
    name: "engagement_show",
    group: "scope_sitemap_auth",
    cliPath: ["engagement", "show"],
    summary: "Show the active engagement name, target allowlist, and enforcement rules.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "engagement_check",
    group: "scope_sitemap_auth",
    cliPath: ["engagement", "check"],
    summary: "Verify whether a URL is allowed by the engagement and system scope guard.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "url", positional: true, type: "string", required: true, description: "URL to test against scope", defaultValue: "https://example.test/api" },
    ],
    exampleArgs: { url: "https://example.test/api" },
  },
  {
    name: "scope_show",
    group: "scope_sitemap_auth",
    cliPath: ["scope", "show"],
    summary: "Display include/exclude scope rules and any agent-narrowed recording log.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "scope_add",
    group: "scope_sitemap_auth",
    cliPath: ["scope", "add"],
    summary: "Add an include or exclude host pattern to the engagement scope (audited).",
    annotations: WRITE,
    riskLevel: "high",
    untrustedContent: false,
    params: [
      { name: "pattern", positional: true, type: "string", required: true, description: "Host/URL pattern", defaultValue: "*.example.test" },
    ],
    exampleArgs: { pattern: "*.example.test" },
  },
  {
    name: "sitemap_tree",
    group: "scope_sitemap_auth",
    cliPath: ["sitemap", "tree"],
    summary: "Return the hierarchical site map of observed hosts and paths.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "crawl",
    group: "scope_sitemap_auth",
    cliPath: ["crawl"],
    summary: "Crawl an in-scope target URL (optionally with headless browser support).",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "url", positional: true, type: "string", required: true, description: "Seed URL", defaultValue: "https://example.test/" },
      { name: "depth", flag: "--depth", type: "number", description: "Max crawl depth", defaultValue: 2 },
      { name: "background", flag: "--background", type: "boolean", description: "Run as background job", defaultValue: true },
    ],
    exampleArgs: { url: "https://example.test/", depth: 2, background: true },
  },
  {
    name: "import_openapi",
    group: "scope_sitemap_auth",
    cliPath: ["import", "openapi"],
    summary: "Import an OpenAPI / Swagger specification into the site map and traffic store.",
    annotations: WRITE,
    riskLevel: "medium",
    untrustedContent: true,
    params: [
      { name: "source", positional: true, type: "string", required: true, description: "Spec path or URL", defaultValue: "openapi.yaml" },
    ],
    exampleArgs: { source: "openapi.yaml" },
  },
  {
    name: "auth_list",
    group: "scope_sitemap_auth",
    cliPath: ["auth", "list"],
    summary: "List configured authentication profiles (secrets remain masked).",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "auth_status",
    group: "scope_sitemap_auth",
    cliPath: ["auth", "status"],
    summary: "Check whether stored auth sessions/tokens are currently valid.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "authz_run",
    group: "scope_sitemap_auth",
    cliPath: ["authz", "run"],
    summary: "Replay selected requests across user roles to detect IDOR/BOLA issues.",
    annotations: NET,
    riskLevel: "high",
    untrustedContent: true,
    params: [
      { name: "history_id", flag: "--history-id", type: "number", description: "Base request ID", defaultValue: 1 },
    ],
    exampleArgs: { history_id: 1 },
  },
  {
    name: "authz_matrix",
    group: "scope_sitemap_auth",
    cliPath: ["authz", "matrix"],
    summary: "Return the access-control comparison matrix across roles and endpoints.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "authz_results",
    group: "scope_sitemap_auth",
    cliPath: ["authz", "results"],
    summary: "Read detailed response diffs from the latest access-control run.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [],
    exampleArgs: {},
  },
  {
    name: "environment_list",
    group: "scope_sitemap_auth",
    cliPath: ["environment", "list"],
    summary: "List project environments and variables (values masked when sensitive).",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "query",
    group: "scope_sitemap_auth",
    cliPath: ["query"],
    summary: "Execute a read-only SQL query against the project's SQLite traffic & findings DB.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "sql", positional: true, type: "string", required: true, description: "Read-only SELECT query", defaultValue: "SELECT id, method, url, status FROM history ORDER BY id DESC LIMIT 10" },
    ],
    exampleArgs: { sql: "SELECT id, method, url, status FROM history ORDER BY id DESC LIMIT 10" },
  },

  // Group 4: Fuzzer, Codec, Diff & Sequencer
  {
    name: "fuzz_run",
    group: "fuzz_codec_diff_seq",
    cliPath: ["fuzz", "run"],
    summary: "Run a parameterized fuzz attack against an in-scope endpoint using bundled wordlists.",
    annotations: NET,
    riskLevel: "critical",
    untrustedContent: true,
    params: [
      { name: "url", flag: "--url", type: "string", required: true, description: "Target URL with §FUZZ§ marker", defaultValue: "https://example.test/search?q=§FUZZ§" },
      { name: "wordlist", flag: "--wordlist", type: "string", description: "Bundled wordlist name", defaultValue: "xss" },
    ],
    exampleArgs: { url: "https://example.test/search?q=§FUZZ§", wordlist: "xss" },
  },
  {
    name: "fuzz_results",
    group: "fuzz_codec_diff_seq",
    cliPath: ["fuzz", "results"],
    summary: "Fetch anomalous status, length, and timing results from a fuzz job.",
    annotations: RO_UNTRUSTED,
    riskLevel: "low",
    untrustedContent: true,
    params: [
      { name: "job", flag: "--job", type: "number", description: "Fuzz job ID", defaultValue: 1 },
    ],
    exampleArgs: { job: 1 },
  },
  {
    name: "wordlists_list",
    group: "fuzz_codec_diff_seq",
    cliPath: ["wordlists", "list"],
    summary: "List bundled wordlists available for fuzzing and parameter mining.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [],
    exampleArgs: {},
  },
  {
    name: "codec_encode",
    group: "fuzz_codec_diff_seq",
    cliPath: ["codec", "encode"],
    summary: "Encode text using base64, url, hex, html, jwt, or gzip transforms.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "codec", flag: "--codec", type: "string", required: true, description: "Encoding format", defaultValue: "base64" },
      { name: "input", positional: true, type: "string", required: true, description: "Text to encode", defaultValue: "admin:secret" },
    ],
    exampleArgs: { codec: "base64", input: "admin:secret" },
  },
  {
    name: "codec_decode",
    group: "fuzz_codec_diff_seq",
    cliPath: ["codec", "decode"],
    summary: "Decode base64, url, hex, html, or JWT payloads safely offline.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "codec", flag: "--codec", type: "string", required: true, description: "Decoding format", defaultValue: "base64" },
      { name: "input", positional: true, type: "string", required: true, description: "Encoded string", defaultValue: "YWRtaW46c2VjcmV0" },
    ],
    exampleArgs: { codec: "base64", input: "YWRtaW46c2VjcmV0" },
  },
  {
    name: "diff_compare",
    group: "fuzz_codec_diff_seq",
    cliPath: ["compare"],
    summary: "Compute structured line and byte diffs between two responses or history IDs.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "left", positional: true, type: "string", required: true, description: "Left history ID or text", defaultValue: "1" },
      { name: "right", positional: true, type: "string", required: true, description: "Right history ID or text", defaultValue: "2" },
    ],
    exampleArgs: { left: "1", right: "2" },
  },
  {
    name: "sequence_analyze",
    group: "fuzz_codec_diff_seq",
    cliPath: ["sequence", "analyze"],
    summary: "Estimate randomness and entropy bits of session tokens or CSRF nonces.",
    annotations: RO,
    riskLevel: "low",
    untrustedContent: false,
    params: [
      { name: "tokens", flag: "--tokens", type: "string", required: true, description: "Newline or comma-separated tokens", defaultValue: "abc123,def456,ghi789" },
    ],
    exampleArgs: { tokens: "abc123,def456,ghi789" },
  },
  {
    name: "race_run",
    group: "fuzz_codec_diff_seq",
    cliPath: ["race", "run"],
    summary: "Fire a synchronized single-packet race group against an in-scope endpoint.",
    annotations: NET,
    riskLevel: "critical",
    untrustedContent: true,
    params: [
      { name: "url", flag: "--url", type: "string", required: true, description: "Target URL", defaultValue: "https://example.test/api/redeem" },
      { name: "count", flag: "--count", type: "number", description: "Parallel request count", defaultValue: 10 },
    ],
    exampleArgs: { url: "https://example.test/api/redeem", count: 10 },
  },
];

export const MCP_RESOURCES: readonly McpResourceDef[] = [
  {
    uri: "brainproxy://schema",
    cliPath: ["schema"],
    name: "Project SQLite Schema",
    description: "Tables, columns, SQL functions, and example read-only queries for the history and findings DB.",
    mimeType: "application/json",
  },
  {
    uri: "brainproxy://capabilities",
    cliPath: ["capabilities"],
    name: "CLI Capabilities Manifest",
    description: "Commands, flags, exit codes, and JSON envelope conventions supported by this brainproxy build.",
    mimeType: "application/json",
  },
  {
    uri: "brainproxy://inbox",
    cliPath: ["mcp", "inbox-list"],
    name: "MCP Inbox & Active Prompt",
    description: "Requests/responses sent via right-click Send to MCP / AI plus the operator's active prompt draft.",
    mimeType: "application/json",
  },
];

export const MCP_EXCLUDED: readonly McpExcludedDef[] = [
  { command: "mcp serve", category: "server", reason: "Recursive server launch is blocked." },
  { command: "proxy run", category: "server", reason: "Foreground blocking server; agents use proxy_start instead." },
  { command: "oob run", category: "server", reason: "Foreground blocking listener; agents use oob_status / oob_payload." },
  { command: "project save", category: "system", reason: "Copying project files elsewhere is reserved for the operator." },
  { command: "project backup / backup-config", category: "system", reason: "Filesystem backup management is operator-only." },
  { command: "project state", category: "system", reason: "Internal GUI workspace state cannot be mutated by agents." },
  { command: "browser open", category: "system", reason: "Launching desktop browsers is controlled by the operator." },
  { command: "ca install-system", category: "system", reason: "Installing root trust certificates impacts the entire machine." },
  { command: "environment use / remove", category: "system", reason: "Agents pass --environment per call instead of switching global state." },
  { command: "findings remove", category: "destructive", reason: "Agents mark false_positive with a note instead of deleting records." },
  { command: "findings rate", category: "review", reason: "Overriding scanner severity/confidence is a human reviewer decision." },
  { command: "findings dismiss", category: "review", reason: "Dismissing agent suggestions requires human confirmation." },
  { command: "findings suppress add / remove", category: "review", reason: "Suppression rules hide future findings nobody has seen yet." },
  { command: "findings filter add / remove", category: "review", reason: "Global alert rating filters are controlled by the operator." },
  { command: "findings issue review", category: "review", reason: "An agent cannot review or vouch for its own drafted issue." },
  { command: "report-summary review", category: "review", reason: "Executive summaries drafted by agents need human sign-off." },
  { command: "report-profile remove", category: "destructive", reason: "Saved report branding profiles belong to the operator." },
  { command: "scan policy remove", category: "destructive", reason: "Saved scan policies are preserved from agent deletion." },
  { command: "scan script add / test / remove", category: "destructive", reason: "Arbitrary JS scan scripts must be reviewed by a human." },
  { command: "connection review", category: "review", reason: "Acknowledging routing changes is reserved for the operator." },
  { command: "checks feed keygen / sign", category: "signing", reason: "Cryptographic feed signing keys stay strictly off MCP." },
];

export const DEFAULT_MCP_CONFIG: McpServerConfig = {
  running: true,
  transport: "both",
  host: "127.0.0.1",
  port: 8787,
  protocolVersion: "2025-11-25",
  maxOutputBytes: 1_000_000,
  timeoutSecs: 600,
  maxConcurrent: 16,
  readOnlyMode: false,
  requireScope: true,
  autoApprove: false,
  autoApproveMode: "manual_write",
  secretEnvNames: ["BRAINPROXY_SECRET_API_KEY"],
  startedAt: new Date().toISOString(),
};

export const DEFAULT_MCP_STATE: McpPersistedState = {
  config: DEFAULT_MCP_CONFIG,
  disabledTools: [],
  toolRules: {},
  approvals: [],
  logs: [],
};

export function createInitialSeedLogs(): McpLogEntry[] {
  const now = Date.now();
  return [
    {
      id: "mcp-log-init-1",
      time: new Date(now - 90_000).toISOString(),
      client: "OpenCode",
      method: "initialize",
      toolOrUri: "mcp/handshake",
      origin: "mcp",
      status: "ok",
      durationMs: 12,
      untrustedContent: false,
      scopeStatus: "local",
      requestPayload: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          clientInfo: { name: "opencode", version: "1.0" },
        },
      },
      responsePayload: {
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "brainproxy", version: "0.11.0" },
        },
      },
    },
    {
      id: "mcp-log-init-2",
      time: new Date(now - 45_000).toISOString(),
      client: "Claude Desktop",
      method: "resources/read",
      toolOrUri: "brainproxy://capabilities",
      origin: "mcp",
      status: "ok",
      durationMs: 28,
      untrustedContent: false,
      scopeStatus: "local",
      requestPayload: {
        jsonrpc: "2.0",
        id: 2,
        method: "resources/read",
        params: { uri: "brainproxy://capabilities" },
      },
      responsePayload: {
        jsonrpc: "2.0",
        id: 2,
        result: {
          contents: [
            {
              uri: "brainproxy://capabilities",
              mimeType: "application/json",
              text: JSON.stringify({ ok: true, command: "capabilities", data: { transport: ["stdio", "http"], excluded: MCP_EXCLUDED.length } }),
            },
          ],
        },
      },
    },
  ];
}

export function normalizeMcpState(raw: unknown): McpPersistedState {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_MCP_STATE, logs: createInitialSeedLogs() };
  const obj = raw as Partial<McpPersistedState>;
  const c = (obj.config ?? {}) as Partial<McpServerConfig>;
  const port = Number(c.port);
  const maxOutputBytes = Number(c.maxOutputBytes);
  const timeoutSecs = Number(c.timeoutSecs);
  const maxConcurrent = Number(c.maxConcurrent);
  return {
    config: {
      running: typeof c.running === "boolean" ? c.running : DEFAULT_MCP_CONFIG.running,
      transport: c.transport === "stdio" || c.transport === "http" || c.transport === "both" ? c.transport : "both",
      host: typeof c.host === "string" && c.host.trim() ? c.host.trim() : "127.0.0.1",
      port: Number.isFinite(port) && port >= 1 && port <= 65535 ? Math.round(port) : 8787,
      protocolVersion: c.protocolVersion === "2026-07-28" ? "2026-07-28" : "2025-11-25",
      maxOutputBytes: Number.isFinite(maxOutputBytes) && maxOutputBytes >= 4096 ? Math.round(maxOutputBytes) : 1_000_000,
      timeoutSecs: Number.isFinite(timeoutSecs) && timeoutSecs >= 5 && timeoutSecs <= 3600 ? Math.round(timeoutSecs) : 600,
      maxConcurrent: Number.isFinite(maxConcurrent) && maxConcurrent >= 1 && maxConcurrent <= 64 ? Math.round(maxConcurrent) : 16,
      readOnlyMode: Boolean(c.readOnlyMode),
      requireScope: typeof c.requireScope === "boolean" ? c.requireScope : true,
      autoApprove: Boolean(c.autoApprove),
      autoApproveMode:
        c.autoApproveMode === "read_only" || c.autoApproveMode === "all_in_scope" || c.autoApproveMode === "manual_write"
          ? c.autoApproveMode
          : "manual_write",
      secretEnvNames: Array.isArray(c.secretEnvNames)
        ? c.secretEnvNames.filter((s): s is string => typeof s === "string" && s.startsWith("BRAINPROXY_SECRET_"))
        : ["BRAINPROXY_SECRET_API_KEY"],
      startedAt: typeof c.startedAt === "string" ? c.startedAt : null,
    },
    disabledTools: Array.isArray(obj.disabledTools) ? obj.disabledTools.filter((s): s is string => typeof s === "string") : [],
    toolRules:
      obj.toolRules && typeof obj.toolRules === "object"
        ? Object.fromEntries(
            Object.entries(obj.toolRules).filter(
              (e): e is [string, McpApprovalRule] =>
                e[1] === "policy" || e[1] === "always" || e[1] === "auto",
            ),
          )
        : {},
    approvals: Array.isArray(obj.approvals) ? (obj.approvals.slice(0, 100) as McpApprovalItem[]) : [],
    logs: Array.isArray(obj.logs) ? (obj.logs.slice(0, 250) as McpLogEntry[]) : createInitialSeedLogs(),
  };
}

export function buildCliArgsFromTool(tool: McpToolDef, args: Record<string, unknown>): string[] {
  const out: string[] = [...tool.cliPath];
  const positionals: string[] = [];
  for (const param of tool.params) {
    const val = args[param.name];
    if (val === undefined || val === null || val === "") continue;
    if (param.positional) {
      positionals.push(String(val));
    } else if (param.flag) {
      if (param.type === "boolean") {
        if (val === true) out.push(param.flag);
      } else {
        out.push(param.flag, typeof val === "object" ? JSON.stringify(val) : String(val));
      }
    }
  }
  if (positionals.length > 0) out.push(...positionals);
  return out;
}

export function inferToolScopeStatus(
  tool: McpToolDef,
  args: Record<string, unknown>,
  isUrlInScope: (urlOrHost: string) => boolean,
  hasScopeRules: boolean,
): McpScopeStatus {
  const urlCandidate =
    typeof args.url === "string"
      ? args.url
      : typeof args.target === "string"
        ? args.target
        : typeof args.pattern === "string"
          ? args.pattern
          : "";
  if (!urlCandidate) {
    return tool.annotations.openWorld ? "in_scope" : "local";
  }
  if (!hasScopeRules) return "in_scope";
  return isUrlInScope(urlCandidate) ? "in_scope" : "out_of_scope";
}

export interface ApprovalDecision {
  action: "allow" | "ask" | "block";
  reason: string;
}

export function evaluateApproval(params: {
  tool: McpToolDef | undefined;
  toolName: string;
  config: McpServerConfig;
  disabledTools: readonly string[];
  toolRules: Record<string, McpApprovalRule>;
  scopeStatus: McpScopeStatus;
}): ApprovalDecision {
  const { tool, toolName, config, disabledTools, toolRules, scopeStatus } = params;
  if (!tool) {
    const isExcluded = MCP_EXCLUDED.some((e) => e.command.replaceAll(" ", "_") === toolName || e.command === toolName);
    return {
      action: "block",
      reason: isExcluded ? `Command "${toolName}" is permanently excluded from MCP.` : `Unknown tool "${toolName}".`,
    };
  }
  if (!config.running) {
    return { action: "block", reason: "MCP server is stopped." };
  }
  if (disabledTools.includes(tool.name)) {
    return { action: "block", reason: `Tool "${tool.name}" is disabled in MCP › Tools.` };
  }
  if (config.readOnlyMode && !tool.annotations.readOnly) {
    return { action: "block", reason: "Read-only mode blocks write and network actions." };
  }
  if (config.requireScope && scopeStatus === "out_of_scope") {
    return { action: "block", reason: "Target is outside engagement scope." };
  }

  const rule = toolRules[tool.name] ?? "policy";
  if (rule === "always") {
    return { action: "ask", reason: `Per-tool policy requires manual approval for ${tool.name}.` };
  }
  if (rule === "auto") {
    return { action: "allow", reason: `Tool ${tool.name} is auto-allowed by override.` };
  }

  if (config.autoApprove) {
    if (config.autoApproveMode === "all_in_scope") {
      return { action: "allow", reason: "Auto-approve enabled for all in-scope tools." };
    }
    if (config.autoApproveMode === "read_only") {
      return tool.annotations.readOnly
        ? { action: "allow", reason: "Auto-approve allowed read-only tool." }
        : { action: "ask", reason: "Auto-approve policy only covers read-only tools." };
    }
    // manual_write: low-risk reads auto-run; writes, destructive, and network calls pause for approval
    return tool.annotations.readOnly && tool.riskLevel === "low"
      ? { action: "allow", reason: "Read-only lookup auto-approved." }
      : { action: "ask", reason: "Write or network action requires operator approval." };
  }

  return tool.annotations.readOnly && tool.riskLevel === "low"
    ? { action: "allow", reason: "Low-risk read-only tool allowed." }
    : { action: "ask", reason: "Auto-approve is off; approval required before executing." };
}

export function buildMcpEndpoints(config: McpServerConfig): {
  httpUrl: string;
  sseUrl: string;
  stdioArgs: string[];
  cliLine: string;
} {
  const safeHost = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host;
  const httpUrl = `http://${safeHost}:${config.port}/mcp`;
  const sseUrl = `http://${safeHost}:${config.port}/sse`;
  const stdioArgs = [
    "--project",
    "<PROJECT_PATH>",
    "mcp",
    "serve",
    "--max-output",
    String(config.maxOutputBytes),
    "--timeout",
    String(config.timeoutSecs),
  ];
  const cliLine = `brainproxy ${stdioArgs.join(" ")}`;
  return { httpUrl, sseUrl, stdioArgs, cliLine };
}

export function buildClientConfig(params: {
  client: McpClientId;
  mode: "local" | "remote";
  config: McpServerConfig;
  projectPath: string;
  activeProjectPath?: string;
  disabledTools: readonly string[];
  httpUrl?: string;
  httpAuthToken?: string;
  httpTokenFile?: string;
}): { content: string; language: "json" | "toml"; fileName: string; cliCommand: string } {
  const { client, mode, config, projectPath, activeProjectPath, disabledTools, httpUrl: overrideUrl, httpAuthToken, httpTokenFile } = params;
  const proj = projectPath || "engagement.bpdb";
  const activeProj = activeProjectPath || proj;
  const endpoints = buildMcpEndpoints(config);
  const effectiveHttpUrl = overrideUrl || endpoints.httpUrl;
  const authHeaderValue = httpAuthToken ? `Bearer ${httpAuthToken}` : "Bearer <BRAINPROXY_MCP_TOKEN>";
  const stdioArgs = [
    "--project",
    proj,
    "mcp",
    "serve",
    "--max-output",
    String(config.maxOutputBytes),
    "--timeout",
    String(config.timeoutSecs),
  ];
  const cliCommand = `brainproxy ${stdioArgs.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`;
  const envMap: Record<string, string> = Object.fromEntries(
    (config.secretEnvNames.length > 0 ? config.secretEnvNames : ["BRAINPROXY_SECRET_API_KEY"]).map((k) => [
      k,
      `\${${k}}`,
    ]),
  );
  const exposedGroups = MCP_TOOL_GROUPS.filter((g) =>
    MCP_TOOLS.some((t) => t.group === g.id && !disabledTools.includes(t.name)),
  ).map((g) => g.id);

  if (client === "codex") {
    const content =
      mode === "remote"
        ? [
            "[mcp_servers.brainproxy]",
            `url = "${effectiveHttpUrl}"`,
            `startup_timeout_sec = 20`,
            `tool_timeout_sec = ${config.timeoutSecs}`,
            "",
            "[mcp_servers.brainproxy.http_headers]",
            `Authorization = "${authHeaderValue}"`,
            "",
            "[mcp_servers.brainproxy.env]",
            ...Object.keys(envMap).map((k) => `${k} = "$${k}"`),
          ].join("\n")
        : [
            "[mcp_servers.brainproxy]",
            `command = "brainproxy"`,
            `args = [${stdioArgs.map((a) => `"${a}"`).join(", ")}]`,
            `startup_timeout_sec = 20`,
            `tool_timeout_sec = ${config.timeoutSecs}`,
            "",
            "[mcp_servers.brainproxy.env]",
            ...Object.keys(envMap).map((k) => `${k} = "$${k}"`),
          ].join("\n");
    return { content, language: "toml", fileName: "config.toml", cliCommand };
  }

  if (client === "opencode") {
    const serverObj =
      mode === "remote"
        ? {
            type: "remote",
            url: effectiveHttpUrl,
            headers: {
              Authorization: authHeaderValue,
            },
            disabled: !config.running,
          }
        : {
            type: "local",
            command: ["brainproxy", ...stdioArgs],
            environment: envMap,
            disabled: !config.running,
          };
    const json = {
      $schema: "https://opencode.ai/config.json",
      mcp: {
        servers: {
          brainproxy: serverObj,
        },
      },
    };
    return {
      content: JSON.stringify(json, null, 2),
      language: "json",
      fileName: "opencode.json",
      cliCommand,
    };
  }

  if (client === "vscode") {
    const serverObj =
      mode === "remote"
        ? {
            type: "http",
            url: effectiveHttpUrl,
            headers: {
              Authorization: authHeaderValue,
            },
          }
        : {
            type: "stdio",
            command: "brainproxy",
            args: stdioArgs,
            env: envMap,
          };
    return {
      content: JSON.stringify({ servers: { brainproxy: serverObj } }, null, 2),
      language: "json",
      fileName: "mcp.json",
      cliCommand,
    };
  }

  if (client === "orchestrator") {
    const json = {
      name: "brainproxy-security-workbench",
      protocolVersion: config.protocolVersion,
      agents: ["huntbot", "hackbot", "opencode"],
      mcp: {
        transport: mode === "remote" ? "http" : "stdio",
        ...(mode === "remote"
          ? {
              url: effectiveHttpUrl,
              headers: {
                Authorization: authHeaderValue,
              },
              ...(httpTokenFile ? { tokenFile: httpTokenFile } : {}),
              routing: "active_open_project",
            }
          : { command: "brainproxy", args: stdioArgs }),
      },
      ...(mode === "remote" ? { activeProjectHint: activeProj } : { project: proj }),
      safety: {
        requireScope: config.requireScope,
        readOnlyMode: config.readOnlyMode,
        approvalMode: config.autoApprove ? config.autoApproveMode : "manual_write",
        originTag: "mcp",
        maxConcurrent: config.maxConcurrent,
        maxOutputBytes: config.maxOutputBytes,
        timeoutSecs: config.timeoutSecs,
      },
      exposedGroups,
      disabledTools,
      secretEnvRefs: Object.keys(envMap),
      resources: MCP_RESOURCES.map((r) => r.uri),
    };
    return {
      content: JSON.stringify(json, null, 2),
      language: "json",
      fileName: "hackbot-mcp.json",
      cliCommand,
    };
  }

  // Claude Desktop, Cursor, Generic JSON share mcpServers shape
  const serverObj =
    mode === "remote"
      ? {
          url: endpoints.httpUrl,
          transport: "http",
        }
      : {
          command: "brainproxy",
          args: stdioArgs,
          env: envMap,
        };
  const fileName =
    client === "claude"
      ? "claude_desktop_config.json"
      : client === "cursor"
        ? "mcp.json"
        : "mcp-config.json";
  return {
    content: JSON.stringify({ mcpServers: { brainproxy: serverObj } }, null, 2),
    language: "json",
    fileName,
    cliCommand,
  };
}

export function buildSimulatedAgentCalls(): {
  client: string;
  tool: string;
  args: Record<string, unknown>;
}[] {
  return [
    {
      client: "HackBot",
      tool: "send",
      args: { url: "https://example.test/api/users/42", method: "GET", header: "Accept: application/json" },
    },
    {
      client: "OpenCode",
      tool: "scan_active",
      args: { target: "https://example.test/search?q=test", background: true },
    },
    {
      client: "Claude Desktop",
      tool: "findings_mark",
      args: { id: 1, state: "confirmed", note: "Confirmed reflection in response body" },
    },
    {
      client: "HuntBot",
      tool: "fuzz_run",
      args: { url: "https://example.test/api/search?q=§FUZZ§", wordlist: "xss" },
    },
    {
      client: "Cursor",
      tool: "scope_add",
      args: { pattern: "*.staging.example.test" },
    },
  ];
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

export function parseJsonArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: {} };
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Arguments must be a JSON object." };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function validateServerBounds(config: McpServerConfig): string | null {
  if (!config.host.trim()) return "Host cannot be empty.";
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    return "Port must be an integer between 1 and 65535.";
  }
  if (!Number.isInteger(config.maxOutputBytes) || config.maxOutputBytes < 4096) {
    return "Max output must be at least 4096 bytes.";
  }
  if (!Number.isInteger(config.timeoutSecs) || config.timeoutSecs < 5 || config.timeoutSecs > 3600) {
    return "Timeout must be between 5 and 3600 seconds.";
  }
  if (!Number.isInteger(config.maxConcurrent) || config.maxConcurrent < 1 || config.maxConcurrent > 64) {
    return "Max concurrent calls must be between 1 and 64.";
  }
  return null;
}

export function countToolsByGroup(): Record<McpToolGroupId, number> {
  const counts: Record<McpToolGroupId, number> = {
    proxy_replay: 0,
    scanner_findings_oob: 0,
    scope_sitemap_auth: 0,
    fuzz_codec_diff_seq: 0,
  };
  for (const t of MCP_TOOLS) counts[t.group] += 1;
  return counts;
}
