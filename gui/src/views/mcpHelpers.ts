// Pure helpers for MCP Inbox, secret redaction, body trimming, token estimation,
// prompt bundle generation, baseline-vs-live response diffing, and agent batch tracking.

export type McpPayloadMode = "request" | "response" | "both";
export type McpTargetMode = "project" | "shared";

export interface McpTargetSettings {
  mode: McpTargetMode;
  sharedProjectPath: string;
}

export const MCP_TARGET_STORAGE_KEY = "brainproxy.mcp_target.v1";

export const DEFAULT_MCP_TARGET_SETTINGS: McpTargetSettings = {
  mode: "project",
  sharedProjectPath: "",
};

/** Returns the filename portion of a POSIX or Windows project path. */
export function projectBaseName(projectPath: string): string {
  const cleaned = projectPath.trim().replace(/[\\/]+$/, "");
  if (!cleaned) return "brainproxy.bpdb";
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

export function validateSharedDbPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Enter a path for the shared .bpdb file (e.g. C:\\Users\\you\\brainproxy\\shared.bpdb).";
  if (trimmed.includes("\0") || trimmed.includes("\n") || trimmed.includes("\r")) {
    return "Path cannot contain newlines or null characters.";
  }
  return null;
}

export function resolveEffectiveMcpProject(activeProject: string, settings: McpTargetSettings): string {
  if (settings.mode === "shared") {
    const shared = settings.sharedProjectPath.trim();
    if (shared) return shared;
  }
  return activeProject;
}

export function buildOriginOpenHint(sourceProject: string, historyId?: number | null): string {
  const quoted = `"${sourceProject.replace(/"/g, '\\"')}"`;
  if (historyId != null && Number.isFinite(historyId)) {
    return `brainproxy --format json --project ${quoted} history show ${historyId}`;
  }
  return `brainproxy mcp serve --project ${quoted}`;
}

export function buildSharedServeCommand(targetPath: string): string {
  const quoted = `"${targetPath.trim().replace(/"/g, '\\"')}"`;
  return `brainproxy mcp serve --project ${quoted}`;
}

export function buildEngagementStartCommand(sharedPath: string, targets: string[], name?: string): string {
  const quoted = `"${sharedPath.trim().replace(/"/g, '\\"')}"`;
  const cleanTargets = targets.map((t) => t.trim()).filter(Boolean);
  const targetFlags = (cleanTargets.length > 0 ? cleanTargets : ["example.com"])
    .map((t) => `--target ${t}`)
    .join(" ");
  const nameFlag = name?.trim() ? ` --name "${name.trim().replace(/"/g, '\\"')}"` : "";
  return `brainproxy --project ${quoted} engagement start ${targetFlags}${nameFlag}`;
}

export function matchesInboxSourceProject(
  item: { source_project?: string | null; source_project_name?: string | null },
  filter?: string | null,
): boolean {
  const f = (filter ?? "").trim().toLowerCase();
  if (!f) return true;
  const src = (item.source_project ?? "").trim().toLowerCase();
  const name = (item.source_project_name ?? "").trim().toLowerCase();
  return src === f || name === f || src.includes(f) || name.includes(f);
}

export interface McpInboxItem {
  id: string;
  fingerprint?: string;
  time: string;
  sourceView: string;
  payloadMode: McpPayloadMode;
  method: string;
  url: string;
  statusCode?: number | null;
  rawRequest?: string;
  rawResponse?: string;
  targetOrigin?: string;
  historyId?: number | null;
  selected: boolean;
  trimBody: boolean;
  note?: string;
  publishedToAgent: boolean;
  source_project?: string | null;
  source_project_name?: string | null;
  open_hint?: string | null;
  inbox_target_mode?: McpTargetMode | null;
}

export interface McpInboxInput {
  sourceView: string;
  payloadMode: McpPayloadMode;
  method?: string;
  url: string;
  statusCode?: number | null;
  rawRequest?: string;
  rawResponse?: string;
  targetOrigin?: string;
  historyId?: number | null;
  note?: string;
  source_project?: string | null;
  source_project_name?: string | null;
  open_hint?: string | null;
  inbox_target_mode?: McpTargetMode | null;
}

export interface McpPromptTemplate {
  id: string;
  label: string;
  text: string;
  custom?: boolean;
}

export interface McpPromptDraft {
  text: string;
  redactSecrets: boolean;
  customTemplates: McpPromptTemplate[];
  lastPublishedAt: string | null;
  lastPublishedId: string | null;
}

export interface McpAgentBatch {
  id: string;
  time: string;
  client: string;
  kind: "organiser" | "replay";
  folderId: string;
  folderName: string;
  itemIds: number[];
  tabKeys: number[];
  createdFolder: boolean;
}

export const DEFAULT_MCP_TEMPLATES: readonly McpPromptTemplate[] = [
  {
    id: "replay-and-send",
    label: "Group in Replay & Send",
    text: "Create a new Replay folder named \"AI Batch Check\", add all attached requests to it, send each tab to fetch live responses, and save interesting results into a new Organiser folder with notes.",
  },
  {
    id: "idor-bola",
    label: "IDOR / BOLA Check",
    text: "Review the attached endpoints for IDOR/BOLA risk. Copy them into a Replay folder named \"IDOR Probes\", use replay_edit to test altered object IDs, call replay_send, and highlight any anomalous diffs in Organiser.",
  },
  {
    id: "auth-compare",
    label: "Compare Auth Responses",
    text: "Inspect authentication and session handling across the attached requests. Group them in Replay, test stripped or modified auth headers, compare status and length deltas, and summarize bypass risks.",
  },
  {
    id: "save-organiser",
    label: "Save to Organiser",
    text: "Organize the attached requests and responses into a clearly named Organiser folder, set triage status and color highlights by risk, and add concise review notes on each item.",
  },
];

export const DEFAULT_MCP_PROMPT_DRAFT: McpPromptDraft = {
  text: "",
  redactSecrets: true,
  customTemplates: [],
  lastPublishedAt: null,
  lastPublishedId: null,
};

const SENSITIVE_HEADER_RE =
  /^((?:proxy-)?authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token|x-session-token|api-key)(\s*:\s*)(.+)$/gim;

const INLINE_BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const INLINE_JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;

/** Non-destructively masks auth headers, cookies, API keys, and JWT/bearer tokens for AI sharing. */
export function redactSecrets(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(SENSITIVE_HEADER_RE, (_m, name: string, sep: string, val: string) => {
      if (name.toLowerCase() === "set-cookie" || name.toLowerCase() === "cookie") {
        const masked = val
          .split(";")
          .map((part) => {
            const eq = part.indexOf("=");
            if (eq < 0) return part.trim() ? "<REDACTED>" : "";
            return `${part.slice(0, eq).trim()}=<REDACTED>`;
          })
          .join("; ");
        return `${name}${sep}${masked}`;
      }
      if (/^bearer\s+/i.test(val.trim())) {
        return `${name}${sep}Bearer <REDACTED>`;
      }
      return `${name}${sep}<REDACTED>`;
    })
    .replace(INLINE_BEARER_RE, "$1<REDACTED>")
    .replace(INLINE_JWT_RE, "<REDACTED_JWT>");
}

/** Keeps the HTTP start line + headers and replaces heavy bodies with a concise size note. */
export function trimHttpBody(raw: string, maxBodyChars = 240): string {
  if (!raw) return "";
  const sepIdx = raw.indexOf("\r\n\r\n");
  const altIdx = sepIdx >= 0 ? -1 : raw.indexOf("\n\n");
  const splitAt = sepIdx >= 0 ? sepIdx : altIdx;
  const sepLen = sepIdx >= 0 ? 4 : altIdx >= 0 ? 2 : 0;
  if (splitAt < 0) {
    return raw.length > maxBodyChars ? `${raw.slice(0, maxBodyChars)}\n...[trimmed ${raw.length - maxBodyChars} chars]` : raw;
  }
  const head = raw.slice(0, splitAt);
  const body = raw.slice(splitAt + sepLen);
  if (body.length <= maxBodyChars) return raw;
  return `${head}${sepIdx >= 0 ? "\r\n\r\n" : "\n\n"}[body trimmed: ${body.length} chars omitted — headers preserved]`;
}

/** Formats one inbox item's text payload respecting payloadMode, redaction, and body trimming. */
export function formatInboxItemPayload(item: McpInboxItem, redact: boolean): string {
  const proc = (txt: string | undefined) => {
    if (!txt) return "";
    const maybeTrimmed = item.trimBody ? trimHttpBody(txt, 0) : txt;
    return redact ? redactSecrets(maybeTrimmed) : maybeTrimmed;
  };
  const sections: string[] = [];
  if ((item.payloadMode === "request" || item.payloadMode === "both") && item.rawRequest) {
    sections.push(`### Request\n\`\`\`http\n${proc(item.rawRequest)}\n\`\`\``);
  }
  if ((item.payloadMode === "response" || item.payloadMode === "both") && item.rawResponse) {
    sections.push(`### Response\n\`\`\`http\n${proc(item.rawResponse)}\n\`\`\``);
  }
  return sections.join("\n\n") || "_(empty payload)_";
}

/** Rough LLM token estimate (~4 characters per token). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

const UTF8_ENCODER = new TextEncoder();

/** Deterministic FNV-1a 64-bit hex fingerprint matching the Rust CLI implementation. */
export function computeInboxItemFingerprint(parts: {
  method?: string;
  url?: string;
  rawRequest?: string;
  rawResponse?: string;
  note?: string;
  time?: string;
}): string {
  const fields = [
    parts.method ?? "GET",
    parts.url ?? "",
    parts.rawRequest ?? "",
    parts.rawResponse ?? "",
    parts.note ?? "",
    parts.time ?? "",
  ];
  let hash = 0xcbf29ce484222325n;
  const prime = 0x0100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < fields.length; i += 1) {
    if (i > 0) {
      hash = ((hash ^ 0x1fn) * prime) & mask;
    }
    const bytes = UTF8_ENCODER.encode(fields[i]);
    for (let j = 0; j < bytes.length; j += 1) {
      hash = ((hash ^ BigInt(bytes[j])) * prime) & mask;
    }
  }
  return hash.toString(16).padStart(16, "0");
}

export function splitHttpMessage(raw: string): { startLine: string; headers: string[]; body: string } {
  if (!raw) return { startLine: "", headers: [], body: "" };
  const crlfIdx = raw.indexOf("\r\n\r\n");
  const lfIdx = crlfIdx >= 0 ? -1 : raw.indexOf("\n\n");
  const splitAt = crlfIdx >= 0 ? crlfIdx : lfIdx;
  const sepLen = crlfIdx >= 0 ? 4 : lfIdx >= 0 ? 2 : 0;
  const head = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
  const body = splitAt >= 0 ? raw.slice(splitAt + sepLen) : "";
  const lines = head.split(/\r?\n/);
  return {
    startLine: lines[0] ?? "",
    headers: lines.slice(1).filter((l) => l.length > 0),
    body,
  };
}

export function normalizeInboxListItem(item: Partial<McpInboxItem> & { created_at?: string }, redact: boolean) {
  const method = item.method || "GET";
  const url = item.url || "";
  const rawReq = item.rawRequest ?? "";
  const rawRes = item.rawResponse ?? "";
  const note = item.note ?? "";
  const createdAt = item.created_at || item.time || "";
  const computedFp = computeInboxItemFingerprint({
    method,
    url,
    rawRequest: rawReq,
    rawResponse: rawRes,
    note,
    time: createdAt,
  });
  const fingerprint = item.fingerprint && item.fingerprint.trim() ? item.fingerprint : computedFp;
  const id = item.id && item.id.trim() ? item.id : `fp-${fingerprint}`;
  const outReqRaw = redact ? redactSecrets(rawReq) : rawReq;
  const outResRaw = redact ? redactSecrets(rawRes) : rawRes;
  const req = splitHttpMessage(outReqRaw);
  const res = splitHttpMessage(outResRaw);
  const status = extractStatusCode(res.startLine) ?? item.statusCode ?? null;
  const summary =
    !outResRaw && status === null
      ? ""
      : res.startLine
        ? `${res.startLine.trim()} · ${res.body.length} B`
        : status !== null
          ? `${status} · ${res.body.length} B`
          : `${res.body.length} B`;

  const sourceProject = item.source_project ?? null;
  const sourceProjectName = item.source_project_name ?? (sourceProject ? projectBaseName(sourceProject) : null);
  const openHint = item.open_hint ?? (sourceProject ? buildOriginOpenHint(sourceProject, item.historyId ?? null) : null);
  const inboxTargetMode = item.inbox_target_mode ?? null;

  return {
    id,
    fingerprint,
    created_at: createdAt,
    time: createdAt,
    sourceView: item.sourceView ?? null,
    payloadMode: item.payloadMode ?? "both",
    method,
    url,
    statusCode: status,
    targetOrigin: item.targetOrigin ?? null,
    historyId: item.historyId ?? null,
    selected: item.selected ?? true,
    trimBody: item.trimBody ?? false,
    note: item.note ?? null,
    publishedToAgent: item.publishedToAgent ?? false,
    source_project: sourceProject,
    source_project_name: sourceProjectName,
    open_hint: openHint,
    inbox_target_mode: inboxTargetMode,
    request: {
      method,
      url,
      headers: req.headers,
      body: req.body,
      raw: outReqRaw,
    },
    response: {
      status,
      headers: res.headers,
      body: res.body,
      summary,
      raw: outResRaw,
    },
  };
}

export function buildInboxListPayload(params: {
  items: readonly McpInboxItem[];
  draft: McpPromptDraft;
  project: string;
  inboxMode?: McpTargetMode;
  sourceProjectFilter?: string;
}) {
  const redact = params.draft.redactSecrets !== false;
  const filtered = params.items.filter((it) => matchesInboxSourceProject(it, params.sourceProjectFilter));
  const items = filtered.map((it) => normalizeInboxListItem(it, redact));
  const inferredMode: McpTargetMode =
    params.inboxMode ?? (items.some((it) => it.inbox_target_mode === "shared") ? "shared" : "project");
  const bundle = buildPromptBundle({
    prompt: params.draft.text,
    items: filtered,
    redactSecrets: redact,
    projectName: params.project,
  });
  return {
    inbox_mode: inferredMode,
    project: params.project,
    project_path: params.project,
    count: items.length,
    redacted: redact,
    redact_secrets: redact,
    prompt: params.draft.text,
    draft: params.draft,
    prompt_draft: params.draft,
    tokens_est: bundle.tokens,
    bundle_markdown: bundle.markdown,
    items,
  };
}

export function buildPromptBundle(params: {
  prompt: string;
  items: readonly McpInboxItem[];
  redactSecrets: boolean;
  projectName?: string;
}): { markdown: string; chars: number; tokens: number; itemCount: number } {
  const selected = params.items.filter((i) => i.selected);
  const lines: string[] = [];
  lines.push("# brainproxy MCP Task");
  if (params.projectName) lines.push(`Project: \`${params.projectName}\``);
  lines.push(`Redaction: ${params.redactSecrets ? "ON (secrets masked)" : "OFF (raw headers included)"}`);
  lines.push(`Attached items: ${selected.length}`);
  lines.push("");
  if (params.prompt.trim()) {
    lines.push("## Instructions");
    lines.push(params.prompt.trim());
    lines.push("");
  }
  if (selected.length > 0) {
    lines.push("## Attached HTTP Context");
    selected.forEach((item, idx) => {
      const modeTag =
        item.payloadMode === "both" ? "REQ+RES" : item.payloadMode === "request" ? "REQ" : "RES";
      const statusPart = item.statusCode != null ? ` [${item.statusCode}]` : "";
      lines.push(`\n## ${idx + 1}. ${item.method} ${item.url}${statusPart} (${modeTag})`);
      lines.push(`Source: ${item.sourceView}${item.historyId ? ` · history #${item.historyId}` : ""}`);
      if (item.note) lines.push(`Note: ${item.note}`);
      lines.push(formatInboxItemPayload(item, params.redactSecrets));
    });
  }
  const markdown = lines.join("\n");
  return {
    markdown,
    chars: markdown.length,
    tokens: estimateTokens(markdown),
    itemCount: selected.length,
  };
}

export interface ResponseDiffSummary {
  baselineStatus: number | null;
  liveStatus: number | null;
  statusDelta: string;
  baselineBytes: number;
  liveBytes: number;
  byteDelta: number;
  changedLines: number;
  interesting: boolean;
  summary: string;
}

export function extractStatusCode(raw: string): number | null {
  const m = /^HTTP\/[0-9.]+\s+(\d{3})/i.exec(raw.trimStart());
  return m ? Number(m[1]) : null;
}

export function summarizeResponseDiff(baselineRaw: string, liveRaw: string): ResponseDiffSummary {
  const baselineStatus = extractStatusCode(baselineRaw);
  const liveStatus = extractStatusCode(liveRaw);
  const baselineBytes = baselineRaw.length;
  const liveBytes = liveRaw.length;
  const byteDelta = liveBytes - baselineBytes;

  const baseLines = baselineRaw.split(/\r?\n/);
  const liveLines = liveRaw.split(/\r?\n/);
  const maxLen = Math.max(baseLines.length, liveLines.length);
  let changedLines = 0;
  for (let i = 0; i < maxLen; i += 1) {
    if ((baseLines[i] ?? "") !== (liveLines[i] ?? "")) changedLines += 1;
  }

  const statusChanged = baselineStatus !== null && liveStatus !== null && baselineStatus !== liveStatus;
  const statusDelta =
    baselineStatus === null && liveStatus === null
      ? "n/a"
      : statusChanged
        ? `${baselineStatus} -> ${liveStatus}`
        : `${liveStatus ?? baselineStatus} (unchanged)`;

  const interesting = statusChanged || Math.abs(byteDelta) >= 64;
  const sign = byteDelta >= 0 ? "+" : "";
  const summary = `Status ${statusDelta} · ${sign}${byteDelta} B · ${changedLines} line${changedLines === 1 ? "" : "s"} changed`;
  return {
    baselineStatus,
    liveStatus,
    statusDelta,
    baselineBytes,
    liveBytes,
    byteDelta,
    changedLines,
    interesting,
    summary,
  };
}

/** Parses method + path + origin from a raw HTTP request safely. */
export function parseRawRequestMeta(raw: string, fallbackOrigin = "https://example.test"): {
  method: string;
  path: string;
  target: string;
  url: string;
} {
  const lines = raw.split(/\r?\n/);
  const first = (lines[0] ?? "GET / HTTP/1.1").trim().split(/\s+/);
  const method = (first[0] || "GET").toUpperCase();
  const rawPath = first[1] || "/";
  if (/^https?:\/\//i.test(rawPath)) {
    try {
      const u = new URL(rawPath);
      return { method, path: `${u.pathname}${u.search}`, target: u.origin, url: rawPath };
    } catch {}
  }
  let host = "";
  for (const line of lines.slice(1)) {
    if (!line.trim()) break;
    const m = /^host\s*:\s*(.+)$/i.exec(line);
    if (m) {
      host = m[1].trim();
      break;
    }
  }
  const scheme = fallbackOrigin.startsWith("http://") ? "http" : "https";
  const target = host ? `${scheme}://${host}` : fallbackOrigin;
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  return { method, path, target, url: `${target.replace(/\/$/, "")}${path}` };
}

/** Applies targeted edits (method, path, headers, body) to a raw HTTP request. */
export function applyReplayEdit(
  raw: string,
  edits: {
    method?: string;
    path?: string;
    setHeaders?: Record<string, string>;
    removeHeaders?: string[];
    body?: string;
  },
): string {
  const useCrlf = raw.includes("\r\n");
  const eol = useCrlf ? "\r\n" : "\n";
  const sep = `${eol}${eol}`;
  const splitAt = raw.indexOf(sep);
  const headText = splitAt >= 0 ? raw.slice(0, splitAt) : raw;
  const origBody = splitAt >= 0 ? raw.slice(splitAt + sep.length) : "";
  const lines = headText.split(/\r?\n/);

  // Update request line
  const parts = (lines[0] ?? "GET / HTTP/1.1").trim().split(/\s+/);
  const method = edits.method ? edits.method.toUpperCase() : parts[0] || "GET";
  const path = edits.path ? (edits.path.startsWith("/") ? edits.path : `/${edits.path}`) : parts[1] || "/";
  const version = parts[2] || "HTTP/1.1";
  const reqLine = `${method} ${path} ${version}`;

  const removeSet = new Set((edits.removeHeaders ?? []).map((h) => h.toLowerCase().trim()));
  const nextHeaders: { name: string; value: string }[] = [];
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (removeSet.has(name.toLowerCase())) continue;
    nextHeaders.push({ name, value });
  }

  if (edits.setHeaders) {
    for (const [k, v] of Object.entries(edits.setHeaders)) {
      const idx = nextHeaders.findIndex((h) => h.name.toLowerCase() === k.toLowerCase());
      if (idx >= 0) nextHeaders[idx] = { name: k, value: String(v) };
      else nextHeaders.push({ name: k, value: String(v) });
    }
  }

  const body = edits.body !== undefined ? edits.body : origBody;
  if (edits.body !== undefined) {
    const clIdx = nextHeaders.findIndex((h) => h.name.toLowerCase() === "content-length");
    if (clIdx >= 0) nextHeaders[clIdx] = { name: "Content-Length", value: String(body.length) };
  }

  return [reqLine, ...nextHeaders.map((h) => `${h.name}: ${h.value}`)].join(eol) + sep + body;
}

export function slugFolderId(prefix: string, name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${prefix}-${clean || "folder"}`;
}

export interface ParsedSendResponse {
  status: number;
  reason: string;
  headers: string[];
  body: string;
  raw: string;
  historyId: number | null;
  durationMs: number;
}

/** Normalizes a CLI `send` envelope payload into structured parts for Replay tab write-back and diffing. */
export function parseSendResponseData(data: unknown): ParsedSendResponse {
  const rec = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const respRec = rec.response && typeof rec.response === "object" ? (rec.response as Record<string, unknown>) : rec;
  const status = typeof respRec.status === "number" ? respRec.status : Number(rec.status ?? 200) || 200;
  const reason =
    typeof respRec.reason === "string" && respRec.reason.trim()
      ? respRec.reason.trim()
      : status >= 500
        ? "Server Error"
        : status >= 400
          ? "Client Error"
          : status >= 300
            ? "Redirect"
            : "OK";
  const headers = Array.isArray(respRec.headers)
    ? respRec.headers.map((h) => String(h))
    : ["Content-Type: application/json"];
  let body = "";
  if (typeof respRec.body === "string") {
    body = respRec.body;
  } else if (respRec.body && typeof respRec.body === "object") {
    const b = respRec.body as Record<string, unknown>;
    body = typeof b.content === "string" ? b.content : JSON.stringify(b);
  } else {
    body = JSON.stringify(data ?? {});
  }
  const historyId = typeof rec.id === "number" ? rec.id : typeof rec.history_id === "number" ? rec.history_id : null;
  const durationMs = typeof rec.duration_ms === "number" ? rec.duration_ms : 0;
  const raw = `HTTP/1.1 ${status} ${reason}\r\n${headers.join("\r\n")}\r\n\r\n${body}`;
  return { status, reason, headers, body, raw, historyId, durationMs };
}

/** Matches a history entry against MCP history_to_folder filters. */
export function matchesHistoryFilter(
  entry: { method?: string; url?: string; status?: number | null; origin?: string | null },
  filter: { search?: string; method?: string; statusClass?: string; origin?: string },
): boolean {
  if (filter.method && (entry.method ?? "").toUpperCase() !== filter.method.toUpperCase()) return false;
  if (filter.origin && (entry.origin ?? "").toLowerCase() !== filter.origin.toLowerCase()) return false;
  if (filter.search) {
    const needle = filter.search.toLowerCase();
    if (!(entry.url ?? "").toLowerCase().includes(needle)) return false;
  }
  if (filter.statusClass) {
    const s = entry.status ?? 0;
    const sc = filter.statusClass.trim().toLowerCase();
    if (/^\d{3}$/.test(sc) && s !== Number(sc)) return false;
    if (/^([1-5])xx$/.test(sc) && Math.floor(s / 100) !== Number(sc[0])) return false;
  }
  return true;
}

export type McpConnectionStatus = "stopped" | "waiting" | "connected";

export interface McpConnectedClient {
  name: string;
  lastSeen: string;
  lastSeenMs: number;
  calls: number;
  lastTool: string;
  handshakeSeen: boolean;
}

export interface McpConnectionSummary {
  status: McpConnectionStatus;
  label: string;
  activeClient: McpConnectedClient | null;
  clients: McpConnectedClient[];
}

const SEED_LOG_IDS = new Set(["mcp-log-init-1", "mcp-log-init-2"]);
const INTERNAL_CLIENTS = new Set(["In-App Tester", "Operator"]);

export function formatRelativeAge(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

/**
 * Derives truthful live MCP client connection state from server running state
 * and recent non-seeded client activity (handshakes or tool calls).
 */
export function deriveMcpConnectionState(params: {
  running: boolean;
  logs: readonly { id: string; time: string; client: string; method: string; toolOrUri: string; status: string }[];
  nowMs?: number;
  activeWindowMs?: number;
}): McpConnectionSummary {
  const nowMs = params.nowMs ?? Date.now();
  const windowMs = params.activeWindowMs ?? 5 * 60_000;

  if (!params.running) {
    return {
      status: "stopped",
      label: "Stopped",
      activeClient: null,
      clients: [],
    };
  }

  const byClient = new Map<string, McpConnectedClient>();
  for (const log of params.logs) {
    if (SEED_LOG_IDS.has(log.id)) continue;
    if (INTERNAL_CLIENTS.has(log.client)) continue;
    if (log.status === "denied") continue;
    const ts = Date.parse(log.time);
    if (!Number.isFinite(ts) || nowMs - ts > windowMs) continue;
    const existing = byClient.get(log.client);
    const isHandshake = log.method === "initialize" || log.toolOrUri === "mcp/handshake";
    if (!existing) {
      byClient.set(log.client, {
        name: log.client,
        lastSeen: log.time,
        lastSeenMs: ts,
        calls: 1,
        lastTool: log.toolOrUri,
        handshakeSeen: isHandshake,
      });
    } else {
      existing.calls += 1;
      existing.handshakeSeen = existing.handshakeSeen || isHandshake;
      if (ts > existing.lastSeenMs) {
        existing.lastSeenMs = ts;
        existing.lastSeen = log.time;
        existing.lastTool = log.toolOrUri;
      }
    }
  }

  const clients = Array.from(byClient.values()).sort((a, b) => b.lastSeenMs - a.lastSeenMs);
  if (clients.length === 0) {
    return {
      status: "waiting",
      label: "Waiting for client",
      activeClient: null,
      clients: [],
    };
  }

  return {
    status: "connected",
    label: `Connected · ${clients[0].name}`,
    activeClient: clients[0],
    clients,
  };
}
