// Real-time Burp Logger + Logger++ reactive store, capture/view filter engine,
// Logger++ / Burp Bambda script compiler, HTTP Inspector parsers, and export helpers.

import type { HistoryItem } from "../api.ts";
import {
  BAMBDA_UTILITIES,
  BambdaPattern,
  classifyMimeBucket,
  compileSearchMatcher,
  extractPathExtension,
  HighlightColor,
  javaStr,
  MimeType,
  normalizeSavedScripts,
  parseExtensionList,
  StatusCodeClass,
  transpileBambdaToJs,
  type SavedSiteMapScript,
} from "./siteMapFilter.ts";

export const LOGGER_TOOLS = [
  "Target",
  "Proxy",
  "Scanner",
  "Fuzzer",
  "Repeater",
  "Sequencer",
  "Param Miner",
  "Auth Analyzer",
  "Extensions",
] as const;

export type LoggerTool = (typeof LOGGER_TOOLS)[number];

export const LOGGER_HIGHLIGHT_COLORS = [
  "none",
  "red",
  "orange",
  "yellow",
  "green",
  "turquoise",
  "cyan",
  "blue",
  "pink",
  "magenta",
  "gray",
] as const;

export type LoggerHighlightColor = (typeof LOGGER_HIGHLIGHT_COLORS)[number];

export interface LoggerEntry {
  id: number;
  historyId?: number | null;
  timestamp: number;
  time: string;
  tool: LoggerTool;
  method: string;
  host: string;
  path: string;
  query: string;
  url: string;
  paramCount: number;
  status: number;
  length: number;
  durationMs: number;
  mimeType: string;
  inScope: boolean;
  hasParams: boolean;
  isSessionHandling?: boolean;
  comment: string;
  tags: string[];
  highlightColor: LoggerHighlightColor;
  rawRequest: string;
  rawResponse: string;
  byteSize: number;
}

export interface RecordLoggerEntryInput {
  historyId?: number | null;
  timestamp?: number;
  time?: string;
  tool: LoggerTool;
  method?: string;
  url: string;
  status?: number | null;
  length?: number | null;
  durationMs?: number | null;
  mimeType?: string | null;
  inScope?: boolean;
  isSessionHandling?: boolean;
  comment?: string;
  tags?: string[];
  highlightColor?: LoggerHighlightColor;
  rawRequest: string;
  rawResponse?: string;
}

export interface LoggerHighlightRule {
  id: string;
  enabled: boolean;
  name: string;
  expression: string;
  color: LoggerHighlightColor;
  tags: string[];
  stopOnMatch: boolean;
}

export type LoggerCustomColumnTarget =
  | "all"
  | "url"
  | "reqHeaders"
  | "reqBody"
  | "respHeaders"
  | "respBody";

export interface LoggerCustomColumn {
  id: string;
  enabled: boolean;
  name: string;
  target: LoggerCustomColumnTarget;
  pattern: string;
  captureGroup: number;
  caseSensitive: boolean;
  defaultValue: string;
}

export type LoggerGrepPart = "url" | "reqHeaders" | "reqBody" | "respHeaders" | "respBody";

export interface LoggerGrepConfig {
  query: string;
  isRegex: boolean;
  caseSensitive: boolean;
  captureGroup: number;
  parts: LoggerGrepPart[];
  uniqueValues: boolean;
}

export interface LoggerGrepMatch {
  entryId: number;
  tool: LoggerTool;
  method: string;
  host: string;
  path: string;
  status: number;
  part: LoggerGrepPart;
  value: string;
  context: string;
}

export interface LoggerGrepAggregate {
  value: string;
  count: number;
  entryIds: number[];
  firstEntryId: number;
  sampleHost: string;
  samplePath: string;
  samplePart: LoggerGrepPart;
}

export interface LoggerOptions {
  deduplicateRequests: boolean;
  autoScrollLatest: boolean;
  exportIncludeBodies: boolean;
  elasticsearchUrl: string;
  elasticsearchIndex: string;
}

export interface LoggerAnalyticsBucket {
  label: string;
  count: number;
  pct: number;
  color?: string;
}

export interface LoggerHostStat {
  host: string;
  count: number;
  errors: number;
  bytes: number;
  avgMs: number;
}

export interface LoggerAnalytics {
  totalRequests: number;
  totalReqBytes: number;
  totalRespBytes: number;
  avgDurationMs: number;
  p95DurationMs: number;
  errorCount: number;
  inScopeCount: number;
  highlightedCount: number;
  byTool: LoggerAnalyticsBucket[];
  byStatusClass: LoggerAnalyticsBucket[];
  topStatusCodes: { status: number; count: number; pct: number }[];
  byMime: LoggerAnalyticsBucket[];
  byMethod: LoggerAnalyticsBucket[];
  topHosts: LoggerHostStat[];
  latencyBuckets: LoggerAnalyticsBucket[];
  slowestEntries: {
    id: number;
    method: string;
    host: string;
    path: string;
    status: number;
    durationMs: number;
  }[];
}

export type LoggerFilterMode = "settings" | "script";

export interface LoggerCommonFilterSettings {
  onlyInScope: boolean;
  hideWithoutResponses: boolean;
  onlyParameterized: boolean;

  mimeHtml: boolean;
  mimeScript: boolean;
  mimeXml: boolean;
  mimeCss: boolean;
  mimeJson: boolean;
  mimeOtherText: boolean;
  mimeImages: boolean;
  mimeFlash: boolean;
  mimeOtherBinary: boolean;

  status2xx: boolean;
  status3xx: boolean;
  status4xx: boolean;
  status5xx: boolean;

  tools: Record<LoggerTool, boolean>;

  searchTerm: string;
  searchRegex: boolean;
  searchCaseSensitive: boolean;
  searchNegative: boolean;
}

export interface LoggerViewFilterSettings extends LoggerCommonFilterSettings {
  extShowOnlyEnabled: boolean;
  extShowOnly: string;
  extHideEnabled: boolean;
  extHide: string;

  onlyWithNotes: boolean;
  onlyHighlighted: boolean;
}

export interface LoggerCaptureFilterSettings extends LoggerCommonFilterSettings {
  ignoreSessionHandling: boolean;
  maxRequestBytes: number; // 0 = Unlimited
  maxResponseBytes: number; // 0 = Unlimited
}

export interface LoggerViewFilter {
  mode: LoggerFilterMode;
  settings: LoggerViewFilterSettings;
  script: string;
  activeScriptName?: string;
}

export interface LoggerCaptureFilter {
  mode: LoggerFilterMode;
  memoryLimitMb: number;
  settings: LoggerCaptureFilterSettings;
  script: string;
  activeScriptName?: string;
}

export type SavedLoggerScript = SavedSiteMapScript;

export const LOGGER_SIZE_LIMIT_OPTIONS: { label: string; bytes: number }[] = [
  { label: "256KB", bytes: 256 * 1024 },
  { label: "1MB", bytes: 1024 * 1024 },
  { label: "5MB", bytes: 5 * 1024 * 1024 },
  { label: "10MB", bytes: 10 * 1024 * 1024 },
  { label: "Unlimited", bytes: 0 },
];

export const LOGGER_MEMORY_LIMIT_OPTIONS = [50, 100, 250, 500, 999] as const;

export function createDefaultToolsMap(val = true): Record<LoggerTool, boolean> {
  return {
    Target: val,
    Proxy: val,
    Scanner: val,
    Fuzzer: val,
    Repeater: val,
    Sequencer: val,
    "Param Miner": val,
    "Auth Analyzer": val,
    Extensions: val,
  };
}

export const DEFAULT_LOGGER_VIEW_SETTINGS: LoggerViewFilterSettings = {
  onlyInScope: false,
  hideWithoutResponses: false,
  onlyParameterized: false,
  mimeHtml: true,
  mimeScript: true,
  mimeXml: true,
  mimeCss: true,
  mimeJson: true,
  mimeOtherText: true,
  mimeImages: true,
  mimeFlash: true,
  mimeOtherBinary: true,
  status2xx: true,
  status3xx: true,
  status4xx: true,
  status5xx: true,
  tools: createDefaultToolsMap(true),
  searchTerm: "",
  searchRegex: false,
  searchCaseSensitive: false,
  searchNegative: false,
  extShowOnlyEnabled: false,
  extShowOnly: "asp,aspx,jsp,php",
  extHideEnabled: false,
  extHide: "js,gif,jpg,png,css",
  onlyWithNotes: false,
  onlyHighlighted: false,
};

export const DEFAULT_LOGGER_CAPTURE_SETTINGS: LoggerCaptureFilterSettings = {
  onlyInScope: false,
  hideWithoutResponses: false,
  onlyParameterized: false,
  mimeHtml: true,
  mimeScript: true,
  mimeXml: true,
  mimeCss: true,
  mimeJson: true,
  mimeOtherText: true,
  mimeImages: true,
  mimeFlash: true,
  mimeOtherBinary: true,
  status2xx: true,
  status3xx: true,
  status4xx: true,
  status5xx: true,
  tools: createDefaultToolsMap(true),
  searchTerm: "",
  searchRegex: false,
  searchCaseSensitive: false,
  searchNegative: false,
  ignoreSessionHandling: false,
  maxRequestBytes: 1024 * 1024,
  maxResponseBytes: 1024 * 1024,
};

export const DEFAULT_LOGGER_SCRIPT = "return true;\n";

export const DEFAULT_LOGGER_VIEW_FILTER: LoggerViewFilter = {
  mode: "settings",
  settings: { ...DEFAULT_LOGGER_VIEW_SETTINGS, tools: createDefaultToolsMap(true) },
  script: DEFAULT_LOGGER_SCRIPT,
};

export const DEFAULT_LOGGER_CAPTURE_FILTER: LoggerCaptureFilter = {
  mode: "settings",
  memoryLimitMb: 100,
  settings: { ...DEFAULT_LOGGER_CAPTURE_SETTINGS, tools: createDefaultToolsMap(true) },
  script: DEFAULT_LOGGER_SCRIPT,
};

export const BUILT_IN_LOGGER_PRESETS: SavedLoggerScript[] = [
  {
    id: "builtin-loggerpp-post-err",
    name: "Logger++: Errors or State-Changing Requests",
    code: 'Response.Status >= 400 || Request.Method in ["POST", "PUT", "PATCH", "DELETE"]',
  },
  {
    id: "builtin-param-miner",
    name: "Param Miner & Auth Analyzer Only",
    code: 'Tool == "Param Miner" || Tool == "Auth Analyzer"',
  },
  {
    id: "builtin-hide-static",
    name: "Hide Static Assets (CSS/JS/Images/Fonts)",
    code: '!(Request.Path matches "\\\\.(css|js|png|jpe?g|gif|svg|woff2?|ico)(\\\\?|$)")',
  },
  {
    id: "builtin-auth-headers",
    name: "Authenticated Traffic (Authorization / Cookie)",
    code: 'Request.Headers contains "Authorization:" || Request.Headers contains "Cookie:"',
  },
  {
    id: "builtin-slow-responses",
    name: "Slow Responses (Timer >= 500 ms)",
    code: "Response.RTT >= 500",
  },
  {
    id: "builtin-bambda-inscope-params",
    name: "Bambda: In-Scope with Query/Body Params",
    code: `if (!requestResponse.request().isInScope()) {\n  return false;\n}\nreturn requestResponse.request().hasParameters();`,
  },
];

export const HIGHLIGHT_RULE_PRESETS: Omit<LoggerHighlightRule, "id">[] = [
  {
    enabled: true,
    name: "5xx Server Errors",
    expression: "Response.Status >= 500",
    color: "red",
    tags: ["5xx", "server-error"],
    stopOnMatch: false,
  },
  {
    enabled: true,
    name: "401 / 403 Auth & Access Denied",
    expression: "Response.Status == 401 || Response.Status == 403",
    color: "orange",
    tags: ["authz"],
    stopOnMatch: false,
  },
  {
    enabled: true,
    name: "CORS Wildcard or Origin Reflection",
    expression: 'Response.Headers icontains "Access-Control-Allow-Origin:"',
    color: "yellow",
    tags: ["cors"],
    stopOnMatch: false,
  },
  {
    enabled: true,
    name: "Bearer / JWT Token Traffic",
    expression: 'Request.Headers icontains "Authorization: Bearer" || Response.Body matches "eyJ[A-Za-z0-9_-]{8,}\\\\."',
    color: "cyan",
    tags: ["jwt", "auth"],
    stopOnMatch: false,
  },
  {
    enabled: true,
    name: "Admin / Internal / Debug Endpoints",
    expression: 'Request.Path matches "/(admin|internal|debug|actuator|graphql|swagger)"',
    color: "magenta",
    tags: ["interesting"],
    stopOnMatch: false,
  },
  {
    enabled: true,
    name: "Slow Responses (>= 1000 ms)",
    expression: "Response.RTT >= 1000",
    color: "blue",
    tags: ["slow"],
    stopOnMatch: false,
  },
];

export const CUSTOM_COLUMN_PRESETS: Omit<LoggerCustomColumn, "id">[] = [
  {
    enabled: true,
    name: "Content-Type",
    target: "respHeaders",
    pattern: "^content-type:\\s*([^;\\r\\n]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
  {
    enabled: true,
    name: "X-Request-Id",
    target: "respHeaders",
    pattern: "^(?:x-request-id|x-correlation-id|traceparent):\\s*([^\\r\\n]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
  {
    enabled: true,
    name: "Auth Scheme",
    target: "reqHeaders",
    pattern: "^authorization:\\s*([A-Za-z0-9_-]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
  {
    enabled: true,
    name: "CORS ACAO",
    target: "respHeaders",
    pattern: "^access-control-allow-origin:\\s*([^\\r\\n]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
  {
    enabled: true,
    name: "Set-Cookie Name",
    target: "respHeaders",
    pattern: "^set-cookie:\\s*([^=\\r\\n;]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
  {
    enabled: true,
    name: "JSON Error / Message",
    target: "respBody",
    pattern: '"(?:error|message|detail)"\\s*:\\s*"([^"]{1,80})"',
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "",
  },
];

export const DEFAULT_LOGGER_OPTIONS: LoggerOptions = {
  deduplicateRequests: false,
  autoScrollLatest: false,
  exportIncludeBodies: true,
  elasticsearchUrl: "http://localhost:9200",
  elasticsearchIndex: "brainproxy-logger",
};

// ---------------- URL / MIME / Parameter Extraction Helpers ----------------

export function formatLoggerTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${pad(d.getDate())} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export function mapHistorySourceToLoggerTool(source: string | null | undefined): LoggerTool {
  const s = (source || "").trim().toLowerCase();
  if (s === "proxy") return "Proxy";
  if (s === "send" || s === "race" || s === "repeater" || s === "replay") return "Repeater";
  if (s === "fuzz" || s === "fuzzer" || s === "intruder") return "Fuzzer";
  if (s === "scan" || s === "scanner") return "Scanner";
  if (s === "auth" || s === "authz" || s === "authanalyzer") return "Auth Analyzer";
  if (s === "paramminer" || s === "param_miner") return "Param Miner";
  if (s === "sequencer") return "Sequencer";
  if (s === "crawl" || s === "crawl-browser" || s === "import" || s === "target") return "Target";
  return "Extensions";
}

export interface ParsedKeyValue {
  name: string;
  value: string;
}

export interface ParsedLoggerHttp {
  startLine: string;
  method: string;
  requestTarget: string;
  path: string;
  query: string;
  httpVersion: string;
  status: number;
  reason: string;
  headers: ParsedKeyValue[];
  cookies: ParsedKeyValue[];
  queryParams: ParsedKeyValue[];
  bodyParams: ParsedKeyValue[];
  body: string;
  contentType: string;
}

export function splitRawHttpHeadAndBody(raw: string): { head: string; body: string } {
  if (!raw) return { head: "", body: "" };
  const crlf = raw.indexOf("\r\n\r\n");
  if (crlf >= 0) {
    return { head: raw.slice(0, crlf), body: raw.slice(crlf + 4) };
  }
  const lf = raw.indexOf("\n\n");
  if (lf >= 0) {
    return { head: raw.slice(0, lf), body: raw.slice(lf + 2) };
  }
  return { head: raw, body: "" };
}

function parseQueryStringPairs(qs: string): ParsedKeyValue[] {
  const clean = qs.startsWith("?") ? qs.slice(1) : qs;
  if (!clean) return [];
  const out: ParsedKeyValue[] = [];
  for (const part of clean.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq < 0) {
      out.push({ name: safeDecodeUri(part), value: "" });
    } else {
      out.push({ name: safeDecodeUri(part.slice(0, eq)), value: safeDecodeUri(part.slice(eq + 1)) });
    }
  }
  return out;
}

function safeDecodeUri(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function parseHeaderLines(lines: string[]): ParsedKeyValue[] {
  const out: ParsedKeyValue[] = [];
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    out.push({
      name: line.slice(0, colon).trim(),
      value: line.slice(colon + 1).trim(),
    });
  }
  return out;
}

export function parseLoggerRequest(rawRequest: string, fallbackUrl = "", fallbackMethod = "GET"): ParsedLoggerHttp {
  const { head, body } = splitRawHttpHeadAndBody(rawRequest);
  const lines = head.split(/\r?\n/).filter((l) => l.length > 0);
  const startLine = lines[0] ?? "";
  const parts = startLine.trim().split(/\s+/);
  const method = (parts[0] || fallbackMethod || "GET").toUpperCase();
  let reqTarget = parts[1] || "/";
  if (/^https?:\/\//i.test(reqTarget)) {
    try {
      const u = new URL(reqTarget);
      reqTarget = `${u.pathname || "/"}${u.search || ""}`;
    } catch {}
  } else if (!parts[1] && fallbackUrl) {
    try {
      const u = new URL(fallbackUrl);
      reqTarget = `${u.pathname || "/"}${u.search || ""}`;
    } catch {}
  }
  const httpVersion = parts[2] || "HTTP/1.1";
  const qIdx = reqTarget.indexOf("?");
  const path = qIdx >= 0 ? reqTarget.slice(0, qIdx) || "/" : reqTarget || "/";
  const query = qIdx >= 0 ? reqTarget.slice(qIdx + 1) : "";
  const headers = parseHeaderLines(lines.slice(1));
  const contentType = headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";

  const cookies: ParsedKeyValue[] = [];
  for (const h of headers) {
    if (h.name.toLowerCase() === "cookie") {
      for (const pair of h.value.split(";")) {
        const trimmed = pair.trim();
        if (!trimmed) continue;
        const eq = trimmed.indexOf("=");
        if (eq < 0) cookies.push({ name: trimmed, value: "" });
        else cookies.push({ name: trimmed.slice(0, eq).trim(), value: trimmed.slice(eq + 1).trim() });
      }
    }
  }

  const queryParams = parseQueryStringPairs(query);
  const bodyParams: ParsedKeyValue[] = [];
  const trimmedBody = body.trim();
  if (trimmedBody) {
    const ctLow = contentType.toLowerCase();
    if (ctLow.includes("application/json") || trimmedBody.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmedBody);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            bodyParams.push({
              name: k,
              value: typeof v === "string" ? v : JSON.stringify(v),
            });
          }
        }
      } catch {}
    } else if (ctLow.includes("application/x-www-form-urlencoded") || (!ctLow.includes("multipart") && /^[^<{\s][^=\r\n]*=/.test(trimmedBody))) {
      bodyParams.push(...parseQueryStringPairs(trimmedBody));
    }
  }

  return {
    startLine,
    method,
    requestTarget: reqTarget,
    path,
    query,
    httpVersion,
    status: 0,
    reason: "",
    headers,
    cookies,
    queryParams,
    bodyParams,
    body,
    contentType,
  };
}

export function parseLoggerResponse(rawResponse: string): ParsedLoggerHttp {
  const { head, body } = splitRawHttpHeadAndBody(rawResponse);
  const lines = head.split(/\r?\n/).filter((l) => l.length > 0);
  const startLine = lines[0] ?? "";
  const m = /^(HTTP\/\S+)\s+(\d{3})(?:\s+(.*))?$/i.exec(startLine.trim());
  const httpVersion = m?.[1] ?? "HTTP/1.1";
  const status = m ? Number(m[2]) : 0;
  const reason = m?.[3] ?? "";
  const headers = parseHeaderLines(lines.slice(1));
  const contentType = headers.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
  return {
    startLine,
    method: "",
    requestTarget: "",
    path: "",
    query: "",
    httpVersion,
    status,
    reason,
    headers,
    cookies: [],
    queryParams: [],
    bodyParams: [],
    body,
    contentType,
  };
}

export function formatPrettyHttp(raw: string): string {
  if (!raw) return "";
  const { head, body } = splitRawHttpHeadAndBody(raw);
  const trimmed = body.trim();
  if (!trimmed) return raw;
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      const pretty = JSON.stringify(JSON.parse(trimmed), null, 2);
      return `${head}\n\n${pretty}`;
    } catch {}
  }
  return raw.replace(/\r\n/g, "\n");
}

export interface HexDumpRow {
  offset: string;
  hex: string;
  ascii: string;
}

export function formatHexDump(text: string, maxBytes = 32768): HexDumpRow[] {
  if (!text) return [];
  const bytes = new TextEncoder().encode(text.slice(0, maxBytes));
  const rows: HexDumpRow[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const slice = bytes.subarray(i, i + 16);
    const hexParts: string[] = [];
    let ascii = "";
    for (let j = 0; j < 16; j++) {
      if (j < slice.length) {
        const b = slice[j];
        hexParts.push(b.toString(16).padStart(2, "0"));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hexParts.push("  ");
        ascii += " ";
      }
      if (j === 7) hexParts.push("");
    }
    rows.push({
      offset: i.toString(16).padStart(8, "0"),
      hex: hexParts.join(" "),
      ascii,
    });
  }
  return rows;
}

export function countSearchMatches(haystack: string, needle: string, regex = false, caseSensitive = false): number {
  const q = needle;
  if (!q) return 0;
  try {
    if (regex) {
      const re = new RegExp(q, caseSensitive ? "g" : "gi");
      let count = 0;
      while (re.exec(haystack) !== null) {
        count++;
        if (count > 5000) break;
        if (re.lastIndex === 0) re.lastIndex++;
      }
      return count;
    }
    const src = caseSensitive ? haystack : haystack.toLowerCase();
    const target = caseSensitive ? q : q.toLowerCase();
    let count = 0;
    let pos = 0;
    while ((pos = src.indexOf(target, pos)) !== -1) {
      count++;
      pos += Math.max(1, target.length);
      if (count > 5000) break;
    }
    return count;
  } catch {
    return 0;
  }
}

// ---------------- Filter Evaluation (Settings Mode) ----------------

function matchesCommonFilterSettings(
  entry: LoggerEntry,
  s: LoggerCommonFilterSettings,
  compiledSearch: ReturnType<typeof compileSearchMatcher>,
): boolean {
  if (!s.tools[entry.tool]) return false;
  if (s.onlyInScope && !entry.inScope) return false;
  if (s.hideWithoutResponses && entry.status === 0 && !entry.rawResponse) return false;
  if (s.onlyParameterized && !entry.hasParams) return false;

  // MIME filter
  const allMimeChecked =
    s.mimeHtml &&
    s.mimeScript &&
    s.mimeXml &&
    s.mimeCss &&
    s.mimeJson &&
    s.mimeOtherText &&
    s.mimeImages &&
    s.mimeFlash &&
    s.mimeOtherBinary;
  if (!allMimeChecked) {
    const isFlash =
      /shockwave|flash/i.test(entry.mimeType) || extractPathExtension(entry.path) === "swf";
    if (isFlash) {
      if (!s.mimeFlash) return false;
    } else {
      const bucket = classifyMimeBucket(entry.mimeType, entry.path);
      const allowed =
        (bucket === "html" && s.mimeHtml) ||
        (bucket === "script" && s.mimeScript) ||
        (bucket === "xml" && s.mimeXml) ||
        (bucket === "css" && s.mimeCss) ||
        (bucket === "json" && s.mimeJson) ||
        (bucket === "otherText" && s.mimeOtherText) ||
        (bucket === "images" && s.mimeImages) ||
        (bucket === "otherBinary" && s.mimeOtherBinary);
      if (!allowed) return false;
    }
  }

  // Status filter
  const allStatusChecked = s.status2xx && s.status3xx && s.status4xx && s.status5xx;
  if (!allStatusChecked && entry.status > 0) {
    const st = entry.status;
    const ok =
      (st >= 200 && st < 300 && s.status2xx) ||
      (st >= 300 && st < 400 && s.status3xx) ||
      (st >= 400 && st < 500 && s.status4xx) ||
      (st >= 500 && st < 600 && s.status5xx) ||
      (st < 200 && s.status2xx);
    if (!ok) return false;
  } else if (!s.status2xx && !s.status3xx && !s.status4xx && !s.status5xx) {
    return false;
  }

  // Search term filter
  if (s.searchTerm.trim() && !compiledSearch.error) {
    const hay = `${entry.url}\n${entry.comment}\n${entry.rawRequest}\n${entry.rawResponse}`;
    const hit = compiledSearch.test(hay);
    if (s.searchNegative ? hit : !hit) return false;
  }

  return true;
}

export function evaluateCaptureSettings(entry: LoggerEntry, s: LoggerCaptureFilterSettings): boolean {
  if (s.ignoreSessionHandling && entry.isSessionHandling) return false;
  const compiledSearch = compileSearchMatcher(s.searchTerm, {
    regex: s.searchRegex,
    caseSensitive: s.searchCaseSensitive,
  });
  if (compiledSearch.error) return true;
  return matchesCommonFilterSettings(entry, s, compiledSearch);
}

export function evaluateViewSettings(entry: LoggerEntry, s: LoggerViewFilterSettings, quickSearch = ""): boolean {
  const compiledSearch = compileSearchMatcher(s.searchTerm, {
    regex: s.searchRegex,
    caseSensitive: s.searchCaseSensitive,
  });
  if (!compiledSearch.error && !matchesCommonFilterSettings(entry, s, compiledSearch)) {
    return false;
  }

  if (s.onlyWithNotes && !entry.comment.trim()) return false;
  if (s.onlyHighlighted && entry.highlightColor === "none") return false;

  if (s.extShowOnlyEnabled) {
    const ext = extractPathExtension(entry.path);
    const allowed = parseExtensionList(s.extShowOnly);
    if (!ext || !allowed.has(ext)) return false;
  }
  if (s.extHideEnabled) {
    const ext = extractPathExtension(entry.path);
    const blocked = parseExtensionList(s.extHide);
    if (ext && blocked.has(ext)) return false;
  }

  const q = quickSearch.trim().toLowerCase();
  if (q) {
    const tagsStr = entry.tags.join(" ");
    const hay = `${entry.id} ${entry.tool} ${entry.method} ${entry.host} ${entry.path} ${entry.query} ${entry.status} ${entry.comment} ${tagsStr}`.toLowerCase();
    const bodyHay = `${entry.rawRequest}\n${entry.rawResponse}`.toLowerCase();
    if (!hay.includes(q) && !bodyHay.includes(q)) return false;
  }

  return true;
}

// ---------------- Logger++ + Bambda Script Compiler & Runtime ----------------

/** Translates PortSwigger Logger++ shorthand expressions into standard JS referencing `__lpp`. */
export function transpileLoggerPlusPlusExpr(code: string): string {
  let out = code;
  // Dotted Logger++ fields
  const fieldMap: [RegExp, string][] = [
    [/\bRequest\.Method\b/gi, "__lpp.reqMethod"],
    [/\bRequest\.Host\b/gi, "__lpp.reqHost"],
    [/\bRequest\.Path\b/gi, "__lpp.reqPath"],
    [/\bRequest\.Query\b/gi, "__lpp.reqQuery"],
    [/\bRequest\.URL\b/gi, "__lpp.reqUrl"],
    [/\bRequest\.Headers\b/gi, "__lpp.reqHeaders"],
    [/\bRequest\.Body\b/gi, "__lpp.reqBody"],
    [/\bRequest\.Raw\b/gi, "__lpp.reqRaw"],
    [/\bRequest\.InScope\b/gi, "__lpp.inScope"],
    [/\bRequest\.HasParameters\b/gi, "__lpp.hasParams"],
    [/\bRequest\.ParamCount\b/gi, "__lpp.paramCount"],
    [/\bRequest\.Length\b/gi, "__lpp.reqLen"],
    [/\bResponse\.StatusClass\b/gi, "__lpp.statusClass"],
    [/\bResponse\.Status\b/gi, "__lpp.respStatus"],
    [/\bResponse\.Length\b/gi, "__lpp.respLen"],
    [/\bResponse\.Headers\b/gi, "__lpp.respHeaders"],
    [/\bResponse\.Body\b/gi, "__lpp.respBody"],
    [/\bResponse\.Raw\b/gi, "__lpp.respRaw"],
    [/\bResponse\.MIME\b/gi, "__lpp.mime"],
    [/\bResponse\.(?:RTT|Time)\b/gi, "__lpp.rtt"],
    [/\bParamCount\b/g, "__lpp.paramCount"],
    [/\bHighlighted\b/g, "(__lpp.color !== 'none')"],
    [/\bComment\b/g, "__lpp.comment"],
    [/\bTags\b/g, "__lpp.tags"],
    [/\bColor\b/g, "__lpp.color"],
    [/\bTool\b/g, "__lpp.tool"],
  ];
  for (const [re, rep] of fieldMap) {
    out = out.replace(re, rep);
  }

  // Word operators: AND / OR / NOT (case-insensitive outside quotes best-effort)
  out = out.replace(/\bAND\b/g, "&&").replace(/\bOR\b/g, "||");
  out = out.replace(/\bNOT\s+/g, "!");

  // Helper infix operators: `a in [x, y]`, `a contains b`, `a icontains b`, `a startswith b`, `a endswith b`, `a matches b`
  out = out.replace(/(__lpp\.[A-Za-z0-9_]+)\s+in\s+(\[[^\]]*\])/gi, "$2.includes($1)");
  out = out.replace(
    /(__lpp\.[A-Za-z0-9_]+)\s+icontains\s+("[^"]*"|'[^']*')/gi,
    "String($1).toLowerCase().includes(String($2).toLowerCase())",
  );
  out = out.replace(
    /(__lpp\.[A-Za-z0-9_]+)\s+contains\s+("[^"]*"|'[^']*')/gi,
    "String($1).includes($2)",
  );
  out = out.replace(
    /(__lpp\.[A-Za-z0-9_]+)\s+startswith\s+("[^"]*"|'[^']*')/gi,
    "String($1).startsWith($2)",
  );
  out = out.replace(
    /(__lpp\.[A-Za-z0-9_]+)\s+endswith\s+("[^"]*"|'[^']*')/gi,
    "String($1).endsWith($2)",
  );
  out = out.replace(
    /(__lpp\.[A-Za-z0-9_]+)\s+matches\s+("[^"]*"|'[^']*')/gi,
    "new RegExp($2, 'i').test(String($1))",
  );
  return out;
}

function makeLoggerBambdaObject(entry: LoggerEntry) {
  const reqParts = splitRawHttpHeadAndBody(entry.rawRequest);
  const respParts = splitRawHttpHeadAndBody(entry.rawResponse);
  const reqHeaders = parseHeaderLines(reqParts.head.split(/\r?\n/).slice(1));
  const respHeaders = parseHeaderLines(respParts.head.split(/\r?\n/).slice(1));
  const mimeBucket = classifyMimeBucket(entry.mimeType, entry.path);
  const ext = extractPathExtension(entry.path);
  let port = 80;
  try {
    const u = new URL(entry.url);
    port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  } catch {}

  const requestObj = {
    url: () => javaStr(entry.url),
    path: () => javaStr(entry.path + (entry.query ? `?${entry.query}` : "")),
    pathWithoutQuery: () => javaStr(entry.path),
    query: () => javaStr(entry.query),
    method: () => javaStr(entry.method),
    host: () => javaStr(entry.host),
    port: () => port,
    fileExtension: () => javaStr(ext),
    isInScope: () => entry.inScope,
    hasParameters: () => entry.hasParams,
    paramCount: () => entry.paramCount,
    headers: () => reqHeaders,
    hasHeader: (name: string) => reqHeaders.some((h) => h.name.toLowerCase() === String(name).toLowerCase()),
    headerValue: (name: string) => javaStr(reqHeaders.find((h) => h.name.toLowerCase() === String(name).toLowerCase())?.value ?? ""),
    bodyToString: () => javaStr(reqParts.body),
    bodyLength: () => reqParts.body.length,
    toString: () => javaStr(entry.rawRequest),
    contains: (term: string, caseSensitive = false) =>
      caseSensitive
        ? entry.rawRequest.includes(String(term))
        : entry.rawRequest.toLowerCase().includes(String(term).toLowerCase()),
  };

  const responseObj = {
    statusCode: () => entry.status,
    isStatusCodeClass: (cls: string) => {
      if (cls === "2xx") return entry.status >= 200 && entry.status < 300;
      if (cls === "3xx") return entry.status >= 300 && entry.status < 400;
      if (cls === "4xx") return entry.status >= 400 && entry.status < 500;
      if (cls === "5xx") return entry.status >= 500 && entry.status < 600;
      return false;
    },
    statedMimeType: () => javaStr(entry.mimeType || mimeBucket.toUpperCase()),
    inferredMimeType: () => javaStr(mimeBucket.toUpperCase()),
    mimeType: () => javaStr(mimeBucket.toUpperCase()),
    headers: () => respHeaders,
    hasHeader: (name: string) => respHeaders.some((h) => h.name.toLowerCase() === String(name).toLowerCase()),
    headerValue: (name: string) => javaStr(respHeaders.find((h) => h.name.toLowerCase() === String(name).toLowerCase())?.value ?? ""),
    bodyToString: () => javaStr(respParts.body),
    bodyLength: () => entry.length || respParts.body.length,
    toString: () => javaStr(entry.rawResponse),
    contains: (term: string, caseSensitive = false) =>
      caseSensitive
        ? entry.rawResponse.includes(String(term))
        : entry.rawResponse.toLowerCase().includes(String(term).toLowerCase()),
  };

  const annotationsObj = {
    hasNotes: () => entry.comment.trim().length > 0,
    notes: () => javaStr(entry.comment),
    hasHighlightColor: () => entry.highlightColor !== "none",
    highlightColor: () => entry.highlightColor.toUpperCase(),
    tags: () => entry.tags,
  };

  const requestResponse = {
    request: () => requestObj,
    response: () => responseObj,
    hasResponse: () => entry.status > 0 || entry.rawResponse.length > 0,
    annotations: () => annotationsObj,
    toolSource: () => ({ toolType: () => entry.tool.toUpperCase(), isFromTool: (t: string) => entry.tool.toLowerCase() === String(t).toLowerCase() }),
    tool: () => javaStr(entry.tool),
    statusCode: () => entry.status,
    method: () => javaStr(entry.method),
    url: () => javaStr(entry.url),
    host: () => javaStr(entry.host),
    path: () => javaStr(entry.path),
    paramCount: () => entry.paramCount,
    inScope: () => entry.inScope,
    length: () => entry.length,
    durationMs: () => entry.durationMs,
    mimeType: () => javaStr(entry.mimeType),
  };

  const __lpp = {
    reqMethod: entry.method,
    reqHost: entry.host,
    reqPath: entry.path,
    reqQuery: entry.query,
    reqUrl: entry.url,
    reqHeaders: reqParts.head,
    reqBody: reqParts.body,
    reqRaw: entry.rawRequest,
    reqLen: entry.rawRequest.length,
    inScope: entry.inScope,
    hasParams: entry.hasParams,
    paramCount: entry.paramCount,
    respStatus: entry.status,
    statusClass: entry.status > 0 ? `${Math.floor(entry.status / 100)}xx` : "",
    respLen: entry.length,
    respHeaders: respParts.head,
    respBody: respParts.body,
    respRaw: entry.rawResponse,
    mime: entry.mimeType || mimeBucket,
    rtt: entry.durationMs,
    tool: entry.tool,
    comment: entry.comment,
    tags: entry.tags.join(", "),
    color: entry.highlightColor,
  };

  return { requestResponse, __lpp };
}

export function compileLoggerScript(source: string): {
  fn: ((entry: LoggerEntry) => boolean) | null;
  error: string | null;
} {
  const trimmed = source.trim();
  if (!trimmed) return { fn: () => true, error: null };

  // Support both full statements (`return ...;`) and single-line Logger++ / JS expressions
  const prepped = transpileLoggerPlusPlusExpr(transpileBambdaToJs(trimmed));
  const needsReturn =
    !/\breturn\b/.test(prepped) && !prepped.includes(";") && !prepped.includes("\n");
  const bodyCode = needsReturn ? `return Boolean(${prepped});` : prepped;

  try {
    const compiled = new Function(
      "requestResponse",
      "utilities",
      "__lpp",
      "StatusCodeClass",
      "MimeType",
      "HighlightColor",
      "Pattern",
      `"use strict";\n${bodyCode}`,
    );

    const fn = (entry: LoggerEntry): boolean => {
      try {
        const { requestResponse, __lpp } = makeLoggerBambdaObject(entry);
        return Boolean(
          compiled(
            requestResponse,
            BAMBDA_UTILITIES,
            __lpp,
            StatusCodeClass,
            MimeType,
            HighlightColor,
            BambdaPattern,
          ),
        );
      } catch {
        return false;
      }
    };
    return { fn, error: null };
  } catch (err: any) {
    return { fn: null, error: err?.message ? String(err.message) : "Invalid filter script syntax" };
  }
}

export function convertCommonSettingsToScriptLines(s: LoggerCommonFilterSettings): string[] {
  const lines: string[] = [];
  if (s.onlyInScope) {
    lines.push("if (!requestResponse.request().isInScope()) return false;");
  }
  if (s.hideWithoutResponses) {
    lines.push("if (!requestResponse.hasResponse()) return false;");
  }
  if (s.onlyParameterized) {
    lines.push("if (!requestResponse.request().hasParameters()) return false;");
  }

  const enabledTools = LOGGER_TOOLS.filter((t) => s.tools[t]);
  if (enabledTools.length === 0) {
    lines.push("return false;");
    return lines;
  }
  if (enabledTools.length < LOGGER_TOOLS.length) {
    lines.push(`const allowedTools = ${JSON.stringify(enabledTools)};`);
    lines.push("if (!allowedTools.includes(__lpp.tool)) return false;");
  }

  const statusClasses: string[] = [];
  if (s.status2xx) statusClasses.push("2xx");
  if (s.status3xx) statusClasses.push("3xx");
  if (s.status4xx) statusClasses.push("4xx");
  if (s.status5xx) statusClasses.push("5xx");
  if (statusClasses.length === 0) {
    lines.push("return false;");
    return lines;
  }
  if (statusClasses.length < 4) {
    lines.push(`const allowedStatuses = ${JSON.stringify(statusClasses)};`);
    lines.push("if (__lpp.respStatus > 0 && !allowedStatuses.includes(__lpp.statusClass)) return false;");
  }

  if (s.searchTerm.trim()) {
    lines.push(`const needle = ${JSON.stringify(s.searchTerm)};`);
    if (s.searchRegex) {
      lines.push(
        `const hit = new RegExp(needle, ${JSON.stringify(s.searchCaseSensitive ? "" : "i")}).test(__lpp.reqUrl + "\\n" + __lpp.reqRaw + "\\n" + __lpp.respRaw);`,
      );
    } else if (s.searchCaseSensitive) {
      lines.push('const hit = (__lpp.reqUrl + "\\n" + __lpp.reqRaw + "\\n" + __lpp.respRaw).includes(needle);');
    } else {
      lines.push('const hit = (__lpp.reqUrl + "\\n" + __lpp.reqRaw + "\\n" + __lpp.respRaw).toLowerCase().includes(needle.toLowerCase());');
    }
    lines.push(s.searchNegative ? "if (hit) return false;" : "if (!hit) return false;");
  }
  return lines;
}

export function convertViewSettingsToScript(s: LoggerViewFilterSettings): string {
  const lines = [
    "// Logger View Filter Script (supports Burp Bambda JS & Logger++ expressions)",
    ...convertCommonSettingsToScriptLines(s),
  ];
  if (s.onlyWithNotes) lines.push("if (!requestResponse.annotations().hasNotes()) return false;");
  if (s.onlyHighlighted) lines.push("if (!requestResponse.annotations().hasHighlightColor()) return false;");
  if (s.extShowOnlyEnabled && s.extShowOnly.trim()) {
    const list = [...parseExtensionList(s.extShowOnly)];
    lines.push(`const showExts = ${JSON.stringify(list)};`);
    lines.push("if (!showExts.includes(String(requestResponse.request().fileExtension()))) return false;");
  }
  if (s.extHideEnabled && s.extHide.trim()) {
    const list = [...parseExtensionList(s.extHide)];
    lines.push(`const hideExts = ${JSON.stringify(list)};`);
    lines.push("if (hideExts.includes(String(requestResponse.request().fileExtension()))) return false;");
  }
  lines.push("return true;");
  return lines.join("\n") + "\n";
}

export function convertCaptureSettingsToScript(s: LoggerCaptureFilterSettings): string {
  const lines = [
    "// Logger Capture Filter Script (runs on every outgoing HTTP exchange)",
    ...convertCommonSettingsToScriptLines(s),
  ];
  if (s.ignoreSessionHandling) {
    lines.push("// Session handling requests ignored when captured via Settings");
  }
  lines.push("return true;");
  return lines.join("\n") + "\n";
}

// ---------------- Filter Helpers (Show all / Hide all / Summaries) ----------------

export function showAllViewSettings(cur: LoggerViewFilterSettings): LoggerViewFilterSettings {
  return {
    ...cur,
    onlyInScope: false,
    hideWithoutResponses: false,
    onlyParameterized: false,
    mimeHtml: true,
    mimeScript: true,
    mimeXml: true,
    mimeCss: true,
    mimeJson: true,
    mimeOtherText: true,
    mimeImages: true,
    mimeFlash: true,
    mimeOtherBinary: true,
    status2xx: true,
    status3xx: true,
    status4xx: true,
    status5xx: true,
    tools: createDefaultToolsMap(true),
    searchTerm: "",
    searchNegative: false,
    extShowOnlyEnabled: false,
    extHideEnabled: false,
    onlyWithNotes: false,
    onlyHighlighted: false,
  };
}

export function hideAllViewSettings(cur: LoggerViewFilterSettings): LoggerViewFilterSettings {
  return {
    ...cur,
    mimeHtml: false,
    mimeScript: false,
    mimeXml: false,
    mimeCss: false,
    mimeJson: false,
    mimeOtherText: false,
    mimeImages: false,
    mimeFlash: false,
    mimeOtherBinary: false,
    status2xx: false,
    status3xx: false,
    status4xx: false,
    status5xx: false,
    tools: createDefaultToolsMap(false),
  };
}

export function showAllCaptureSettings(cur: LoggerCaptureFilterSettings): LoggerCaptureFilterSettings {
  return {
    ...cur,
    onlyInScope: false,
    hideWithoutResponses: false,
    onlyParameterized: false,
    mimeHtml: true,
    mimeScript: true,
    mimeXml: true,
    mimeCss: true,
    mimeJson: true,
    mimeOtherText: true,
    mimeImages: true,
    mimeFlash: true,
    mimeOtherBinary: true,
    status2xx: true,
    status3xx: true,
    status4xx: true,
    status5xx: true,
    tools: createDefaultToolsMap(true),
    searchTerm: "",
    searchNegative: false,
    ignoreSessionHandling: false,
  };
}

export function hideAllCaptureSettings(cur: LoggerCaptureFilterSettings): LoggerCaptureFilterSettings {
  return {
    ...cur,
    mimeHtml: false,
    mimeScript: false,
    mimeXml: false,
    mimeCss: false,
    mimeJson: false,
    mimeOtherText: false,
    mimeImages: false,
    mimeFlash: false,
    mimeOtherBinary: false,
    status2xx: false,
    status3xx: false,
    status4xx: false,
    status5xx: false,
    tools: createDefaultToolsMap(false),
  };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes <= 0) return "Unlimited";
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${Math.round(bytes / (1024 * 1024))}MB`;
}

export function summarizeCaptureFilter(f: LoggerCaptureFilter): string {
  const s = f.settings;
  const parts = [
    `Logger memory limit set to ${f.memoryLimitMb}MB`,
    `Capturing requests up to ${formatBytesCompact(s.maxRequestBytes)}; capturing responses up to ${formatBytesCompact(s.maxResponseBytes)}`,
  ];
  if (f.mode === "script") {
    parts.push(f.activeScriptName ? `Script: ${f.activeScriptName}` : "Custom capture script active");
    return parts.join(" | ");
  }
  const activeFlags: string[] = [];
  if (s.onlyInScope) activeFlags.push("In-scope only");
  if (s.hideWithoutResponses) activeFlags.push("Responses required");
  if (s.onlyParameterized) activeFlags.push("Parameterized only");
  if (s.ignoreSessionHandling) activeFlags.push("Ignoring session handling");
  const enabledTools = LOGGER_TOOLS.filter((t) => s.tools[t]);
  if (enabledTools.length < LOGGER_TOOLS.length) activeFlags.push(`Tools: ${enabledTools.join(", ")}`);
  if (s.searchTerm.trim()) activeFlags.push(`Search: "${s.searchTerm.trim()}"`);
  parts.push(activeFlags.length > 0 ? activeFlags.join(", ") : "Capturing all items");
  return parts.join(" | ");
}

export function summarizeViewFilter(f: LoggerViewFilter): string {
  if (f.mode === "script") {
    return f.activeScriptName ? `Script: ${f.activeScriptName}` : "Custom view filter script active";
  }
  const s = f.settings;
  const parts: string[] = [];
  if (s.onlyInScope) parts.push("In-scope");
  if (s.hideWithoutResponses) parts.push("With response");
  if (s.onlyParameterized) parts.push("Parameterized");
  const enabledTools = LOGGER_TOOLS.filter((t) => s.tools[t]);
  if (enabledTools.length < LOGGER_TOOLS.length) {
    parts.push(enabledTools.length === 0 ? "No tools" : `${enabledTools.length} tools`);
  }
  if (!s.status2xx || !s.status3xx || !s.status4xx || !s.status5xx) {
    const sts = [s.status2xx && "2xx", s.status3xx && "3xx", s.status4xx && "4xx", s.status5xx && "5xx"].filter(Boolean);
    parts.push(`Status: ${sts.join(",") || "none"}`);
  }
  if (s.extShowOnlyEnabled) parts.push(`Only ext: ${s.extShowOnly}`);
  if (s.extHideEnabled) parts.push(`Hide ext: ${s.extHide}`);
  if (s.onlyWithNotes) parts.push("With notes");
  if (s.onlyHighlighted) parts.push("Highlighted");
  if (s.searchTerm.trim()) parts.push(`${s.searchNegative ? "Exclude" : "Match"}: "${s.searchTerm.trim()}"`);
  return parts.length > 0 ? parts.join(" · ") : "Showing all items";
}

// ---------------- Persistence & Reactive Store ----------------

const KEY_ENABLED = "brainproxy.logger.enabled.v1";
const KEY_VIEW_FILTER = "brainproxy.logger.viewFilter.v1";
const KEY_CAPTURE_FILTER = "brainproxy.logger.captureFilter.v1";
const KEY_SCRIPTS = "brainproxy.logger.scripts.v1";
const KEY_HIGHLIGHT_RULES = "brainproxy.logger.highlightRules.v1";
const KEY_CUSTOM_COLUMNS = "brainproxy.logger.customColumns.v1";
const KEY_OPTIONS = "brainproxy.logger.options.v1";

function safeReadJson<T>(key: string): T | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, val: unknown): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(val));
    }
  } catch {}
}

function normalizeTagList(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const clean = t.trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(clean);
  }
  return out;
}

function mergeTagLists(a: readonly string[], b: readonly string[]): string[] {
  return normalizeTagList([...a, ...b]);
}

function loadInitialEnabled(): boolean {
  const v = safeReadJson<unknown>(KEY_ENABLED);
  return typeof v === "boolean" ? v : true;
}

function loadInitialViewFilter(): LoggerViewFilter {
  const raw = safeReadJson<Partial<LoggerViewFilter>>(KEY_VIEW_FILTER);
  if (!raw || typeof raw !== "object") return { ...DEFAULT_LOGGER_VIEW_FILTER, settings: { ...DEFAULT_LOGGER_VIEW_SETTINGS, tools: createDefaultToolsMap(true) } };
  const rawSettings = (raw.settings ?? {}) as Partial<LoggerViewFilterSettings>;
  return {
    mode: raw.mode === "script" ? "script" : "settings",
    settings: {
      ...DEFAULT_LOGGER_VIEW_SETTINGS,
      ...rawSettings,
      tools: { ...createDefaultToolsMap(true), ...(rawSettings.tools ?? {}) },
    },
    script: typeof raw.script === "string" ? raw.script : DEFAULT_LOGGER_SCRIPT,
    activeScriptName: typeof raw.activeScriptName === "string" ? raw.activeScriptName : undefined,
  };
}

function loadInitialCaptureFilter(): LoggerCaptureFilter {
  const raw = safeReadJson<Partial<LoggerCaptureFilter>>(KEY_CAPTURE_FILTER);
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_LOGGER_CAPTURE_FILTER, settings: { ...DEFAULT_LOGGER_CAPTURE_SETTINGS, tools: createDefaultToolsMap(true) } };
  }
  const rawSettings = (raw.settings ?? {}) as Partial<LoggerCaptureFilterSettings>;
  return {
    mode: raw.mode === "script" ? "script" : "settings",
    memoryLimitMb: typeof raw.memoryLimitMb === "number" && raw.memoryLimitMb >= 10 ? raw.memoryLimitMb : 100,
    settings: {
      ...DEFAULT_LOGGER_CAPTURE_SETTINGS,
      ...rawSettings,
      tools: { ...createDefaultToolsMap(true), ...(rawSettings.tools ?? {}) },
    },
    script: typeof raw.script === "string" ? raw.script : DEFAULT_LOGGER_SCRIPT,
    activeScriptName: typeof raw.activeScriptName === "string" ? raw.activeScriptName : undefined,
  };
}

function loadInitialSavedScripts(): SavedLoggerScript[] {
  return normalizeSavedScripts(safeReadJson<unknown>(KEY_SCRIPTS));
}

function normalizeHighlightRules(raw: unknown): LoggerHighlightRule[] {
  if (!Array.isArray(raw)) return [];
  const validColors = new Set<string>(LOGGER_HIGHLIGHT_COLORS);
  const out: LoggerHighlightRule[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const obj = r as Partial<LoggerHighlightRule>;
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : `hr-${Date.now()}-${out.length}`,
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name : "Rule",
      expression: typeof obj.expression === "string" ? obj.expression : "return true;",
      color: typeof obj.color === "string" && validColors.has(obj.color) ? (obj.color as LoggerHighlightColor) : "yellow",
      tags: normalizeTagList(obj.tags),
      stopOnMatch: Boolean(obj.stopOnMatch),
    });
  }
  return out;
}

function normalizeCustomColumns(raw: unknown): LoggerCustomColumn[] {
  if (!Array.isArray(raw)) return [];
  const validTargets = new Set<LoggerCustomColumnTarget>(["all", "url", "reqHeaders", "reqBody", "respHeaders", "respBody"]);
  const out: LoggerCustomColumn[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const obj = c as Partial<LoggerCustomColumn>;
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : `cc-${Date.now()}-${out.length}`,
      enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name : "Column",
      target: typeof obj.target === "string" && validTargets.has(obj.target as LoggerCustomColumnTarget)
        ? (obj.target as LoggerCustomColumnTarget)
        : "respHeaders",
      pattern: typeof obj.pattern === "string" ? obj.pattern : "",
      captureGroup: typeof obj.captureGroup === "number" && obj.captureGroup >= 0 ? Math.floor(obj.captureGroup) : 1,
      caseSensitive: Boolean(obj.caseSensitive),
      defaultValue: typeof obj.defaultValue === "string" ? obj.defaultValue : "",
    });
  }
  return out;
}

function loadInitialHighlightRules(): LoggerHighlightRule[] {
  return normalizeHighlightRules(safeReadJson<unknown>(KEY_HIGHLIGHT_RULES));
}

function loadInitialCustomColumns(): LoggerCustomColumn[] {
  return normalizeCustomColumns(safeReadJson<unknown>(KEY_CUSTOM_COLUMNS));
}

function loadInitialOptions(): LoggerOptions {
  const raw = safeReadJson<Partial<LoggerOptions>>(KEY_OPTIONS);
  if (!raw || typeof raw !== "object") return { ...DEFAULT_LOGGER_OPTIONS };
  return {
    deduplicateRequests: Boolean(raw.deduplicateRequests),
    autoScrollLatest: Boolean(raw.autoScrollLatest),
    exportIncludeBodies: typeof raw.exportIncludeBodies === "boolean" ? raw.exportIncludeBodies : true,
    elasticsearchUrl: typeof raw.elasticsearchUrl === "string" && raw.elasticsearchUrl.trim()
      ? raw.elasticsearchUrl.trim()
      : DEFAULT_LOGGER_OPTIONS.elasticsearchUrl,
    elasticsearchIndex: typeof raw.elasticsearchIndex === "string" && raw.elasticsearchIndex.trim()
      ? raw.elasticsearchIndex.trim()
      : DEFAULT_LOGGER_OPTIONS.elasticsearchIndex,
  };
}

export interface LoggerStoreState {
  loggingEnabled: boolean;
  entries: LoggerEntry[];
  totalBytes: number;
  captureFilter: LoggerCaptureFilter;
  viewFilter: LoggerViewFilter;
  savedScripts: SavedLoggerScript[];
  highlightRules: LoggerHighlightRule[];
  customColumns: LoggerCustomColumn[];
  options: LoggerOptions;
  seenHistoryIds: Set<number>;
}

let seqId = 0;

let storeState: LoggerStoreState = {
  loggingEnabled: loadInitialEnabled(),
  entries: [],
  totalBytes: 0,
  captureFilter: loadInitialCaptureFilter(),
  viewFilter: loadInitialViewFilter(),
  savedScripts: loadInitialSavedScripts(),
  highlightRules: loadInitialHighlightRules(),
  customColumns: loadInitialCustomColumns(),
  options: loadInitialOptions(),
  seenHistoryIds: new Set<number>(),
};

const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

export function subscribeLogger(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLoggerSnapshot(): LoggerStoreState {
  return storeState;
}

function utf8Len(text: string): number {
  return text ? text.length : 0;
}

function truncateByByteLimit(text: string, maxBytes: number): string {
  if (!text || maxBytes <= 0 || text.length <= maxBytes) return text;
  return `${text.slice(0, maxBytes)}\n\n[Truncated by Logger capture limit (${formatBytesCompact(maxBytes)})]`;
}

function buildEntryFromInput(input: RecordLoggerEntryInput, id: number): LoggerEntry {
  const ts = input.timestamp ?? Date.now();
  const parsedReq = parseLoggerRequest(input.rawRequest, input.url);
  const parsedResp = input.rawResponse ? parseLoggerResponse(input.rawResponse) : null;

  let host = "";
  let urlPath = parsedReq.path;
  let urlQuery = parsedReq.query;
  try {
    const u = new URL(input.url);
    host = u.host;
    urlPath = u.pathname || "/";
    urlQuery = u.search ? u.search.slice(1) : "";
  } catch {
    host = parsedReq.headers.find((h) => h.name.toLowerCase() === "host")?.value ?? "";
  }

  const effectiveQuery = urlQuery || parsedReq.query;
  const paramCount = parsedReq.queryParams.length + parsedReq.bodyParams.length + parsedReq.cookies.length;
  const status = typeof input.status === "number" ? input.status : parsedResp?.status ?? 0;
  const rawResponse = input.rawResponse ?? "";
  const length = typeof input.length === "number" ? input.length : parsedResp?.body.length ?? rawResponse.length;
  const mimeType = input.mimeType ?? parsedResp?.contentType ?? "";
  const byteSize = utf8Len(input.rawRequest) + utf8Len(rawResponse) + 256;

  return {
    id,
    historyId: input.historyId ?? null,
    timestamp: ts,
    time: input.time ?? formatLoggerTimestamp(ts),
    tool: input.tool,
    method: (input.method || parsedReq.method || "GET").toUpperCase(),
    host,
    path: urlPath,
    query: effectiveQuery,
    url: input.url,
    paramCount,
    status,
    length,
    durationMs: typeof input.durationMs === "number" ? input.durationMs : 0,
    mimeType,
    inScope: Boolean(input.inScope),
    hasParams: paramCount > 0,
    isSessionHandling: input.isSessionHandling,
    comment: input.comment ?? "",
    tags: normalizeTagList(input.tags),
    highlightColor: input.highlightColor ?? "none",
    rawRequest: input.rawRequest,
    rawResponse,
    byteSize,
  };
}

function enforceCaptureLimits(entries: LoggerEntry[], limitMb: number): { list: LoggerEntry[]; totalBytes: number } {
  const maxBytes = Math.max(10, limitMb) * 1024 * 1024;
  let total = entries.reduce((sum, e) => sum + e.byteSize, 0);
  if (total <= maxBytes && entries.length <= 5000) {
    return { list: entries, totalBytes: total };
  }
  const trimmed = [...entries];
  while ((total > maxBytes || trimmed.length > 5000) && trimmed.length > 1) {
    const removed = trimmed.shift();
    if (removed) total -= removed.byteSize;
  }
  return { list: trimmed, totalBytes: total };
}

function requestDedupeSignature(entry: Pick<LoggerEntry, "method" | "host" | "path" | "query" | "rawRequest">): string {
  const { body } = splitRawHttpHeadAndBody(entry.rawRequest);
  return `${entry.method}\0${entry.host}\0${entry.path}\0${entry.query}\0${body}`;
}

export function applyHighlightRulesToEntry(
  entry: LoggerEntry,
  rules: readonly LoggerHighlightRule[],
): LoggerEntry {
  if (!rules.length) return entry;
  let highlightColor = entry.highlightColor;
  let tags = entry.tags;
  let changed = false;

  for (const rule of rules) {
    if (!rule.enabled || !rule.expression.trim()) continue;
    const compiled = compileLoggerScript(rule.expression);
    if (!compiled.fn) continue;
    if (!compiled.fn(entry)) continue;

    if (highlightColor === "none" && rule.color !== "none") {
      highlightColor = rule.color;
      changed = true;
    } else if (rule.color !== "none" && highlightColor !== rule.color && entry.highlightColor === "none") {
      highlightColor = rule.color;
      changed = true;
    }
    if (rule.tags.length > 0) {
      const merged = mergeTagLists(tags, rule.tags);
      if (merged.length !== tags.length) {
        tags = merged;
        changed = true;
      }
    }
    if (rule.stopOnMatch) break;
  }

  return changed ? { ...entry, highlightColor, tags } : entry;
}

export function recordLoggerEntry(input: RecordLoggerEntryInput): LoggerEntry | null {
  if (!storeState.loggingEnabled) return null;
  if (input.historyId != null && storeState.seenHistoryIds.has(input.historyId)) {
    const idx = storeState.entries.findIndex((e) => e.historyId === input.historyId);
    const prev = idx >= 0 ? storeState.entries[idx] : null;
    const hasNewResponse = Boolean((input.status && input.status > 0) || (input.rawResponse && input.rawResponse.length > 0));
    if (prev && prev.status === 0 && !prev.rawResponse && hasNewResponse) {
      const cf = storeState.captureFilter;
      const truncatedInput: RecordLoggerEntryInput = {
        ...input,
        rawRequest: truncateByByteLimit(input.rawRequest || prev.rawRequest, cf.settings.maxRequestBytes),
        rawResponse: input.rawResponse ? truncateByByteLimit(input.rawResponse, cf.settings.maxResponseBytes) : "",
      };
      const rebuilt = buildEntryFromInput(truncatedInput, prev.id);
      const combined: LoggerEntry = {
        ...rebuilt,
        id: prev.id,
        comment: prev.comment || rebuilt.comment,
        tags: mergeTagLists(prev.tags, rebuilt.tags),
        highlightColor: prev.highlightColor !== "none" ? prev.highlightColor : rebuilt.highlightColor,
      };
      const merged = applyHighlightRulesToEntry(combined, storeState.highlightRules);
      const nextEntries = storeState.entries.slice();
      nextEntries[idx] = merged;
      const { list, totalBytes } = enforceCaptureLimits(nextEntries, cf.memoryLimitMb);
      storeState = { ...storeState, entries: list, totalBytes };
      notify();
      return merged;
    }
    return null;
  }

  const cf = storeState.captureFilter;
  const maxReq = cf.settings.maxRequestBytes;
  const maxResp = cf.settings.maxResponseBytes;
  const truncatedInput: RecordLoggerEntryInput = {
    ...input,
    rawRequest: truncateByByteLimit(input.rawRequest, maxReq),
    rawResponse: input.rawResponse ? truncateByByteLimit(input.rawResponse, maxResp) : "",
  };

  const provisionalId = seqId + 1;
  const built = buildEntryFromInput(truncatedInput, provisionalId);

  if (storeState.options.deduplicateRequests) {
    const sig = requestDedupeSignature(built);
    const dup = storeState.entries.some((e) => requestDedupeSignature(e) === sig);
    if (dup) {
      if (input.historyId != null) {
        storeState.seenHistoryIds.add(input.historyId);
      }
      return null;
    }
  }

  // Evaluate capture filter
  let accepted = true;
  if (cf.mode === "script") {
    const compiled = compileLoggerScript(cf.script);
    if (compiled.fn) accepted = compiled.fn(built);
  } else {
    accepted = evaluateCaptureSettings(built, cf.settings);
  }

  if (!accepted) {
    if (input.historyId != null) {
      storeState.seenHistoryIds.add(input.historyId);
    }
    return null;
  }

  const entry = applyHighlightRulesToEntry(built, storeState.highlightRules);
  seqId = provisionalId;
  const nextSeen = new Set(storeState.seenHistoryIds);
  if (input.historyId != null) nextSeen.add(input.historyId);

  const appended = [...storeState.entries, entry];
  const { list, totalBytes } = enforceCaptureLimits(appended, cf.memoryLimitMb);

  storeState = {
    ...storeState,
    entries: list,
    totalBytes,
    seenHistoryIds: nextSeen,
  };
  notify();
  return entry;
}

export function recordHistoryItemSnapshot(opts: {
  item: HistoryItem;
  rawRequest: string;
  rawResponse: string;
  inScope: boolean;
}): LoggerEntry | null {
  const { item, rawRequest, rawResponse, inScope } = opts;
  return recordLoggerEntry({
    historyId: item.id,
    timestamp: Date.parse(item.time) || Date.now(),
    tool: mapHistorySourceToLoggerTool(item.source),
    method: item.method,
    url: item.url,
    status: item.status,
    length: item.resp_body_length,
    durationMs: item.duration_ms,
    mimeType: item.resp_content_type,
    inScope,
    comment: item.note ?? "",
    tags: item.tags,
    rawRequest,
    rawResponse,
  });
}

export function extractMaxHistoryId(rows: readonly { max_id?: unknown }[] | null | undefined): number {
  const raw = rows?.[0]?.max_id;
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : 0;
}

export function isSkippableNoStoreHistoryItem(item: Pick<HistoryItem, "error">): boolean {
  return typeof item.error === "string" && item.error.trim().toLowerCase().startsWith("not stored (--no-store)");
}

export function setLoggingEnabled(enabled: boolean): void {
  if (storeState.loggingEnabled === enabled) return;
  safeWriteJson(KEY_ENABLED, enabled);
  storeState = { ...storeState, loggingEnabled: enabled };
  notify();
}

export function setLoggerCaptureFilter(next: LoggerCaptureFilter): void {
  safeWriteJson(KEY_CAPTURE_FILTER, next);
  const { list, totalBytes } = enforceCaptureLimits(storeState.entries, next.memoryLimitMb);
  storeState = { ...storeState, captureFilter: next, entries: list, totalBytes };
  notify();
}

export function setLoggerViewFilter(next: LoggerViewFilter): void {
  safeWriteJson(KEY_VIEW_FILTER, next);
  storeState = { ...storeState, viewFilter: next };
  notify();
}

export function setLoggerOptions(patch: Partial<LoggerOptions>): void {
  const next: LoggerOptions = { ...storeState.options, ...patch };
  safeWriteJson(KEY_OPTIONS, next);
  storeState = { ...storeState, options: next };
  notify();
}

export function saveLoggerScriptToLibrary(name: string, code: string): void {
  const clean = name.trim();
  if (!clean) return;
  const existingIdx = storeState.savedScripts.findIndex((s) => s.name.toLowerCase() === clean.toLowerCase());
  let next: SavedLoggerScript[];
  if (existingIdx >= 0) {
    next = storeState.savedScripts.map((s, idx) => (idx === existingIdx ? { ...s, name: clean, code } : s));
  } else {
    next = [...storeState.savedScripts, { id: `ls-${Date.now()}`, name: clean, code }];
  }
  safeWriteJson(KEY_SCRIPTS, next);
  storeState = { ...storeState, savedScripts: next };
  notify();
}

export function deleteLoggerScriptFromLibrary(id: string): void {
  const next = storeState.savedScripts.filter((s) => s.id !== id);
  safeWriteJson(KEY_SCRIPTS, next);
  storeState = { ...storeState, savedScripts: next };
  notify();
}

// ---------------- Highlight & Auto-Tag Rules Actions ----------------

export function addHighlightRule(rule: Omit<LoggerHighlightRule, "id">): LoggerHighlightRule {
  const created: LoggerHighlightRule = {
    ...rule,
    tags: normalizeTagList(rule.tags),
    id: `hr-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
  };
  const next = [...storeState.highlightRules, created];
  safeWriteJson(KEY_HIGHLIGHT_RULES, next);
  storeState = { ...storeState, highlightRules: next };
  notify();
  return created;
}

export function updateHighlightRule(id: string, patch: Partial<LoggerHighlightRule>): void {
  const next = storeState.highlightRules.map((r) =>
    r.id === id
      ? {
          ...r,
          ...patch,
          tags: patch.tags ? normalizeTagList(patch.tags) : r.tags,
        }
      : r,
  );
  safeWriteJson(KEY_HIGHLIGHT_RULES, next);
  storeState = { ...storeState, highlightRules: next };
  notify();
}

export function deleteHighlightRule(id: string): void {
  const next = storeState.highlightRules.filter((r) => r.id !== id);
  safeWriteJson(KEY_HIGHLIGHT_RULES, next);
  storeState = { ...storeState, highlightRules: next };
  notify();
}

export function moveHighlightRule(id: string, dir: "up" | "down"): void {
  const idx = storeState.highlightRules.findIndex((r) => r.id === id);
  if (idx < 0) return;
  const swapIdx = dir === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= storeState.highlightRules.length) return;
  const next = storeState.highlightRules.slice();
  const tmp = next[idx];
  next[idx] = next[swapIdx];
  next[swapIdx] = tmp;
  safeWriteJson(KEY_HIGHLIGHT_RULES, next);
  storeState = { ...storeState, highlightRules: next };
  notify();
}

export function reapplyHighlightRulesToAll(): number {
  let updatedCount = 0;
  const nextEntries = storeState.entries.map((entry) => {
    const next = applyHighlightRulesToEntry(entry, storeState.highlightRules);
    if (next !== entry) updatedCount++;
    return next;
  });
  if (updatedCount > 0) {
    storeState = { ...storeState, entries: nextEntries };
    notify();
  }
  return updatedCount;
}

// ---------------- Custom Regex Columns Engine & Actions ----------------

export function compileCustomColumnRegex(col: Pick<LoggerCustomColumn, "pattern" | "caseSensitive">): {
  regex: RegExp | null;
  error: string | null;
} {
  const p = col.pattern.trim();
  if (!p) return { regex: null, error: null };
  try {
    const flags = col.caseSensitive ? "m" : "im";
    return { regex: new RegExp(p, flags), error: null };
  } catch (err: any) {
    return { regex: null, error: err?.message ? String(err.message) : "Invalid regex" };
  }
}

function entryPartText(entry: LoggerEntry, target: LoggerCustomColumnTarget): string {
  if (target === "url") return entry.url;
  if (target === "reqHeaders") return splitRawHttpHeadAndBody(entry.rawRequest).head;
  if (target === "reqBody") return splitRawHttpHeadAndBody(entry.rawRequest).body;
  if (target === "respHeaders") return splitRawHttpHeadAndBody(entry.rawResponse).head;
  if (target === "respBody") return splitRawHttpHeadAndBody(entry.rawResponse).body;
  return `${entry.url}\n${entry.rawRequest}\n${entry.rawResponse}`;
}

export function extractCustomColumnValue(entry: LoggerEntry, col: LoggerCustomColumn): string {
  if (!col.pattern.trim()) return col.defaultValue;
  const { regex } = compileCustomColumnRegex(col);
  if (!regex) return col.defaultValue;
  const hay = entryPartText(entry, col.target);
  const m = regex.exec(hay);
  if (!m) return col.defaultValue;
  const idx = Math.max(0, col.captureGroup);
  const val = m[idx] ?? m[0];
  return val != null ? String(val).trim() : col.defaultValue;
}

export function addCustomColumn(col: Omit<LoggerCustomColumn, "id">): LoggerCustomColumn {
  const created: LoggerCustomColumn = {
    ...col,
    id: `cc-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
  };
  const next = [...storeState.customColumns, created];
  safeWriteJson(KEY_CUSTOM_COLUMNS, next);
  storeState = { ...storeState, customColumns: next };
  notify();
  return created;
}

export function updateCustomColumn(id: string, patch: Partial<LoggerCustomColumn>): void {
  const next = storeState.customColumns.map((c) => (c.id === id ? { ...c, ...patch } : c));
  safeWriteJson(KEY_CUSTOM_COLUMNS, next);
  storeState = { ...storeState, customColumns: next };
  notify();
}

export function deleteCustomColumn(id: string): void {
  const next = storeState.customColumns.filter((c) => c.id !== id);
  safeWriteJson(KEY_CUSTOM_COLUMNS, next);
  storeState = { ...storeState, customColumns: next };
  notify();
}

// ---------------- Entry Mutations ----------------

export function updateLoggerComment(id: number, comment: string): void {
  storeState = {
    ...storeState,
    entries: storeState.entries.map((e) => (e.id === id ? { ...e, comment } : e)),
  };
  notify();
}

export function updateLoggerTags(ids: number[], tags: string[]): void {
  const set = new Set(ids);
  const clean = normalizeTagList(tags);
  storeState = {
    ...storeState,
    entries: storeState.entries.map((e) => (set.has(e.id) ? { ...e, tags: clean } : e)),
  };
  notify();
}

export function updateLoggerHighlight(ids: number[], color: LoggerHighlightColor): void {
  const set = new Set(ids);
  storeState = {
    ...storeState,
    entries: storeState.entries.map((e) => (set.has(e.id) ? { ...e, highlightColor: color } : e)),
  };
  notify();
}

export function deleteLoggerEntries(ids: number[]): void {
  const set = new Set(ids);
  const next = storeState.entries.filter((e) => !set.has(e.id));
  const totalBytes = next.reduce((sum, e) => sum + e.byteSize, 0);
  storeState = { ...storeState, entries: next, totalBytes };
  notify();
}

export function clearLoggerEntries(): void {
  storeState = {
    ...storeState,
    entries: [],
    totalBytes: 0,
  };
  notify();
}

export function resetLoggerForTesting(): void {
  seqId = 0;
  storeState = {
    loggingEnabled: true,
    entries: [],
    totalBytes: 0,
    captureFilter: {
      ...DEFAULT_LOGGER_CAPTURE_FILTER,
      settings: { ...DEFAULT_LOGGER_CAPTURE_SETTINGS, tools: createDefaultToolsMap(true) },
    },
    viewFilter: {
      ...DEFAULT_LOGGER_VIEW_FILTER,
      settings: { ...DEFAULT_LOGGER_VIEW_SETTINGS, tools: createDefaultToolsMap(true) },
    },
    savedScripts: [],
    highlightRules: [],
    customColumns: [],
    options: { ...DEFAULT_LOGGER_OPTIONS },
    seenHistoryIds: new Set<number>(),
  };
  notify();
}

export function filterLoggerEntries(
  entries: readonly LoggerEntry[],
  viewFilter: LoggerViewFilter,
  quickSearch = "",
): LoggerEntry[] {
  if (viewFilter.mode === "script") {
    const { fn } = compileLoggerScript(viewFilter.script);
    if (!fn) return [...entries];
    const q = quickSearch.trim().toLowerCase();
    return entries.filter((e) => {
      if (!fn(e)) return false;
      if (q) {
        const tagsStr = e.tags.join(" ");
        const hay = `${e.id} ${e.tool} ${e.method} ${e.host} ${e.path} ${e.query} ${e.status} ${e.comment} ${tagsStr}\n${e.rawRequest}\n${e.rawResponse}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }
  return entries.filter((e) => evaluateViewSettings(e, viewFilter.settings, quickSearch));
}

// ---------------- Built-in Grep & Value Extraction Tool ----------------

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildGrepSnippet(hay: string, index: number, matchLen: number): string {
  const start = Math.max(0, index - 36);
  const end = Math.min(hay.length, index + matchLen + 36);
  const snippet = hay.slice(start, end).replace(/\r?\n/g, " ");
  return `${start > 0 ? "…" : ""}${snippet}${end < hay.length ? "…" : ""}`;
}

export function runLoggerGrep(
  entries: readonly LoggerEntry[],
  config: LoggerGrepConfig,
): {
  matches: LoggerGrepMatch[];
  aggregated: LoggerGrepAggregate[];
  error: string | null;
} {
  const q = config.query;
  if (!q.trim()) return { matches: [], aggregated: [], error: null };

  let re: RegExp;
  try {
    const src = config.isRegex ? q : escapeRegexLiteral(q);
    re = new RegExp(src, config.caseSensitive ? "gm" : "gim");
  } catch (err: any) {
    return {
      matches: [],
      aggregated: [],
      error: err?.message ? String(err.message) : "Invalid grep pattern",
    };
  }

  const parts: LoggerGrepPart[] = config.parts.length
    ? config.parts
    : ["url", "reqHeaders", "reqBody", "respHeaders", "respBody"];

  const matches: LoggerGrepMatch[] = [];
  const aggMap = new Map<string, { agg: LoggerGrepAggregate; seenIds: Set<number> }>();

  for (const entry of entries) {
    for (const part of parts) {
      const text = entryPartText(entry, part);
      if (!text) continue;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      let perEntryCap = 0;
      while ((m = re.exec(text)) !== null) {
        const idx = Math.max(0, config.captureGroup);
        const rawVal = m[idx] ?? m[0];
        const value = rawVal != null ? String(rawVal) : "";
        const context = buildGrepSnippet(text, m.index, m[0].length);
        matches.push({
          entryId: entry.id,
          tool: entry.tool,
          method: entry.method,
          host: entry.host,
          path: entry.path,
          status: entry.status,
          part,
          value,
          context,
        });

        let bucket = aggMap.get(value);
        if (!bucket) {
          bucket = {
            agg: {
              value,
              count: 0,
              entryIds: [],
              firstEntryId: entry.id,
              sampleHost: entry.host,
              samplePath: entry.path,
              samplePart: part,
            },
            seenIds: new Set<number>(),
          };
          aggMap.set(value, bucket);
        }
        bucket.agg.count++;
        if (!bucket.seenIds.has(entry.id)) {
          bucket.seenIds.add(entry.id);
          bucket.agg.entryIds.push(entry.id);
        }

        perEntryCap++;
        if (matches.length >= 10000 || perEntryCap >= 200) break;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (matches.length >= 10000) break;
    }
    if (matches.length >= 10000) break;
  }

  const aggregated = Array.from(aggMap.values())
    .map((v) => v.agg)
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

  return { matches, aggregated, error: null };
}

// ---------------- Graphs & Traffic Analytics Engine ----------------

export function computeLoggerAnalytics(entries: readonly LoggerEntry[]): LoggerAnalytics {
  const totalRequests = entries.length;
  if (totalRequests === 0) {
    return {
      totalRequests: 0,
      totalReqBytes: 0,
      totalRespBytes: 0,
      avgDurationMs: 0,
      p95DurationMs: 0,
      errorCount: 0,
      inScopeCount: 0,
      highlightedCount: 0,
      byTool: [],
      byStatusClass: [],
      topStatusCodes: [],
      byMime: [],
      byMethod: [],
      topHosts: [],
      latencyBuckets: [],
      slowestEntries: [],
    };
  }

  let totalReqBytes = 0;
  let totalRespBytes = 0;
  let totalDur = 0;
  let durCount = 0;
  let errorCount = 0;
  let inScopeCount = 0;
  let highlightedCount = 0;

  const durations: number[] = [];
  const toolCounts = new Map<LoggerTool, number>();
  const statusClassCounts = new Map<string, number>();
  const statusExactCounts = new Map<number, number>();
  const mimeCounts = new Map<string, number>();
  const methodCounts = new Map<string, number>();
  const hostMap = new Map<string, LoggerHostStat>();

  const latencyBins = [
    { label: "< 50 ms", count: 0 },
    { label: "50 - 200 ms", count: 0 },
    { label: "200 - 500 ms", count: 0 },
    { label: "500 - 1000 ms", count: 0 },
    { label: "1000+ ms", count: 0 },
  ];

  for (const e of entries) {
    totalReqBytes += e.rawRequest.length;
    totalRespBytes += e.length || e.rawResponse.length;
    if (e.inScope) inScopeCount++;
    if (e.highlightColor !== "none") highlightedCount++;
    if (e.status >= 400 || e.status === 0) errorCount++;

    if (e.durationMs > 0) {
      totalDur += e.durationMs;
      durCount++;
      durations.push(e.durationMs);
      if (e.durationMs < 50) latencyBins[0].count++;
      else if (e.durationMs < 200) latencyBins[1].count++;
      else if (e.durationMs < 500) latencyBins[2].count++;
      else if (e.durationMs < 1000) latencyBins[3].count++;
      else latencyBins[4].count++;
    }

    toolCounts.set(e.tool, (toolCounts.get(e.tool) ?? 0) + 1);
    methodCounts.set(e.method, (methodCounts.get(e.method) ?? 0) + 1);

    const sc =
      e.status >= 500
        ? "5xx"
        : e.status >= 400
          ? "4xx"
          : e.status >= 300
            ? "3xx"
            : e.status >= 200
              ? "2xx"
              : e.status > 0
                ? "1xx"
                : "Pending / Error";
    statusClassCounts.set(sc, (statusClassCounts.get(sc) ?? 0) + 1);
    if (e.status > 0) {
      statusExactCounts.set(e.status, (statusExactCounts.get(e.status) ?? 0) + 1);
    }

    const mimeBucket = classifyMimeBucket(e.mimeType, e.path);
    const mimeLabel =
      mimeBucket === "otherText"
        ? "Text"
        : mimeBucket === "otherBinary"
          ? "Binary"
          : mimeBucket.toUpperCase();
    mimeCounts.set(mimeLabel, (mimeCounts.get(mimeLabel) ?? 0) + 1);

    const hKey = e.host || "(unknown)";
    const hs = hostMap.get(hKey) ?? { host: hKey, count: 0, errors: 0, bytes: 0, avgMs: 0 };
    hs.count++;
    if (e.status >= 400 || e.status === 0) hs.errors++;
    hs.bytes += e.length;
    hs.avgMs += e.durationMs;
    hostMap.set(hKey, hs);
  }

  durations.sort((a, b) => a - b);
  const p95Idx = Math.min(durations.length - 1, Math.floor(durations.length * 0.95));
  const p95DurationMs = durations.length > 0 ? durations[p95Idx] : 0;

  const toBuckets = (m: Map<string, number>, colors?: Record<string, string>): LoggerAnalyticsBucket[] =>
    Array.from(m.entries())
      .map(([label, count]) => ({
        label,
        count,
        pct: Math.round((count / totalRequests) * 1000) / 10,
        color: colors?.[label],
      }))
      .sort((a, b) => b.count - a.count);

  const statusColors: Record<string, string> = {
    "2xx": "#2f9e44",
    "3xx": "#2f80ed",
    "4xx": "#d97706",
    "5xx": "#e02828",
    "1xx": "#64748b",
    "Pending / Error": "#64748b",
  };

  const topHosts = Array.from(hostMap.values())
    .map((h) => ({ ...h, avgMs: h.count > 0 ? Math.round(h.avgMs / h.count) : 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const topStatusCodes = Array.from(statusExactCounts.entries())
    .map(([status, count]) => ({
      status,
      count,
      pct: Math.round((count / totalRequests) * 1000) / 10,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const slowestEntries = [...entries]
    .filter((e) => e.durationMs > 0)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 10)
    .map((e) => ({
      id: e.id,
      method: e.method,
      host: e.host,
      path: e.path,
      status: e.status,
      durationMs: e.durationMs,
    }));

  const latTotal = Math.max(1, durCount);

  return {
    totalRequests,
    totalReqBytes,
    totalRespBytes,
    avgDurationMs: durCount > 0 ? Math.round(totalDur / durCount) : 0,
    p95DurationMs,
    errorCount,
    inScopeCount,
    highlightedCount,
    byTool: toBuckets(toolCounts as unknown as Map<string, number>),
    byStatusClass: toBuckets(statusClassCounts, statusColors),
    topStatusCodes,
    byMime: toBuckets(mimeCounts),
    byMethod: toBuckets(methodCounts),
    topHosts,
    latencyBuckets: latencyBins.map((b) => ({
      label: b.label,
      count: b.count,
      pct: durCount > 0 ? Math.round((b.count / latTotal) * 1000) / 10 : 0,
    })),
    slowestEntries,
  };
}

// ---------------- Multi-Format Export & Session Import + Elasticsearch ----------------

function escapeCsvCell(v: string | number): string {
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportLoggerEntriesCsv(
  entries: readonly LoggerEntry[],
  customColumns: readonly LoggerCustomColumn[] = [],
): string {
  const activeCols = customColumns.filter((c) => c.enabled);
  const header = [
    "#",
    "Time",
    "Tool",
    "Method",
    "Host",
    "Path",
    "Query",
    "Param count",
    "Status code",
    "Length",
    "Timer (ms)",
    "Tags",
    "Comment",
    ...activeCols.map((c) => c.name),
  ]
    .map(escapeCsvCell)
    .join(",");
  const rows = entries.map((e) =>
    [
      e.id,
      e.time,
      e.tool,
      e.method,
      e.host,
      e.path,
      e.query,
      e.paramCount,
      e.status,
      e.length,
      e.durationMs,
      e.tags.join("; "),
      e.comment,
      ...activeCols.map((c) => extractCustomColumnValue(e, c)),
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [header, ...rows].join("\n");
}

export function exportLoggerEntriesJsonl(
  entries: readonly LoggerEntry[],
  customColumns: readonly LoggerCustomColumn[] = [],
  includeBodies = true,
): string {
  const activeCols = customColumns.filter((c) => c.enabled);
  return entries
    .map((e) => {
      const custom: Record<string, string> = {};
      for (const c of activeCols) {
        custom[c.name] = extractCustomColumnValue(e, c);
      }
      const row: Record<string, unknown> = {
        id: e.id,
        historyId: e.historyId ?? null,
        timestamp: e.timestamp,
        time: e.time,
        tool: e.tool,
        method: e.method,
        host: e.host,
        path: e.path,
        query: e.query,
        url: e.url,
        paramCount: e.paramCount,
        status: e.status,
        length: e.length,
        durationMs: e.durationMs,
        mimeType: e.mimeType,
        inScope: e.inScope,
        tags: e.tags,
        highlightColor: e.highlightColor,
        comment: e.comment,
      };
      if (activeCols.length > 0) row.customColumns = custom;
      if (includeBodies) {
        row.rawRequest = e.rawRequest;
        row.rawResponse = e.rawResponse;
      }
      return JSON.stringify(row);
    })
    .join("\n");
}

export function exportLoggerEntriesMarkdown(
  entries: readonly LoggerEntry[],
  customColumns: readonly LoggerCustomColumn[] = [],
): string {
  const activeCols = customColumns.filter((c) => c.enabled);
  const cols = ["#", "Time", "Tool", "Method", "Host", "Path", "Status", "Length", "Timer (ms)", "Tags", "Comment", ...activeCols.map((c) => c.name)];
  const esc = (s: string | number) => String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  const header = `| ${cols.map(esc).join(" | ")} |`;
  const sep = `| ${cols.map(() => "---").join(" | ")} |`;
  const rows = entries.map((e) =>
    `| ${[
      e.id,
      e.time,
      e.tool === "Repeater" ? "Replay" : e.tool,
      e.method,
      e.host,
      e.path,
      e.status || "—",
      e.length,
      e.durationMs,
      e.tags.join(", "),
      e.comment,
      ...activeCols.map((c) => extractCustomColumnValue(e, c)),
    ]
      .map(esc)
      .join(" | ")} |`,
  );
  return [header, sep, ...rows].join("\n");
}

export function buildElasticsearchBulkNdjson(
  entries: readonly LoggerEntry[],
  indexName: string,
  customColumns: readonly LoggerCustomColumn[] = [],
  includeBodies = true,
): string {
  if (!entries.length) return "";
  const idx = indexName.trim() || "brainproxy-logger";
  const activeCols = customColumns.filter((c) => c.enabled);
  const lines: string[] = [];
  for (const e of entries) {
    lines.push(JSON.stringify({ index: { _index: idx, _id: `${e.id}-${e.timestamp}` } }));
    const custom: Record<string, string> = {};
    for (const c of activeCols) {
      custom[c.name] = extractCustomColumnValue(e, c);
    }
    const doc: Record<string, unknown> = {
      "@timestamp": new Date(e.timestamp).toISOString(),
      id: e.id,
      historyId: e.historyId ?? null,
      tool: e.tool,
      method: e.method,
      host: e.host,
      path: e.path,
      query: e.query,
      url: e.url,
      paramCount: e.paramCount,
      status: e.status,
      length: e.length,
      durationMs: e.durationMs,
      mimeType: e.mimeType,
      inScope: e.inScope,
      tags: e.tags,
      highlightColor: e.highlightColor,
      comment: e.comment,
    };
    if (activeCols.length > 0) doc.customColumns = custom;
    if (includeBodies) {
      doc.rawRequest = e.rawRequest;
      doc.rawResponse = e.rawResponse;
    }
    lines.push(JSON.stringify(doc));
  }
  return lines.join("\n") + "\n";
}

export function exportLoggerSessionJson(): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      entries: storeState.entries,
      highlightRules: storeState.highlightRules,
      customColumns: storeState.customColumns,
      options: storeState.options,
      savedScripts: storeState.savedScripts,
    },
    null,
    2,
  );
}

export function importLoggerSessionJson(
  rawJson: string,
  mode: "merge" | "replace" = "merge",
): { importedEntries: number; importedRules: number; importedColumns: number; error: string | null } {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err: any) {
    return {
      importedEntries: 0,
      importedRules: 0,
      importedColumns: 0,
      error: err?.message ? String(err.message) : "Invalid JSON",
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return { importedEntries: 0, importedRules: 0, importedColumns: 0, error: "Expected JSON object or array" };
  }

  const rawEntries: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.entries)
      ? parsed.entries
      : [];

  const nextHighlightRules = Array.isArray(parsed.highlightRules)
    ? normalizeHighlightRules(parsed.highlightRules)
    : [];
  const nextCustomCols = Array.isArray(parsed.customColumns)
    ? normalizeCustomColumns(parsed.customColumns)
    : [];

  const mergedRules =
    mode === "replace" && Array.isArray(parsed.highlightRules)
      ? nextHighlightRules
      : [
          ...storeState.highlightRules,
          ...nextHighlightRules.filter((r) => !storeState.highlightRules.some((e) => e.id === r.id)),
        ];

  const mergedCols =
    mode === "replace" && Array.isArray(parsed.customColumns)
      ? nextCustomCols
      : [
          ...storeState.customColumns,
          ...nextCustomCols.filter((c) => !storeState.customColumns.some((e) => e.id === c.id)),
        ];

  const validTools = new Set<string>(LOGGER_TOOLS);
  const validColors = new Set<string>(LOGGER_HIGHLIGHT_COLORS);
  const baseEntries: LoggerEntry[] = mode === "replace" ? [] : [...storeState.entries];
  if (mode === "replace") seqId = 0;

  let importedEntries = 0;
  for (const item of rawEntries) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<LoggerEntry>;
    if (typeof obj.url !== "string" && typeof obj.rawRequest !== "string") continue;
    seqId += 1;
    const tool: LoggerTool = typeof obj.tool === "string" && validTools.has(obj.tool) ? (obj.tool as LoggerTool) : "Extensions";
    const built = buildEntryFromInput(
      {
        historyId: obj.historyId ?? null,
        timestamp: typeof obj.timestamp === "number" ? obj.timestamp : Date.now(),
        time: typeof obj.time === "string" ? obj.time : undefined,
        tool,
        method: typeof obj.method === "string" ? obj.method : undefined,
        url: typeof obj.url === "string" ? obj.url : "http://localhost/",
        status: typeof obj.status === "number" ? obj.status : undefined,
        length: typeof obj.length === "number" ? obj.length : undefined,
        durationMs: typeof obj.durationMs === "number" ? obj.durationMs : undefined,
        mimeType: typeof obj.mimeType === "string" ? obj.mimeType : undefined,
        inScope: Boolean(obj.inScope),
        comment: typeof obj.comment === "string" ? obj.comment : "",
        tags: Array.isArray(obj.tags) ? obj.tags : [],
        highlightColor:
          typeof obj.highlightColor === "string" && validColors.has(obj.highlightColor)
            ? (obj.highlightColor as LoggerHighlightColor)
            : "none",
        rawRequest: typeof obj.rawRequest === "string" ? obj.rawRequest : "",
        rawResponse: typeof obj.rawResponse === "string" ? obj.rawResponse : "",
      },
      seqId,
    );
    baseEntries.push(built);
    importedEntries++;
  }

  const { list, totalBytes } = enforceCaptureLimits(baseEntries, storeState.captureFilter.memoryLimitMb);
  safeWriteJson(KEY_HIGHLIGHT_RULES, mergedRules);
  safeWriteJson(KEY_CUSTOM_COLUMNS, mergedCols);

  storeState = {
    ...storeState,
    entries: list,
    totalBytes,
    highlightRules: mergedRules,
    customColumns: mergedCols,
  };
  notify();

  return {
    importedEntries,
    importedRules: nextHighlightRules.length,
    importedColumns: nextCustomCols.length,
    error: null,
  };
}

// ---------------- Table Column Definitions ----------------

export type BuiltinLoggerColumnKey =
  | "id"
  | "time"
  | "tool"
  | "method"
  | "host"
  | "path"
  | "query"
  | "paramCount"
  | "status"
  | "length"
  | "durationMs"
  | "tags"
  | "comment";

export type LoggerColumnKey = BuiltinLoggerColumnKey | `custom:${string}`;

export interface LoggerColumnMeta {
  key: LoggerColumnKey;
  label: string;
  width: number;
  defaultVisible: boolean;
  sortable: boolean;
  customColumn?: LoggerCustomColumn;
}

export const LOGGER_COLUMNS_META: LoggerColumnMeta[] = [
  { key: "id", label: "#", width: 54, defaultVisible: true, sortable: true },
  { key: "time", label: "Time", width: 152, defaultVisible: true, sortable: true },
  { key: "tool", label: "Tool", width: 98, defaultVisible: true, sortable: true },
  { key: "method", label: "Method", width: 68, defaultVisible: true, sortable: true },
  { key: "host", label: "Host", width: 170, defaultVisible: true, sortable: true },
  { key: "path", label: "Path", width: 220, defaultVisible: true, sortable: true },
  { key: "query", label: "Query", width: 165, defaultVisible: true, sortable: false },
  { key: "paramCount", label: "Params", width: 66, defaultVisible: true, sortable: true },
  { key: "status", label: "Status", width: 64, defaultVisible: true, sortable: true },
  { key: "length", label: "Length", width: 76, defaultVisible: true, sortable: true },
  { key: "durationMs", label: "Timer (ms)", width: 88, defaultVisible: true, sortable: true },
  { key: "tags", label: "Tags", width: 140, defaultVisible: true, sortable: false },
  { key: "comment", label: "Comment", width: 180, defaultVisible: true, sortable: false },
];

export function buildAllLoggerColumnsMeta(customColumns: readonly LoggerCustomColumn[]): LoggerColumnMeta[] {
  const customMetas: LoggerColumnMeta[] = customColumns
    .filter((c) => c.enabled)
    .map((c) => ({
      key: `custom:${c.id}` as LoggerColumnKey,
      label: c.name,
      width: 150,
      defaultVisible: true,
      sortable: true,
      customColumn: c,
    }));
  return [...LOGGER_COLUMNS_META, ...customMetas];
}

export const DEFAULT_LOGGER_COLUMN_WIDTHS: Record<string, number> = Object.fromEntries(
  LOGGER_COLUMNS_META.map((c) => [c.key, c.width]),
);

export function defaultLoggerVisibleColumns(): LoggerColumnKey[] {
  return LOGGER_COLUMNS_META.filter((c) => c.defaultVisible).map((c) => c.key);
}
