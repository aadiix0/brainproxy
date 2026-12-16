// Burp-style HTTP History (Traffic) Filter model, Settings evaluator, Burp Bambda
// Java + JavaScript runtime (`matches(ProxyHttpRequestResponse requestResponse, Utilities utilities)`),
// Settings-to-Script converter, summary formatter, built-in presets, and script library storage.

import type { HistoryItem } from "../api.ts";
import { pwnfoxColorFromTags } from "./pwnfox.ts";
import { highlightColorFromTags } from "./trafficActions.ts";
import {
  BAMBDA_UTILITIES,
  BambdaPattern,
  classifyMimeBucket,
  compileSearchMatcher,
  createSiteMapNode,
  extractPathExtension,
  HighlightColor,
  javaStr,
  MimeType,
  normalizeSavedScripts,
  parseExtensionList,
  StatusCodeClass,
  transpileBambdaToJs,
  type SavedSiteMapScript,
  type SearchMatcherResult,
  type SiteMapCandidateRow,
} from "./siteMapFilter.ts";

export type TrafficHistoryFilterMode = "settings" | "script";

export interface TrafficHistoryFilterSettings {
  // Filter by request type
  onlyInScope: boolean;
  hideWithoutResponses: boolean;
  onlyParameterized: boolean;

  // Filter by MIME type (matches Burp HTTP history filter + JSON)
  mimeHtml: boolean;
  mimeScript: boolean;
  mimeXml: boolean;
  mimeCss: boolean;
  mimeJson: boolean;
  mimeOtherText: boolean;
  mimeImages: boolean;
  mimeFlash: boolean;
  mimeOtherBinary: boolean;

  // Filter by status code
  status2xx: boolean;
  status3xx: boolean;
  status4xx: boolean;
  status5xx: boolean;

  // Filter by search term
  searchTerm: string;
  searchRegex: boolean;
  searchCaseSensitive: boolean;
  searchNegative: boolean;

  // Filter by file extension
  extShowOnlyEnabled: boolean;
  extShowOnly: string;
  extHideEnabled: boolean;
  extHide: string;

  // Filter by annotation
  onlyWithNotes: boolean;
  onlyHighlighted: boolean;

  // Filter by listener
  listenerPort: string;

  // Helpful brainproxy extras (empty = allow all)
  sources: string[];
  methods: string[];
  colors: string[];
}

export interface TrafficHistoryFilter {
  mode: TrafficHistoryFilterMode;
  settings: TrafficHistoryFilterSettings;
  script: string;
  activeScriptName?: string;
}

export type SavedTrafficScript = SavedSiteMapScript;

export interface TrafficDeepColumns {
  req_headers?: string | null;
  resp_headers?: string | null;
  req_body_text?: string | null;
  resp_body_text?: string | null;
}

export const TRAFFIC_SOURCES = ["proxy", "send", "crawl", "crawl-browser", "fuzz", "scan", "import", "auth", "race", "ws"] as const;
export const TRAFFIC_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;
export const TRAFFIC_FILTER_COLORS = [
  { id: "blue", label: "Blue", hex: "#3b82f6" },
  { id: "turquoise", label: "Turquoise", hex: "#14b8a6" },
  { id: "green", label: "Green", hex: "#22c55e" },
  { id: "yellow", label: "Yellow", hex: "#eab308" },
  { id: "orange", label: "Orange", hex: "#f97316" },
  { id: "red", label: "Red", hex: "#ef4444" },
  { id: "pink", label: "Pink", hex: "#ec4899" },
  { id: "purple", label: "Purple", hex: "#a855f7" },
] as const;

export const DEFAULT_TRAFFIC_HISTORY_SETTINGS: TrafficHistoryFilterSettings = {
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

  searchTerm: "",
  searchRegex: false,
  searchCaseSensitive: false,
  searchNegative: false,

  extShowOnlyEnabled: false,
  extShowOnly: "css,asp,aspx,jsp,php",
  extHideEnabled: false,
  extHide: "js,gif,jpg,png",

  onlyWithNotes: false,
  onlyHighlighted: false,

  listenerPort: "",

  sources: [],
  methods: [],
  colors: [],
};

export const DEFAULT_TRAFFIC_HISTORY_SCRIPT = `return true;\n`;

export const DEFAULT_TRAFFIC_HISTORY_FILTER: TrafficHistoryFilter = {
  mode: "settings",
  settings: { ...DEFAULT_TRAFFIC_HISTORY_SETTINGS },
  script: DEFAULT_TRAFFIC_HISTORY_SCRIPT,
};

const FILTER_STORAGE_KEY = "brainproxy.traffic.historyFilter.v1";
const SCRIPTS_STORAGE_KEY = "brainproxy.traffic.historyScripts.v1";

export function showAllTrafficSettings(cur: TrafficHistoryFilterSettings): TrafficHistoryFilterSettings {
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
    searchTerm: "",
    searchNegative: false,
    extShowOnlyEnabled: false,
    extHideEnabled: false,
    onlyWithNotes: false,
    onlyHighlighted: false,
    listenerPort: "",
    sources: [],
    methods: [],
    colors: [],
  };
}

export function hideAllTrafficSettings(cur: TrafficHistoryFilterSettings): TrafficHistoryFilterSettings {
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
  };
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
}

export function normalizeTrafficHistoryFilter(raw: unknown): TrafficHistoryFilter {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_TRAFFIC_HISTORY_FILTER,
      settings: { ...DEFAULT_TRAFFIC_HISTORY_SETTINGS },
    };
  }
  const obj = raw as Record<string, unknown>;
  const mode: TrafficHistoryFilterMode = obj.mode === "script" ? "script" : "settings";
  const s = (obj.settings && typeof obj.settings === "object" ? obj.settings : {}) as Record<string, unknown>;
  const bool = (k: keyof TrafficHistoryFilterSettings) =>
    typeof s[k] === "boolean" ? (s[k] as boolean) : (DEFAULT_TRAFFIC_HISTORY_SETTINGS[k] as boolean);
  const str = (k: keyof TrafficHistoryFilterSettings) =>
    typeof s[k] === "string" ? (s[k] as string) : (DEFAULT_TRAFFIC_HISTORY_SETTINGS[k] as string);

  return {
    mode,
    settings: {
      onlyInScope: bool("onlyInScope"),
      hideWithoutResponses: bool("hideWithoutResponses"),
      onlyParameterized: bool("onlyParameterized"),
      mimeHtml: bool("mimeHtml"),
      mimeScript: bool("mimeScript"),
      mimeXml: bool("mimeXml"),
      mimeCss: bool("mimeCss"),
      mimeJson: bool("mimeJson"),
      mimeOtherText: bool("mimeOtherText"),
      mimeImages: bool("mimeImages"),
      mimeFlash: bool("mimeFlash"),
      mimeOtherBinary: bool("mimeOtherBinary"),
      status2xx: bool("status2xx"),
      status3xx: bool("status3xx"),
      status4xx: bool("status4xx"),
      status5xx: bool("status5xx"),
      searchTerm: str("searchTerm"),
      searchRegex: bool("searchRegex"),
      searchCaseSensitive: bool("searchCaseSensitive"),
      searchNegative: bool("searchNegative"),
      extShowOnlyEnabled: bool("extShowOnlyEnabled"),
      extShowOnly: str("extShowOnly"),
      extHideEnabled: bool("extHideEnabled"),
      extHide: str("extHide"),
      onlyWithNotes: bool("onlyWithNotes"),
      onlyHighlighted: bool("onlyHighlighted"),
      listenerPort: str("listenerPort"),
      sources: asStringArray(s.sources),
      methods: asStringArray(s.methods),
      colors: asStringArray(s.colors),
    },
    script: typeof obj.script === "string" ? obj.script : DEFAULT_TRAFFIC_HISTORY_SCRIPT,
    activeScriptName: typeof obj.activeScriptName === "string" ? obj.activeScriptName : undefined,
  };
}

export function loadLocalTrafficHistoryFilter(): TrafficHistoryFilter {
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return normalizeTrafficHistoryFilter(null);
    return normalizeTrafficHistoryFilter(JSON.parse(raw));
  } catch {
    return normalizeTrafficHistoryFilter(null);
  }
}

export function saveLocalTrafficHistoryFilter(filter: TrafficHistoryFilter): void {
  try {
    localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filter));
  } catch {
    /* ignore */
  }
}

export function loadLocalTrafficScripts(): SavedTrafficScript[] {
  try {
    const raw = localStorage.getItem(SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeSavedScripts(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveLocalTrafficScripts(scripts: SavedTrafficScript[]): void {
  try {
    localStorage.setItem(SCRIPTS_STORAGE_KEY, JSON.stringify(scripts));
  } catch {
    /* ignore */
  }
}

// ---------------- Row conversion & helpers ----------------

export function parseUrlParts(url: string): { scheme: string; host: string; port: number; path: string; query: string | null } {
  try {
    const u = new URL(url);
    const scheme = u.protocol.replace(/:$/, "") || "http";
    const port = u.port ? Number(u.port) : scheme === "https" ? 443 : 80;
    const query = u.search ? u.search.slice(1) : null;
    return { scheme, host: u.hostname, port, path: u.pathname || "/", query };
  } catch {
    const qIdx = url.indexOf("?");
    const path = qIdx >= 0 ? url.slice(0, qIdx) : url;
    const query = qIdx >= 0 ? url.slice(qIdx + 1) : null;
    return { scheme: "http", host: "", port: 80, path: path || "/", query };
  }
}

export function historyItemToCandidate(row: HistoryItem, deep?: TrafficDeepColumns): SiteMapCandidateRow {
  const parts = parseUrlParts(row.url);
  return {
    id: row.id,
    scheme: parts.scheme,
    host: parts.host,
    port: parts.port,
    path: parts.path,
    query: parts.query,
    url: row.url,
    method: row.method,
    status: row.status,
    resp_content_type: row.resp_content_type,
    resp_body_length: row.resp_body_length,
    title: row.title,
    source: row.source,
    error: row.error,
    note: row.note,
    tags: row.tags ?? [],
    req_headers: deep?.req_headers ?? null,
    resp_headers: deep?.resp_headers ?? null,
    req_body_text: deep?.req_body_text ?? null,
    resp_body_text: deep?.resp_body_text ?? null,
  };
}

export function trafficFilterNeedsDeepColumns(filter: TrafficHistoryFilter): boolean {
  if (filter.mode === "script") return true;
  if (filter.settings.searchTerm.trim().length > 0) return true;
  if (filter.settings.onlyParameterized) return true;
  return false;
}

function isFlashAsset(contentType: string | null | undefined, path: string): boolean {
  const ct = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (ct === "application/x-shockwave-flash" || ct === "video/x-flv" || ct.includes("shockwave-flash")) {
    return true;
  }
  const ext = extractPathExtension(path);
  return ext === "swf" || ext === "flv";
}

function parsePortFilter(raw: string): Set<number> {
  const set = new Set<number>();
  for (const part of raw.split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const n = Number(trimmed);
    if (Number.isInteger(n) && n > 0 && n <= 65535) set.add(n);
  }
  return set;
}

function listenerPortFromTags(tags: readonly string[] | undefined): number | null {
  if (!tags) return null;
  for (const t of tags) {
    const m = /^(?:listener|port):(\d+)$/i.exec(t);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    }
  }
  return null;
}

function rowHasParameters(row: SiteMapCandidateRow): boolean {
  if (row.query && row.query.trim().length > 0) return true;
  if (row.url.includes("?")) return true;
  const body = (row.req_body_text ?? "").trim();
  if (body.length > 0 && (body.includes("=") || body.startsWith("{") || body.startsWith("[") || body.includes('name="'))) {
    return true;
  }
  return false;
}

function rowSearchCorpus(row: SiteMapCandidateRow): string {
  const parts: string[] = [row.method, row.url];
  if (row.req_headers) parts.push(row.req_headers);
  if (row.req_body_text) parts.push(row.req_body_text);
  if (row.resp_headers) parts.push(row.resp_headers);
  if (row.resp_body_text) parts.push(row.resp_body_text);
  if (row.title) parts.push(row.title);
  if (row.note) parts.push(row.note);
  return parts.join("\n");
}

// ---------------- Settings evaluator ----------------

export function evaluateTrafficSettingsRow(
  row: HistoryItem,
  settings: TrafficHistoryFilterSettings,
  deep?: TrafficDeepColumns,
  searchMatcher?: SearchMatcherResult,
  isInScope?: (url: string) => boolean,
): boolean {
  const candidate = historyItemToCandidate(row, deep);

  // 1. Request type
  if (settings.onlyInScope) {
    if (row.error && row.error.startsWith("out of scope")) return false;
    if (isInScope && !isInScope(row.url)) return false;
  }
  if (settings.hideWithoutResponses && (row.status == null || row.status === 0)) {
    return false;
  }
  if (settings.onlyParameterized && !rowHasParameters(candidate)) {
    return false;
  }

  // 2. Status code
  if (row.status != null && row.status >= 200) {
    if (row.status >= 200 && row.status < 300 && !settings.status2xx) return false;
    if (row.status >= 300 && row.status < 400 && !settings.status3xx) return false;
    if (row.status >= 400 && row.status < 500 && !settings.status4xx) return false;
    if (row.status >= 500 && row.status < 600 && !settings.status5xx) return false;
  } else if (!settings.status2xx && !settings.status3xx && !settings.status4xx && !settings.status5xx) {
    return false;
  }

  // 3. MIME type (including Flash)
  if (isFlashAsset(row.resp_content_type, candidate.path)) {
    if (!settings.mimeFlash) return false;
  } else {
    const bucket = classifyMimeBucket(row.resp_content_type, candidate.path);
    if (bucket === "html" && !settings.mimeHtml) return false;
    if (bucket === "script" && !settings.mimeScript) return false;
    if (bucket === "xml" && !settings.mimeXml) return false;
    if (bucket === "css" && !settings.mimeCss) return false;
    if (bucket === "json" && !settings.mimeJson) return false;
    if (bucket === "otherText" && !settings.mimeOtherText) return false;
    if (bucket === "images" && !settings.mimeImages) return false;
    if (bucket === "otherBinary" && !settings.mimeOtherBinary) return false;
  }

  // 4. File extension
  const ext = extractPathExtension(candidate.path);
  if (settings.extShowOnlyEnabled) {
    const allowed = parseExtensionList(settings.extShowOnly);
    if (allowed.size > 0 && (!ext || !allowed.has(ext))) return false;
  }
  if (settings.extHideEnabled) {
    const hidden = parseExtensionList(settings.extHide);
    if (hidden.size > 0 && ext && hidden.has(ext)) return false;
  }

  // 5. Annotation
  const tags = row.tags ?? [];
  const hl = highlightColorFromTags(tags);
  const pwnfox = pwnfoxColorFromTags(tags);
  if (settings.onlyWithNotes && !(row.note && row.note.trim().length > 0)) {
    return false;
  }
  if (settings.onlyHighlighted && hl === "none" && !pwnfox) {
    return false;
  }

  // 6. Listener / Port
  if (settings.listenerPort.trim().length > 0) {
    const wantedPorts = parsePortFilter(settings.listenerPort);
    if (wantedPorts.size > 0) {
      const taggedListener = listenerPortFromTags(tags);
      const matchesTargetPort = wantedPorts.has(candidate.port);
      const matchesListenerTag = taggedListener !== null && wantedPorts.has(taggedListener);
      if (!matchesTargetPort && !matchesListenerTag) return false;
    }
  }

  // 7. Helpful brainproxy extras (source, method, color)
  if (settings.sources.length > 0 && !settings.sources.includes(row.source)) {
    return false;
  }
  if (settings.methods.length > 0 && !settings.methods.includes(row.method.toUpperCase())) {
    return false;
  }
  if (settings.colors.length > 0) {
    const rowColor = hl !== "none" ? hl : pwnfox;
    if (!rowColor || !settings.colors.includes(rowColor)) return false;
  }

  // 8. Search term
  if (settings.searchTerm.trim().length > 0) {
    const matcher =
      searchMatcher ??
      compileSearchMatcher(settings.searchTerm, {
        regex: settings.searchRegex,
        caseSensitive: settings.searchCaseSensitive,
      });
    if (matcher.error) return false;
    const hit = matcher.test(rowSearchCorpus(candidate));
    if (settings.searchNegative ? hit : !hit) return false;
  }

  return true;
}

// ---------------- Bambda Script Runtime (ProxyHttpRequestResponse) ----------------

export function createProxyHttpRequestResponse(
  row: HistoryItem,
  deep?: TrafficDeepColumns,
  isInScope?: (url: string) => boolean,
) {
  const candidate = historyItemToCandidate(row, deep);
  const node = createSiteMapNode(candidate, isInScope);
  const baseRr = node.requestResponse();
  const tags = row.tags ?? [];
  const listenerPort = listenerPortFromTags(tags) ?? candidate.port;
  const pwnfox = pwnfoxColorFromTags(tags);

  const requestResponse = {
    ...baseRr,
    id: () => row.id,
    url: () => node.url(),
    source: () => node.source(),
    title: () => node.title(),
    tags: () => tags,
    time: () => row.time,
    durationMs: () => row.duration_ms ?? 0,
    listenerPort: () => listenerPort,
    pwnfoxColor: () => javaStr(pwnfox ?? ""),
    edited: () => Boolean(row.edited_by),
    hasError: () => Boolean(row.error),
    error: () => javaStr(row.error ?? ""),
  };

  return { requestResponse, node };
}

export interface CompiledTrafficScript {
  fn: ((row: HistoryItem, deep?: TrafficDeepColumns) => boolean) | null;
  error: string | null;
  transpiled: string;
}

export function compileTrafficHistoryScript(
  code: string,
  isInScope?: (url: string) => boolean,
): CompiledTrafficScript {
  const trimmed = code.trim();
  if (!trimmed) {
    return { fn: () => true, error: null, transpiled: "return true;" };
  }
  const transpiled = transpileBambdaToJs(trimmed);
  try {
    // eslint-disable-next-line no-new-func
    const runner = new Function(
      "requestResponse",
      "utilities",
      "node",
      "StatusCodeClass",
      "MimeType",
      "HighlightColor",
      "Pattern",
      "__bambdaEquals",
      `"use strict";\n${transpiled}`,
    ) as (
      requestResponse: ReturnType<typeof createProxyHttpRequestResponse>["requestResponse"],
      utilities: typeof BAMBDA_UTILITIES,
      node: ReturnType<typeof createProxyHttpRequestResponse>["node"],
      statusCodeClass: typeof StatusCodeClass,
      mimeType: typeof MimeType,
      highlightColor: typeof HighlightColor,
      pattern: typeof BambdaPattern,
      bambdaEquals: (a: unknown, b: unknown) => boolean,
    ) => unknown;

    const eq = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
    const fn = (row: HistoryItem, deep?: TrafficDeepColumns): boolean => {
      const { requestResponse, node } = createProxyHttpRequestResponse(row, deep, isInScope);
      return Boolean(
        runner(
          requestResponse,
          BAMBDA_UTILITIES,
          node,
          StatusCodeClass,
          MimeType,
          HighlightColor,
          BambdaPattern,
          eq,
        ),
      );
    };
    return { fn, error: null, transpiled };
  } catch (err) {
    return {
      fn: null,
      error: err instanceof Error ? err.message : "Script syntax error",
      transpiled,
    };
  }
}

export interface TrafficHistoryFilterEvalResult {
  matched: HistoryItem[];
  total: number;
  error: string | null;
  runtimeErrors: number;
}

export function evaluateTrafficHistoryRows(
  rows: readonly HistoryItem[],
  filter: TrafficHistoryFilter,
  deepById?: ReadonlyMap<number, TrafficDeepColumns>,
  isInScope?: (url: string) => boolean,
): TrafficHistoryFilterEvalResult {
  if (filter.mode === "script") {
    const compiled = compileTrafficHistoryScript(filter.script, isInScope);
    if (compiled.error || !compiled.fn) {
      return {
        matched: [],
        total: rows.length,
        error: compiled.error ?? "Failed to compile script",
        runtimeErrors: 0,
      };
    }
    const matched: HistoryItem[] = [];
    let runtimeErrors = 0;
    let firstRuntimeErr: string | null = null;
    for (const row of rows) {
      try {
        if (compiled.fn(row, deepById?.get(row.id))) {
          matched.push(row);
        }
      } catch (err) {
        runtimeErrors++;
        if (!firstRuntimeErr) {
          firstRuntimeErr = err instanceof Error ? err.message : String(err);
        }
      }
    }
    return {
      matched,
      total: rows.length,
      error: runtimeErrors > 0 && matched.length === 0 && firstRuntimeErr ? `Runtime error: ${firstRuntimeErr}` : null,
      runtimeErrors,
    };
  }

  const matcher = filter.settings.searchTerm.trim()
    ? compileSearchMatcher(filter.settings.searchTerm, {
        regex: filter.settings.searchRegex,
        caseSensitive: filter.settings.searchCaseSensitive,
      })
    : undefined;
  if (matcher?.error) {
    return {
      matched: [],
      total: rows.length,
      error: `Invalid regex: ${matcher.error}`,
      runtimeErrors: 0,
    };
  }

  const matched: HistoryItem[] = [];
  for (const row of rows) {
    if (evaluateTrafficSettingsRow(row, filter.settings, deepById?.get(row.id), matcher, isInScope)) {
      matched.push(row);
    }
  }
  return {
    matched,
    total: rows.length,
    error: null,
    runtimeErrors: 0,
  };
}

// ---------------- Summary & badge helpers ----------------

export function countActiveTrafficHistoryFilters(filter: TrafficHistoryFilter): number {
  if (filter.mode === "script") {
    const trimmed = filter.script.trim();
    return !trimmed || trimmed === "return true;" ? 0 : 1;
  }
  const s = filter.settings;
  let n = 0;
  if (s.onlyInScope) n++;
  if (s.hideWithoutResponses) n++;
  if (s.onlyParameterized) n++;
  if (
    !s.mimeHtml ||
    !s.mimeScript ||
    !s.mimeXml ||
    !s.mimeCss ||
    !s.mimeJson ||
    !s.mimeOtherText ||
    !s.mimeImages ||
    !s.mimeFlash ||
    !s.mimeOtherBinary
  ) {
    n++;
  }
  if (!s.status2xx || !s.status3xx || !s.status4xx || !s.status5xx) n++;
  if (s.searchTerm.trim()) n++;
  if (s.extShowOnlyEnabled && s.extShowOnly.trim()) n++;
  if (s.extHideEnabled && s.extHide.trim()) n++;
  if (s.onlyWithNotes) n++;
  if (s.onlyHighlighted) n++;
  if (s.listenerPort.trim()) n++;
  if (s.sources.length > 0) n++;
  if (s.methods.length > 0) n++;
  if (s.colors.length > 0) n++;
  return n;
}

export function summarizeTrafficHistoryFilter(filter: TrafficHistoryFilter): string {
  if (filter.mode === "script") {
    if (filter.activeScriptName) {
      return `Script mode — "${filter.activeScriptName}"`;
    }
    const firstLine = filter.script
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("//") && !l.startsWith("/*") && !l.startsWith("*"));
    const snippet = firstLine ? firstLine.slice(0, 88) + (firstLine.length > 88 ? "…" : "") : "Custom script";
    return `Script mode — ${snippet}`;
  }

  const s = filter.settings;
  const parts: string[] = [];

  if (s.onlyInScope) parts.push("In-scope only");
  if (s.hideWithoutResponses) parts.push("Hide without responses");
  if (s.onlyParameterized) parts.push("Parameterized only");

  const mimes: [boolean, string][] = [
    [s.mimeHtml, "HTML"],
    [s.mimeScript, "Script"],
    [s.mimeXml, "XML"],
    [s.mimeCss, "CSS"],
    [s.mimeJson, "JSON"],
    [s.mimeOtherText, "Other text"],
    [s.mimeImages, "Images"],
    [s.mimeFlash, "Flash"],
    [s.mimeOtherBinary, "Binary"],
  ];
  const hiddenMimes = mimes.filter(([on]) => !on).map(([, l]) => l);
  if (hiddenMimes.length === mimes.length) parts.push("No MIME types");
  else if (hiddenMimes.length > 0 && hiddenMimes.length <= 3) parts.push(`Hide ${hiddenMimes.join(", ")}`);
  else if (hiddenMimes.length > 3) parts.push(`MIME: ${mimes.filter(([on]) => on).map(([, l]) => l).join(", ")}`);

  const statuses: [boolean, string][] = [
    [s.status2xx, "2xx"],
    [s.status3xx, "3xx"],
    [s.status4xx, "4xx"],
    [s.status5xx, "5xx"],
  ];
  const onStatuses = statuses.filter(([on]) => on).map(([, l]) => l);
  if (onStatuses.length === 0) parts.push("No status codes");
  else if (onStatuses.length < 4) parts.push(`Status: ${onStatuses.join(", ")}`);

  if (s.extShowOnlyEnabled && s.extShowOnly.trim()) parts.push(`Show ext: ${s.extShowOnly.trim()}`);
  if (s.extHideEnabled && s.extHide.trim()) parts.push(`Hide ext: ${s.extHide.trim()}`);
  if (s.searchTerm.trim()) {
    const flags = [s.searchRegex ? "regex" : "", s.searchCaseSensitive ? "case" : "", s.searchNegative ? "NOT" : ""]
      .filter(Boolean)
      .join(",");
    parts.push(`Search "${s.searchTerm.trim()}"${flags ? ` (${flags})` : ""}`);
  }
  if (s.onlyWithNotes) parts.push("With notes");
  if (s.onlyHighlighted) parts.push("Highlighted");
  if (s.listenerPort.trim()) parts.push(`Port: ${s.listenerPort.trim()}`);
  if (s.sources.length > 0) parts.push(`Source: ${s.sources.join(", ")}`);
  if (s.methods.length > 0) parts.push(`Method: ${s.methods.join(", ")}`);
  if (s.colors.length > 0) parts.push(`Color: ${s.colors.join(", ")}`);

  return parts.length > 0 ? parts.join("; ") : "Showing all items";
}

// ---------------- Convert Settings -> Bambda Script ----------------

function quoteJs(s: string): string {
  return JSON.stringify(s);
}

export function convertTrafficSettingsToBambdaScript(settings: TrafficHistoryFilterSettings): string {
  const lines: string[] = [
    "// Converted from HTTP history Settings filter (Burp Bambda compatible)",
    "var req = requestResponse.request();",
  ];

  if (settings.onlyInScope) {
    lines.push("if (!req.isInScope()) return false;");
  }
  if (settings.hideWithoutResponses) {
    lines.push("if (!requestResponse.hasResponse()) return false;");
  }
  if (settings.onlyParameterized) {
    lines.push("if (!req.hasParameters()) return false;");
  }

  const allStatusesOn = settings.status2xx && settings.status3xx && settings.status4xx && settings.status5xx;
  if (!allStatusesOn) {
    const classes: string[] = [];
    if (settings.status2xx) classes.push("StatusCodeClass.CLASS_2XX_SUCCESS");
    if (settings.status3xx) classes.push("StatusCodeClass.CLASS_3XX_REDIRECTION");
    if (settings.status4xx) classes.push("StatusCodeClass.CLASS_4XX_CLIENT_ERRORS");
    if (settings.status5xx) classes.push("StatusCodeClass.CLASS_5XX_SERVER_ERRORS");
    if (classes.length === 0) {
      lines.push("return false;");
    } else {
      const checks = classes.map((c) => `requestResponse.response().isStatusCodeClass(${c})`).join(" || ");
      lines.push(`if (requestResponse.hasResponse() && !(${checks})) return false;`);
    }
  }

  const allMimesOn =
    settings.mimeHtml &&
    settings.mimeScript &&
    settings.mimeXml &&
    settings.mimeCss &&
    settings.mimeJson &&
    settings.mimeOtherText &&
    settings.mimeImages &&
    settings.mimeFlash &&
    settings.mimeOtherBinary;
  if (!allMimesOn) {
    const allowed: string[] = [];
    if (settings.mimeHtml) allowed.push("MimeType.HTML");
    if (settings.mimeScript) allowed.push("MimeType.SCRIPT");
    if (settings.mimeXml) allowed.push("MimeType.XML");
    if (settings.mimeCss) allowed.push("MimeType.CSS");
    if (settings.mimeJson) allowed.push("MimeType.JSON");
    if (settings.mimeOtherText) allowed.push("MimeType.PLAIN_TEXT");
    if (settings.mimeImages) allowed.push("MimeType.IMAGE_UNKNOWN");
    if (settings.mimeOtherBinary) allowed.push("MimeType.APPLICATION_UNKNOWN");
    if (allowed.length === 0 && !settings.mimeFlash) {
      lines.push("return false;");
    } else {
      lines.push("if (requestResponse.hasResponse()) {");
      lines.push("  var mime = String(requestResponse.response().statedMimeType());");
      lines.push(`  if (![${allowed.join(", ")}].includes(mime)) return false;`);
      lines.push("}");
    }
  }

  if (settings.extShowOnlyEnabled && settings.extShowOnly.trim()) {
    const exts = [...parseExtensionList(settings.extShowOnly)];
    if (exts.length > 0) {
      lines.push(`if (![${exts.map(quoteJs).join(", ")}].includes(String(req.fileExtension()).toLowerCase())) return false;`);
    }
  }
  if (settings.extHideEnabled && settings.extHide.trim()) {
    const exts = [...parseExtensionList(settings.extHide)];
    if (exts.length > 0) {
      lines.push(`if ([${exts.map(quoteJs).join(", ")}].includes(String(req.fileExtension()).toLowerCase())) return false;`);
    }
  }

  if (settings.onlyWithNotes) {
    lines.push("if (!requestResponse.annotations().hasNotes()) return false;");
  }
  if (settings.onlyHighlighted) {
    lines.push("if (!requestResponse.annotations().hasHighlightColor() && !requestResponse.pwnfoxColor()) return false;");
  }

  if (settings.listenerPort.trim()) {
    const ports = [...parsePortFilter(settings.listenerPort)];
    if (ports.length > 0) {
      lines.push(
        `if (![${ports.join(", ")}].includes(requestResponse.listenerPort()) && ![${ports.join(", ")}].includes(req.port())) return false;`,
      );
    }
  }

  if (settings.sources.length > 0) {
    lines.push(`if (![${settings.sources.map(quoteJs).join(", ")}].includes(String(requestResponse.source()))) return false;`);
  }
  if (settings.methods.length > 0) {
    lines.push(`if (![${settings.methods.map(quoteJs).join(", ")}].includes(String(req.method()).toUpperCase())) return false;`);
  }
  if (settings.colors.length > 0) {
    lines.push(
      `var color = String(requestResponse.annotations().highlightColor()).toLowerCase();`,
      `if (color === "none") color = String(requestResponse.pwnfoxColor()).toLowerCase();`,
      `if (![${settings.colors.map(quoteJs).join(", ")}].includes(color)) return false;`,
    );
  }

  if (settings.searchTerm.trim()) {
    const term = settings.searchTerm;
    const caseSens = settings.searchCaseSensitive ? "true" : "false";
    const expr = settings.searchRegex
      ? `requestResponse.contains(Pattern.compile(${quoteJs(term)}${settings.searchCaseSensitive ? "" : ", Pattern.CASE_INSENSITIVE"}))`
      : `requestResponse.contains(${quoteJs(term)}, ${caseSens})`;
    lines.push(settings.searchNegative ? `if (${expr}) return false;` : `if (!${expr}) return false;`);
  }

  lines.push("return true;");
  return lines.join("\n") + "\n";
}

// ---------------- Built-in HTTP History Bambda Presets ----------------

export const BUILT_IN_TRAFFIC_SCRIPTS: SavedTrafficScript[] = [
  {
    id: "traffic-builtin-secrets",
    name: "Secrets & tokens in responses",
    description: "Finds JWTs, AWS/Stripe/Google keys, bearer tokens, or client secrets in responses.",
    builtIn: true,
    code: `// Matches responses containing likely JWTs, API keys, or secret tokens
if (!requestResponse.hasResponse()) return false;
String body = requestResponse.response().bodyToString();
Pattern secretRe = Pattern.compile("(eyJ[A-Za-z0-9_-]{10,}\\\\.[A-Za-z0-9_-]{10,}|AKIA[0-9A-Z]{16}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}|api[_-]?key\\"?\\\\s*[:=]\\\\s*\\"[A-Za-z0-9_\\\\-]{12,}|client_secret)", Pattern.CASE_INSENSITIVE);
return secretRe.matcher(body).find();
`,
  },
  {
    id: "traffic-builtin-api-graphql",
    name: "API & GraphQL traffic",
    description: "Shows JSON responses, /api/ paths, and GraphQL operations.",
    builtIn: true,
    code: `// Show JSON responses, /api/ endpoints, or GraphQL calls
var path = requestResponse.request().path().toLowerCase();
if (path.contains("/api/") || path.contains("graphql")) return true;
return requestResponse.hasResponse() && requestResponse.response().statedMimeType().equals(MimeType.JSON);
`,
  },
  {
    id: "traffic-builtin-auth-boundaries",
    name: "401 / 403 Auth boundaries",
    description: "Highlights unauthorized and forbidden responses worth checking for IDOR or access bypass.",
    builtIn: true,
    code: `// Show 401 Unauthorized and 403 Forbidden responses
if (!requestResponse.hasResponse()) return false;
int code = requestResponse.response().statusCode();
return code == 401 || code == 403;
`,
  },
  {
    id: "traffic-builtin-mutations",
    name: "State-changing requests (POST/PUT/PATCH/DELETE)",
    description: "Shows write operations for CSRF, authorization, and business-logic testing.",
    builtIn: true,
    code: `// Show POST, PUT, PATCH, DELETE requests
String m = requestResponse.request().method().toUpperCase();
return m.equals("POST") || m.equals("PUT") || m.equals("PATCH") || m.equals("DELETE");
`,
  },
  {
    id: "traffic-builtin-5xx",
    name: "5xx Server errors & debug traces",
    description: "Finds server errors and common stack-trace strings in responses.",
    builtIn: true,
    code: `// Show 5xx errors or responses containing exception/stack trace markers
if (!requestResponse.hasResponse()) return false;
if (requestResponse.response().isStatusCodeClass(StatusCodeClass.CLASS_5XX_SERVER_ERRORS)) return true;
return requestResponse.response().contains(Pattern.compile("(SQLSTATE|Traceback \\\\(most recent|NullPointerException|UnhandledPromiseRejection|SyntaxError:)", Pattern.CASE_INSENSITIVE));
`,
  },
  {
    id: "traffic-builtin-pwnfox",
    name: "PwnFox container traffic",
    description: "Shows only requests tagged from a PwnFox Firefox container tab.",
    builtIn: true,
    code: `// Show requests coming from any PwnFox Firefox container (blue, turquoise, green, etc.)
return Boolean(requestResponse.pwnfoxColor());
`,
  },
  {
    id: "traffic-builtin-annotated",
    name: "Annotated or highlighted items",
    description: "Shows requests that have notes, highlights, or PwnFox container colors.",
    builtIn: true,
    code: `// Show only items with notes or highlight colors
var ann = requestResponse.annotations();
return ann.hasNotes() || ann.hasHighlightColor() || Boolean(requestResponse.pwnfoxColor());
`,
  },
];
