// Core logic, state models, request modification, token extraction, Live Proxy Sync,
// filtering, bypass classification, and export helpers for Auth Analyzer.

import type { HistoryItem } from "../api.ts";
import { pwnfoxColor, pwnfoxColorFromTags } from "./pwnfox.ts";

export type AnalyzerState = "stopped" | "running-all" | "running-manual" | "paused";
export type BypassStatus = "SAME" | "SIMILAR" | "DIFFERENT" | "NA";
export type TokenMode = "autoExtract" | "staticValue" | "fromToString" | "promptForInput";
export type TokenLocation = "PATH" | "URL" | "BODY" | "COOKIE" | "JSON";
export type AutoExtractLocation = "COOKIE" | "HTML" | "JSON";
export type FromToExtractLocation = "ALL" | "HEADER" | "BODY" | "HTML" | "JSON";

export const ALL_TOKEN_LOCATIONS: TokenLocation[] = ["PATH", "URL", "BODY", "COOKIE", "JSON"];
export const DEFAULT_AUTO_EXTRACT_LOCATIONS: AutoExtractLocation[] = ["COOKIE", "HTML", "JSON"];
export const DEFAULT_FROM_TO_LOCATIONS: FromToExtractLocation[] = ["ALL", "HEADER", "BODY"];
export const INSERTION_POINT = "\u00a7";

export interface TokenConfig {
  id: string;
  name: string;
  mode: TokenMode;
  staticValue: string;
  grepFromString: string;
  grepToString: string;
  extractName: string;
  remove: boolean;
  addIfNotExists: boolean;
  urlEncoded: boolean;
  urlDecoded: boolean;
  caseSensitiveTokenName: boolean;
  aliases: string;
  tokenLocationSet: TokenLocation[];
  autoExtractLocationSet: AutoExtractLocation[];
  fromToExtractLocationSet: FromToExtractLocation[];
  currentValue: string | null;
  lastExtractedAt: string | null;
  sourceHistoryId: number | null;
}

export interface MatchAndReplaceRule {
  id: string;
  match: string;
  replace: string;
}

export interface AutoSyncRule {
  id: string;
  triggerHeaderName: string;
  triggerHeaderValue: string;
  sourceHeaderName: string;
  valueFilter: string;
  extractionRegex: string;
  targetTokenName: string;
  targetHost: string;
  currentValue: string;
  lastSyncedAt: string | null;
}

export interface AuthSession {
  id: string;
  name: string;
  running: boolean;
  color: string;
  headersToReplace: string;
  removeHeaders: boolean;
  headersToRemove: string;
  filterRequestsWithSameHeader: boolean;
  restrictToScope: boolean;
  scopeUrl: string;
  testCors: boolean;
  tokens: TokenConfig[];
  matchAndReplaceList: MatchAndReplaceRule[];
  autoSyncList: AutoSyncRule[];
  filteredCount: number;
}

export interface GlobalFilters {
  onlyInScope: boolean;
  onlyProxy: boolean;
  excludeFiletypes: boolean;
  excludeFiletypesList: string;
  excludeMethods: boolean;
  excludeMethodsList: string;
  excludeStatusCodes: boolean;
  excludeStatusCodesList: string;
  excludePaths: boolean;
  excludePathsList: string;
  excludeQueries: boolean;
  excludeQueriesList: string;
}

export interface FilterCounts {
  onlyInScope: number;
  onlyProxy: number;
  excludeFiletypes: number;
  excludeMethods: number;
  excludeStatusCodes: number;
  excludePaths: number;
  excludeQueries: number;
}

export interface AnalyzerSettings {
  autoSetParamStaticPatterns: string;
  autoSetParamDynamicPatterns: string;
  numberOfThreads: number;
  delayBetweenRequestsMs: number;
  onlyOneThreadIfPrompt: boolean;
  applyFilterOnManualRepeat: boolean;
  statusSameResponseCode: boolean;
  statusSimilarResponseCode: boolean;
  statusSimilarResponseLengthPct: number;
}

export interface TableFilterState {
  searchPattern: string;
  searchInPath: boolean;
  searchInRequest: boolean;
  searchInResponse: boolean;
  negativeSearch: boolean;
  onlyMarked: boolean;
  showDuplicates: boolean;
  showSame: boolean;
  showSimilar: boolean;
  showDifferent: boolean;
  showNA: boolean;
}

export interface ColumnVisibility {
  id: boolean;
  method: boolean;
  host: boolean;
  path: boolean;
  origCode: boolean;
  origLength: boolean;
  sessionCode: boolean;
  sessionLength: boolean;
  sessionDiff: boolean;
  sessionStatus: boolean;
  comment: boolean;
}

export interface SessionResponseResult {
  status: number | null;
  statusCode?: number | null;
  length: number | null;
  duration_ms: number | null;
  rawRequest: string;
  rawResponse: string;
  body: string;
  bypassStatus: BypassStatus;
  infoText?: string;
  error?: string;
}

export interface AuthRequestRow {
  id: number;
  historyId: number;
  method: string;
  host: string;
  path: string;
  url: string;
  endpoint: string;
  rawRequest: string;
  rawResponse: string;
  originalBody: string;
  originalStatus: number | null;
  originalLength: number | null;
  marked: boolean;
  comment: string;
  infoText?: string;
  responses: Record<string, SessionResponseResult>;
}

export interface TrafficCandidate {
  id: number;
  source: string;
  method: string;
  url: string;
  status: number | null;
  resp_body_length: number | null;
}

export const SESSION_PALETTE = [
  "#e06c75",
  "#61afef",
  "#e5c07b",
  "#98c379",
  "#c678dd",
  "#56b6c2",
];

export const PWNFOX_COLORS = [
  { name: "Red", value: "#e06c75" },
  { name: "Orange", value: "#d19a66" },
  { name: "Yellow", value: "#e5c07b" },
  { name: "Green", value: "#98c379" },
  { name: "Cyan", value: "#56b6c2" },
  { name: "Blue", value: "#61afef" },
  { name: "Magenta", value: "#c678dd" },
  { name: "Pink", value: "#ff79c6" },
];

export const DEFAULT_FILTERS: GlobalFilters = {
  onlyInScope: true,
  onlyProxy: true,
  excludeFiletypes: true,
  excludeFiletypesList: "js, gif, jpg, png, css, woff, woff2, ico, svg",
  excludeMethods: true,
  excludeMethodsList: "OPTIONS, TRACE",
  excludeStatusCodes: true,
  excludeStatusCodesList: "204, 304",
  excludePaths: false,
  excludePathsList: "",
  excludeQueries: false,
  excludeQueriesList: "",
};

export const EMPTY_FILTER_COUNTS: FilterCounts = {
  onlyInScope: 0,
  onlyProxy: 0,
  excludeFiletypes: 0,
  excludeMethods: 0,
  excludeStatusCodes: 0,
  excludePaths: 0,
  excludeQueries: 0,
};

export const DEFAULT_SETTINGS: AnalyzerSettings = {
  autoSetParamStaticPatterns: "token,code,user,mail,pass,key,csrf,xsrf",
  autoSetParamDynamicPatterns: "viewstate,eventvalidation,requestverificationtoken",
  numberOfThreads: 5,
  delayBetweenRequestsMs: 0,
  onlyOneThreadIfPrompt: true,
  applyFilterOnManualRepeat: false,
  statusSameResponseCode: true,
  statusSimilarResponseCode: true,
  statusSimilarResponseLengthPct: 5,
};

export const DEFAULT_TABLE_FILTER: TableFilterState = {
  searchPattern: "",
  searchInPath: true,
  searchInRequest: false,
  searchInResponse: false,
  negativeSearch: false,
  onlyMarked: false,
  showDuplicates: true,
  showSame: true,
  showSimilar: true,
  showDifferent: true,
  showNA: true,
};

export const DEFAULT_COLUMN_VISIBILITY: ColumnVisibility = {
  id: true,
  method: true,
  host: true,
  path: true,
  origCode: true,
  origLength: true,
  sessionCode: true,
  sessionLength: true,
  sessionDiff: false,
  sessionStatus: true,
  comment: true,
};

export function createEmptyToken(name = ""): TokenConfig {
  return {
    id: `tok-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    mode: "autoExtract",
    staticValue: "",
    grepFromString: "",
    grepToString: "",
    extractName: name,
    remove: false,
    addIfNotExists: false,
    urlEncoded: true,
    urlDecoded: false,
    caseSensitiveTokenName: true,
    aliases: "",
    tokenLocationSet: [...ALL_TOKEN_LOCATIONS],
    autoExtractLocationSet: [...DEFAULT_AUTO_EXTRACT_LOCATIONS],
    fromToExtractLocationSet: [...DEFAULT_FROM_TO_LOCATIONS],
    currentValue: null,
    lastExtractedAt: null,
    sourceHistoryId: null,
  };
}

export function createEmptySession(name: string, idx = 0, color?: string): AuthSession {
  return {
    id: `sess-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    running: true,
    color: color || SESSION_PALETTE[idx % SESSION_PALETTE.length],
    headersToReplace: "",
    removeHeaders: false,
    headersToRemove: "",
    filterRequestsWithSameHeader: false,
    restrictToScope: false,
    scopeUrl: "",
    testCors: false,
    tokens: [],
    matchAndReplaceList: [],
    autoSyncList: [],
    filteredCount: 0,
  };
}

export const DEFAULT_SESSIONS: AuthSession[] = [
  {
    id: "admin",
    name: "admin",
    running: true,
    color: SESSION_PALETTE[0],
    headersToReplace: "Cookie: session=admin-token",
    removeHeaders: false,
    headersToRemove: "",
    filterRequestsWithSameHeader: false,
    restrictToScope: false,
    scopeUrl: "",
    testCors: false,
    tokens: [],
    matchAndReplaceList: [],
    autoSyncList: [],
    filteredCount: 0,
  },
  {
    id: "user",
    name: "user",
    running: true,
    color: SESSION_PALETTE[1],
    headersToReplace: "",
    removeHeaders: false,
    headersToRemove: "",
    filterRequestsWithSameHeader: false,
    restrictToScope: false,
    scopeUrl: "",
    testCors: false,
    tokens: [],
    matchAndReplaceList: [],
    autoSyncList: [
      {
        id: "sync-1",
        triggerHeaderName: "X-PwnFox-Color",
        triggerHeaderValue: "blue",
        sourceHeaderName: "Cookie",
        valueFilter: "",
        extractionRegex: "session=([^;]+)",
        targetTokenName: "session",
        targetHost: "",
        currentValue: "",
        lastSyncedAt: null,
      },
    ],
    filteredCount: 0,
  },
  {
    id: "guest",
    name: "unauthenticated",
    running: true,
    color: SESSION_PALETTE[2],
    headersToReplace: "",
    removeHeaders: true,
    headersToRemove: "Authorization\nCookie",
    filterRequestsWithSameHeader: false,
    restrictToScope: false,
    scopeUrl: "",
    testCors: false,
    tokens: [],
    matchAndReplaceList: [],
    autoSyncList: [],
    filteredCount: 0,
  },
];

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeAutoSync(raw: any, idx: number): AutoSyncRule {
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `sync-${idx}-${Date.now()}`,
    triggerHeaderName: typeof raw?.triggerHeaderName === "string" ? raw.triggerHeaderName : "",
    triggerHeaderValue: typeof raw?.triggerHeaderValue === "string" ? raw.triggerHeaderValue : "",
    sourceHeaderName: typeof raw?.sourceHeaderName === "string" ? raw.sourceHeaderName : "",
    valueFilter: typeof raw?.valueFilter === "string" ? raw.valueFilter : "",
    extractionRegex: typeof raw?.extractionRegex === "string" ? raw.extractionRegex : "",
    targetTokenName: typeof raw?.targetTokenName === "string" ? raw.targetTokenName : "",
    targetHost: typeof raw?.targetHost === "string" ? raw.targetHost : "",
    currentValue: typeof raw?.currentValue === "string" ? raw.currentValue : "",
    lastSyncedAt: typeof raw?.lastSyncedAt === "string" ? raw.lastSyncedAt : null,
  };
}

export function normalizeToken(raw: any, idx: number): TokenConfig {
  let mode: TokenMode = "autoExtract";
  if (raw?.mode === "staticValue" || raw?.staticValue === true) mode = "staticValue";
  else if (raw?.mode === "fromToString" || raw?.fromToString === true) mode = "fromToString";
  else if (raw?.mode === "promptForInput" || raw?.promptForInput === true) mode = "promptForInput";
  else if (raw?.mode === "autoExtract" || raw?.autoExtract === true) mode = "autoExtract";

  const staticVal =
    mode === "staticValue"
      ? typeof raw?.staticValue === "string"
        ? raw.staticValue
        : typeof raw?.value === "string"
          ? raw.value
          : ""
      : "";

  const name = typeof raw?.name === "string" ? raw.name : `param_${idx + 1}`;
  const locArr = Array.isArray(raw?.tokenLocationSet) ? raw.tokenLocationSet.filter((x: unknown) => ALL_TOKEN_LOCATIONS.includes(x as TokenLocation)) : [];
  const autoArr = Array.isArray(raw?.autoExtractLocationSet)
    ? raw.autoExtractLocationSet.filter((x: unknown) => DEFAULT_AUTO_EXTRACT_LOCATIONS.includes(x as AutoExtractLocation))
    : [];
  const fromToArr = Array.isArray(raw?.fromToExtractLocationSet)
    ? raw.fromToExtractLocationSet.filter((x: unknown) => ["ALL", "HEADER", "BODY", "HTML", "JSON"].includes(String(x)))
    : [];

  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `tok-${idx}-${Date.now()}`,
    name,
    mode,
    staticValue: staticVal,
    grepFromString: typeof raw?.grepFromString === "string" ? raw.grepFromString : "",
    grepToString: typeof raw?.grepToString === "string" ? raw.grepToString : "",
    extractName: typeof raw?.extractName === "string" && raw.extractName ? raw.extractName : name,
    remove: Boolean(raw?.remove),
    addIfNotExists: Boolean(raw?.addIfNotExists),
    urlEncoded: typeof raw?.urlEncoded === "boolean" ? raw.urlEncoded : true,
    urlDecoded: Boolean(raw?.urlDecoded),
    caseSensitiveTokenName: typeof raw?.caseSensitiveTokenName === "boolean" ? raw.caseSensitiveTokenName : true,
    aliases: typeof raw?.aliases === "string" ? raw.aliases : "",
    tokenLocationSet: locArr.length > 0 ? locArr : [...ALL_TOKEN_LOCATIONS],
    autoExtractLocationSet: autoArr.length > 0 ? autoArr : [...DEFAULT_AUTO_EXTRACT_LOCATIONS],
    fromToExtractLocationSet: fromToArr.length > 0 ? fromToArr : [...DEFAULT_FROM_TO_LOCATIONS],
    currentValue: mode === "staticValue" ? staticVal : typeof raw?.currentValue === "string" ? raw.currentValue : null,
    lastExtractedAt: typeof raw?.lastExtractedAt === "string" ? raw.lastExtractedAt : null,
    sourceHistoryId: typeof raw?.sourceHistoryId === "number" ? raw.sourceHistoryId : null,
  };
}

export function normalizeSession(raw: any, idx: number): AuthSession {
  let headersToReplace = typeof raw?.headersToReplace === "string" ? raw.headersToReplace : "";
  if (!headersToReplace && Array.isArray(raw?.headers)) {
    headersToReplace = raw.headers
      .filter((h: any) => h && typeof h.name === "string" && h.name.trim())
      .map((h: any) => `${h.name.trim()}: ${typeof h.value === "string" ? h.value : ""}`)
      .join("\n");
  }
  const matchList: MatchAndReplaceRule[] = Array.isArray(raw?.matchAndReplaceList)
    ? raw.matchAndReplaceList
        .filter((m: any) => m && typeof m.match === "string" && typeof m.replace === "string")
        .map((m: any, i: number) => ({
          id: typeof m.id === "string" && m.id ? m.id : `mr-${i}-${Date.now()}`,
          match: m.match,
          replace: m.replace,
        }))
    : [];

  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `sess-${idx}-${Date.now()}`,
    name: typeof raw?.name === "string" && raw.name ? raw.name : `Session ${idx + 1}`,
    running: typeof raw?.running === "boolean" ? raw.running : typeof raw?.enabled === "boolean" ? raw.enabled : true,
    color: typeof raw?.color === "string" && raw.color ? raw.color : SESSION_PALETTE[idx % SESSION_PALETTE.length],
    headersToReplace,
    removeHeaders: Boolean(raw?.removeHeaders),
    headersToRemove: typeof raw?.headersToRemove === "string" ? raw.headersToRemove : "",
    filterRequestsWithSameHeader: Boolean(raw?.filterRequestsWithSameHeader),
    restrictToScope: Boolean(raw?.restrictToScope),
    scopeUrl: typeof raw?.scopeUrl === "string" ? raw.scopeUrl : "",
    testCors: Boolean(raw?.testCors),
    tokens: Array.isArray(raw?.tokens) ? raw.tokens.map(normalizeToken) : [],
    matchAndReplaceList: matchList,
    autoSyncList: Array.isArray(raw?.autoSyncList) ? raw.autoSyncList.map(normalizeAutoSync) : [],
    filteredCount: 0,
  };
}

export function normalizeFilters(raw: any): GlobalFilters {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_FILTERS };
  return {
    onlyInScope: typeof raw.onlyInScope === "boolean" ? raw.onlyInScope : DEFAULT_FILTERS.onlyInScope,
    onlyProxy: typeof raw.onlyProxy === "boolean" ? raw.onlyProxy : DEFAULT_FILTERS.onlyProxy,
    excludeFiletypes:
      typeof raw.excludeFiletypes === "boolean" ? raw.excludeFiletypes : DEFAULT_FILTERS.excludeFiletypes,
    excludeFiletypesList:
      typeof raw.excludeFiletypesList === "string"
        ? raw.excludeFiletypesList
        : typeof raw.excludeFiletypes === "string"
          ? raw.excludeFiletypes
          : DEFAULT_FILTERS.excludeFiletypesList,
    excludeMethods: typeof raw.excludeMethods === "boolean" ? raw.excludeMethods : DEFAULT_FILTERS.excludeMethods,
    excludeMethodsList:
      typeof raw.excludeMethodsList === "string"
        ? raw.excludeMethodsList
        : typeof raw.excludeMethods === "string"
          ? raw.excludeMethods
          : DEFAULT_FILTERS.excludeMethodsList,
    excludeStatusCodes:
      typeof raw.excludeStatusCodes === "boolean" ? raw.excludeStatusCodes : DEFAULT_FILTERS.excludeStatusCodes,
    excludeStatusCodesList:
      typeof raw.excludeStatusCodesList === "string"
        ? raw.excludeStatusCodesList
        : typeof raw.excludeStatusCodes === "string"
          ? raw.excludeStatusCodes
          : DEFAULT_FILTERS.excludeStatusCodesList,
    excludePaths: typeof raw.excludePaths === "boolean" ? raw.excludePaths : DEFAULT_FILTERS.excludePaths,
    excludePathsList:
      typeof raw.excludePathsList === "string"
        ? raw.excludePathsList
        : typeof raw.excludePaths === "string"
          ? raw.excludePaths
          : DEFAULT_FILTERS.excludePathsList,
    excludeQueries: typeof raw.excludeQueries === "boolean" ? raw.excludeQueries : DEFAULT_FILTERS.excludeQueries,
    excludeQueriesList:
      typeof raw.excludeQueriesList === "string" ? raw.excludeQueriesList : DEFAULT_FILTERS.excludeQueriesList,
  };
}

export function formatFromToDisplay(fromStr: string, toStr: string): string {
  return `from [${fromStr}] to [${toStr}]`;
}

export function parseFromToDisplay(text: string): { from: string; to: string } | null {
  const trimmed = text.trim();
  const marker = "] to [";
  if (!trimmed.startsWith("from [") || !trimmed.endsWith("]")) return null;
  const body = trimmed.slice("from [".length, -1);
  const splitIdx = body.indexOf(marker);
  if (splitIdx === -1) return null;
  const from = body.slice(0, splitIdx);
  const to = body.slice(splitIdx + marker.length);
  if (!from || from.includes("\n") || to.includes("\n")) return null;
  return { from, to };
}

export function parseCsvLiterals(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function urlMatchesScopeList(urlStr: string, entries: string[]): boolean {
  let host = "";
  let origin = "";
  try {
    const u = new URL(urlStr);
    host = u.hostname.toLowerCase();
    origin = u.origin.toLowerCase();
  } catch {
    return false;
  }
  return entries.some((entry) => {
    const trimmed = entry.trim().toLowerCase();
    if (!trimmed) return false;
    if (trimmed === "*" || trimmed === "all") return true;
    const clean = trimmed.replace(/^https?:\/\//, "").replace(/\/.*$/, "").split(":")[0];
    if (origin === trimmed || host === clean) return true;
    if (clean.startsWith("*.")) {
      const suffix = clean.slice(1);
      return host.endsWith(suffix) || host === clean.slice(2);
    }
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return urlStr.toLowerCase().startsWith(trimmed);
    }
    return host === clean || host.endsWith(`.${clean}`);
  });
}

export function urlMatchesEngagementScope(
  urlStr: string,
  scopeEntries: string[],
  excludeEntries: string[] = [],
): boolean {
  if (excludeEntries && excludeEntries.length > 0 && urlMatchesScopeList(urlStr, excludeEntries)) {
    return false;
  }
  if (!scopeEntries || scopeEntries.length === 0) return true;
  try {
    new URL(urlStr);
  } catch {
    return true;
  }
  return urlMatchesScopeList(urlStr, scopeEntries);
}

export function evaluateGlobalFilters(
  candidate: TrafficCandidate,
  filters: GlobalFilters,
  scopeEntries: string[],
  excludeEntries: string[] = [],
  isInScope?: (url: string) => boolean,
): keyof FilterCounts | null {
  if (filters.onlyInScope) {
    if (isInScope) {
      if (!isInScope(candidate.url)) return "onlyInScope";
    } else if (scopeEntries.length > 0 || excludeEntries.length > 0) {
      if (!urlMatchesEngagementScope(candidate.url, scopeEntries, excludeEntries)) {
        return "onlyInScope";
      }
    }
  }
  if (filters.onlyProxy) {
    const src = (candidate.source || "").toLowerCase();
    if (src && src !== "proxy") {
      return "onlyProxy";
    }
  }
  let parsed: URL | null = null;
  try {
    parsed = new URL(candidate.url);
  } catch {
    parsed = null;
  }
  const pathname = parsed ? parsed.pathname : candidate.url.split("?")[0];
  const search = parsed ? parsed.search.replace(/^\?/, "") : candidate.url.includes("?") ? candidate.url.split("?")[1] : "";

  if (filters.excludeFiletypes) {
    const exts = parseCsvLiterals(filters.excludeFiletypesList).map((s) => s.toLowerCase().replace(/^\./, ""));
    const lowerPath = pathname.toLowerCase();
    if (exts.some((ext) => lowerPath.endsWith(`.${ext}`))) {
      return "excludeFiletypes";
    }
  }
  if (filters.excludeMethods) {
    const methods = parseCsvLiterals(filters.excludeMethodsList).map((s) => s.toUpperCase());
    if (methods.includes((candidate.method || "").toUpperCase())) {
      return "excludeMethods";
    }
  }
  if (filters.excludeStatusCodes && candidate.status != null) {
    const codes = parseCsvLiterals(filters.excludeStatusCodesList).map((s) => Number(s)).filter(Number.isFinite);
    if (codes.includes(candidate.status)) {
      return "excludeStatusCodes";
    }
  }
  if (filters.excludePaths) {
    const literals = parseCsvLiterals(filters.excludePathsList).map((s) => s.toLowerCase());
    const fullPath = (pathname + (search ? `?${search}` : "")).toLowerCase();
    if (literals.some((lit) => fullPath.includes(lit))) {
      return "excludePaths";
    }
  }
  if (filters.excludeQueries && search) {
    const literals = parseCsvLiterals(filters.excludeQueriesList).map((s) => s.toLowerCase());
    const lowerQuery = search.toLowerCase();
    if (literals.some((lit) => lowerQuery.includes(lit))) {
      return "excludeQueries";
    }
  }
  return null;
}

export function sessionScopeMatches(requestUrl: string, session: AuthSession): boolean {
  if (!session.restrictToScope) return true;
  if (!session.scopeUrl.trim()) return false;
  try {
    const req = new URL(requestUrl);
    const scope = new URL(session.scopeUrl.trim());
    if (req.host.toLowerCase() !== scope.host.toLowerCase() || req.protocol !== scope.protocol) {
      return false;
    }
    if (!scope.pathname || scope.pathname === "/") return true;
    return req.pathname === scope.pathname || req.pathname.startsWith(scope.pathname.endsWith("/") ? scope.pathname : `${scope.pathname}/`);
  } catch {
    return false;
  }
}

export function splitRawHttp(raw: string): { eol: string; requestLine: string; headers: string[]; body: string } {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const norm = raw.replace(/\r\n/g, "\n");
  const sep = norm.indexOf("\n\n");
  const head = sep >= 0 ? norm.slice(0, sep) : norm;
  const body = sep >= 0 ? norm.slice(sep + 2) : "";
  const lines = head.split("\n");
  const requestLine = lines[0] ?? "";
  const headers = lines.slice(1).filter((l) => l.length > 0);
  return { eol, requestLine, headers, body };
}

export function joinRawHttp(eol: string, requestLine: string, headers: string[], body: string): string {
  const headLines = [requestLine, ...headers].join(eol);
  return `${headLines}${eol}${eol}${body}`;
}

function normalizeHeaderKeyValue(line: string): [string, string] | null {
  const colon = line.indexOf(":");
  if (colon <= 0) return null;
  return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
}

export function hasSameHeaderAsSession(rawRequest: string, session: AuthSession): boolean {
  const { headers } = splitRawHttp(rawRequest);
  const resolvedLines = session.headersToReplace
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((rawLine) => {
      let line = rawLine;
      for (const token of session.tokens) {
        const marker = `${INSERTION_POINT}${token.name}${INSERTION_POINT}`;
        const altMarker = `__${token.name}__`;
        if (line.includes(marker) || line.includes(altMarker)) {
          const val = getEffectiveTokenValue(token, undefined, { forHeader: true });
          if (val !== null) line = line.split(marker).join(val).split(altMarker).join(val);
        }
      }
      for (const sync of session.autoSyncList) {
        const name = normalizeHeaderNameInput(sync.targetTokenName);
        if (!name || !sync.currentValue?.trim()) continue;
        const marker = `${INSERTION_POINT}${name}${INSERTION_POINT}`;
        const altMarker = `__${name}__`;
        if (line.includes(marker) || line.includes(altMarker)) {
          line = line.split(marker).join(sync.currentValue.trim()).split(altMarker).join(sync.currentValue.trim());
        }
      }
      return line;
    });
  if (resolvedLines.length === 0) return false;

  const reqPairs = new Set<string>();
  for (const h of headers) {
    const kv = normalizeHeaderKeyValue(h);
    if (kv) reqPairs.add(`${kv[0]}:${kv[1]}`);
    else reqPairs.add(h.trim().toLowerCase());
  }
  return resolvedLines.every((h) => {
    const kv = normalizeHeaderKeyValue(h);
    return kv ? reqPairs.has(`${kv[0]}:${kv[1]}`) : reqPairs.has(h.trim().toLowerCase());
  });
}

export function isHostMatch(requestHost: string, targetHostConfig: string): boolean {
  if (!targetHostConfig || !targetHostConfig.trim()) return true;
  if (!requestHost || !requestHost.trim()) return false;
  const host = requestHost.trim().toLowerCase();
  const patterns = targetHostConfig.split(",");
  for (const rawPat of patterns) {
    const pattern = rawPat.trim().toLowerCase();
    if (!pattern) continue;
    if (host === pattern || host.includes(pattern)) return true;
    if (pattern.includes("*")) {
      const globRegex = "^" + pattern.split("*").map(escapeRegExp).join(".*") + "$";
      try {
        if (new RegExp(globRegex, "i").test(host)) return true;
      } catch {
        /* ignore invalid regex */
      }
    }
    try {
      if (new RegExp(pattern, "i").test(host)) return true;
    } catch {
      /* ignore invalid regex */
    }
  }
  return false;
}

export function isValueFilterMatch(sourceValue: string, valueFilterConfig: string): boolean {
  if (!valueFilterConfig || !valueFilterConfig.trim()) return true;
  if (!sourceValue) return false;
  const val = sourceValue.trim();
  const filter = valueFilterConfig.trim();
  const valLower = val.toLowerCase();
  const filterLower = filter.toLowerCase();
  if (valLower === filterLower || valLower.startsWith(filterLower) || valLower.includes(filterLower)) {
    return true;
  }
  try {
    return new RegExp(filter, "i").test(val);
  } catch {
    return false;
  }
}

const PWNFOX_TRIGGER_HEADERS = new Set([
  "x-pwnfox-color",
  "x-pwnfoxy-color",
  "x-pwnfox-container",
]);

export function normalizeHeaderNameInput(raw: string): string {
  return raw.trim().replace(/:+$/, "").trim();
}

export function isPwnFoxTriggerHeader(headerName: string): boolean {
  return PWNFOX_TRIGGER_HEADERS.has(normalizeHeaderNameInput(headerName).toLowerCase());
}

function pwnfoxColorsMatch(a: string, b: string): boolean {
  const aLow = a.trim().toLowerCase();
  const bLow = b.trim().toLowerCase();
  if (!aLow || !bLow) return false;
  if (aLow === bLow) return true;
  const aNorm = pwnfoxColor(aLow);
  const bNorm = pwnfoxColor(bLow);
  if (aNorm && bNorm) {
    if (aNorm === bNorm) return true;
    if ((aNorm === "cyan" && bNorm === "turquoise") || (aNorm === "turquoise" && bNorm === "cyan")) return true;
    if ((aNorm === "gray" && bNorm === "grey") || (aNorm === "grey" && bNorm === "gray")) return true;
    if ((aNorm === "purple" && bNorm === "magenta") || (aNorm === "magenta" && bNorm === "purple")) return true;
  }
  return false;
}

export interface LiveSyncUpdate {
  sessionId: string;
  sessionName: string;
  ruleId: string;
  targetToken: string;
  value: string;
  syncedAt: string;
}

/** Fast pre-filter before fetching full request bodies from history during Live Proxy Sync polling. */
export function canCandidateMatchAnySyncRule(
  item: { source?: string; url: string; tags?: string[] },
  sessions: AuthSession[],
): boolean {
  if (item.source && item.source.toLowerCase() !== "proxy") return false;
  let host = "";
  try {
    host = new URL(item.url).hostname;
  } catch {
    host = "";
  }
  const tagColor = pwnfoxColorFromTags(item.tags);
  for (const session of sessions) {
    for (const rule of session.autoSyncList ?? []) {
      const srcName = normalizeHeaderNameInput(rule.sourceHeaderName);
      const targetName = normalizeHeaderNameInput(rule.targetTokenName);
      if (!srcName || !targetName) continue;
      if (!isHostMatch(host, rule.targetHost)) continue;
      const trigName = normalizeHeaderNameInput(rule.triggerHeaderName);
      const trigVal = rule.triggerHeaderValue.trim();
      if (trigName && isPwnFoxTriggerHeader(trigName) && tagColor && trigVal && !pwnfoxColorsMatch(tagColor, trigVal)) {
        continue;
      }
      return true;
    }
  }
  return false;
}

/** Applies Live Proxy Sync updates onto current sessions via functional state update without clobbering concurrent edits. */
export function applyLiveSyncUpdates(sessions: AuthSession[], updates: LiveSyncUpdate[]): AuthSession[] {
  if (updates.length === 0) return sessions;
  const byKey = new Map<string, LiveSyncUpdate>();
  for (const u of updates) byKey.set(`${u.sessionId}:${u.ruleId}`, u);
  let anyChanged = false;
  const next = sessions.map((s) => {
    let sessChanged = false;
    const nextList = s.autoSyncList.map((r) => {
      const upd = byKey.get(`${s.id}:${r.id}`);
      if (!upd || upd.value === r.currentValue) return r;
      sessChanged = true;
      anyChanged = true;
      return { ...r, currentValue: upd.value, lastSyncedAt: upd.syncedAt };
    });
    return sessChanged ? { ...s, autoSyncList: nextList } : s;
  });
  return anyChanged ? next : sessions;
}

export function extractLiveProxySyncFromRequest(
  rawRequest: string,
  requestUrl: string,
  sessions: AuthSession[],
  nowStr = new Date().toLocaleTimeString(),
  tags?: string[],
): { sessions: AuthSession[]; updates: LiveSyncUpdate[]; matchedRules: Array<{ sessionId: string; ruleId: string }> } {
  const { headers } = splitRawHttp(rawRequest);
  let host = "";
  try {
    host = new URL(requestUrl).hostname;
  } catch {
    const hostLine = headers.find((h) => h.toLowerCase().startsWith("host:"));
    if (hostLine) host = hostLine.slice(5).trim().split(":")[0].trim();
  }
  const tagPwnfoxColor = pwnfoxColorFromTags(tags);

  const updates: LiveSyncUpdate[] = [];
  const matchedRules: Array<{ sessionId: string; ruleId: string }> = [];
  const nextSessions = sessions.map((session) => {
    if (!session.autoSyncList || session.autoSyncList.length === 0) return session;
    let changed = false;
    const nextSyncList = session.autoSyncList.map((rule) => {
      const srcName = normalizeHeaderNameInput(rule.sourceHeaderName);
      const targetName = normalizeHeaderNameInput(rule.targetTokenName);
      if (!srcName || !targetName) return rule;
      if (!isHostMatch(host, rule.targetHost)) return rule;

      const trigName = normalizeHeaderNameInput(rule.triggerHeaderName);
      const trigVal = rule.triggerHeaderValue.trim();

      let triggerMatched = false;
      if (!trigName) {
        // Optional blank trigger header: match any request on targetHost
        triggerMatched = true;
      } else {
        const trigPrefix = `${trigName.toLowerCase()}:`;
        const isPwnFox = isPwnFoxTriggerHeader(trigName);
        triggerMatched = headers.some((h) => {
          if (!h.toLowerCase().startsWith(trigPrefix)) return false;
          const val = h.slice(h.indexOf(":") + 1).trim();
          if (!trigVal) return true;
          return isPwnFox ? pwnfoxColorsMatch(val, trigVal) : val.toLowerCase() === trigVal.toLowerCase();
        });
        // Proxy strips X-PwnFox-Color by default and stores `pwnfox:<color>` in history tags
        if (!triggerMatched && isPwnFox && tagPwnfoxColor) {
          triggerMatched = !trigVal || pwnfoxColorsMatch(tagPwnfoxColor, trigVal);
        }
      }
      if (!triggerMatched) return rule;

      const srcLower = srcName.toLowerCase();
      const srcPrefix = `${srcLower}:`;
      const matchingSrcHeaders = headers.filter((h) => h.toLowerCase().startsWith(srcPrefix));
      if (matchingSrcHeaders.length === 0) return rule;
      const sourceValue =
        srcLower === "cookie"
          ? matchingSrcHeaders.map((h) => h.slice(h.indexOf(":") + 1).trim()).filter(Boolean).join("; ")
          : matchingSrcHeaders[0].slice(matchingSrcHeaders[0].indexOf(":") + 1).trim();
      if (!sourceValue) return rule;
      if (!isValueFilterMatch(sourceValue, rule.valueFilter)) return rule;

      let extractedValue: string | null = null;
      const targetTokenLower = targetName.toLowerCase();
      if (rule.extractionRegex.trim()) {
        try {
          const m = new RegExp(rule.extractionRegex).exec(sourceValue);
          if (m) {
            extractedValue = m[1] !== undefined ? m[1] : m[0];
          }
        } catch {
          /* ignore invalid regex */
        }
      } else if (srcLower === "cookie" && targetTokenLower !== "cookie") {
        // Smart Cookie Parser: extract a single named cookie (e.g. ring-session, ssid, org, xsrf_token)
        const cookies = sourceValue.split(";");
        for (const c of cookies) {
          const eq = c.indexOf("=");
          if (eq !== -1) {
            const cName = c.slice(0, eq).trim();
            const cVal = c.slice(eq + 1).trim();
            if (cName.toLowerCase() === targetTokenLower) {
              extractedValue = cVal;
              break;
            }
          }
        }
      } else {
        // Whole-header extraction (e.g. Authorization -> Authorization, Cookie -> Cookie, X-CSRF-Token -> X-CSRF-Token)
        extractedValue = sourceValue;
      }

      if (extractedValue !== null) {
        matchedRules.push({ sessionId: session.id, ruleId: rule.id });
        if (extractedValue !== rule.currentValue) {
          changed = true;
          updates.push({
            sessionId: session.id,
            sessionName: session.name,
            ruleId: rule.id,
            targetToken: targetName,
            value: extractedValue,
            syncedAt: nowStr,
          });
          return { ...rule, currentValue: extractedValue, lastSyncedAt: nowStr };
        }
      }
      return rule;
    });

    return changed ? { ...session, autoSyncList: nextSyncList } : session;
  });

  return { sessions: nextSessions, updates, matchedRules };
}

function getEffectiveTokenValue(
  token: TokenConfig,
  overrideValue?: string,
  options?: { forHeader?: boolean },
): string | null {
  const rawVal = overrideValue !== undefined ? overrideValue : token.mode === "staticValue" ? token.staticValue : token.currentValue;
  if (rawVal == null) return null;
  let val = rawVal;
  if (token.urlDecoded) {
    try {
      val = decodeURIComponent(val);
    } catch {
      /* keep raw */
    }
  }
  if (token.urlEncoded && !options?.forHeader) {
    try {
      val = encodeURIComponent(val);
    } catch {
      /* keep raw */
    }
  }
  return val;
}

function tokenNameMatches(paramName: string, token: TokenConfig): boolean {
  const names = [token.name];
  if (token.aliases.trim()) {
    for (const a of token.aliases.split(",")) {
      const t = a.trim();
      if (t) names.push(t);
    }
  }
  for (const candidate of names) {
    if (candidate === paramName) return true;
    try {
      if (encodeURIComponent(candidate) === paramName) return true;
    } catch {
      /* ignore */
    }
    if (!token.caseSensitiveTokenName && candidate.toLowerCase() === paramName.toLowerCase()) return true;
  }
  return false;
}

function applyJsonTokenModification(body: string, token: TokenConfig, val: string | null): { body: string; matched: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { body, matched: false };
  }
  let matched = false;

  const coerceJsonVal = (v: string): unknown => {
    const lower = v.toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
    if (lower === "null") return null;
    if (/^-?\d+$/.test(v)) return Number.parseInt(v, 10);
    return v;
  };

  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        const v = obj[key];
        if (v !== null && typeof v === "object") {
          walk(v);
        } else if (tokenNameMatches(key, token)) {
          matched = true;
          if (token.remove) {
            delete obj[key];
          } else if (val !== null) {
            obj[key] = coerceJsonVal(val);
          }
        }
      }
    }
  };

  walk(parsed);
  if (!matched && token.addIfNotExists && val !== null && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    (parsed as Record<string, unknown>)[token.name] = coerceJsonVal(val);
    matched = true;
  }
  return matched ? { body: JSON.stringify(parsed), matched: true } : { body, matched: false };
}

function updateQueryOrFormString(str: string, token: TokenConfig, val: string | null, isAddTarget: boolean): { text: string; matched: boolean } {
  if (!str && !(isAddTarget && token.addIfNotExists && val !== null && !token.remove)) {
    return { text: str, matched: false };
  }
  const parts = str ? str.split("&") : [];
  let matched = false;
  const out: string[] = [];

  for (const part of parts) {
    const eq = part.indexOf("=");
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey.replace(/\+/g, " "));
    } catch {
      /* keep raw */
    }
    if (token.name === "*" && token.mode === "staticValue" && val !== null && !token.remove) {
      matched = true;
      out.push(`${rawKey}=${val}`);
    } else if (tokenNameMatches(rawKey, token) || tokenNameMatches(decodedKey, token)) {
      matched = true;
      if (!token.remove && val !== null) {
        out.push(`${rawKey}=${val}`);
      }
    } else {
      out.push(part);
    }
  }

  if (!matched && isAddTarget && token.addIfNotExists && !token.remove && val !== null) {
    let encodedKey = token.name;
    try {
      encodedKey = encodeURIComponent(token.name);
    } catch {
      /* keep raw */
    }
    out.push(`${encodedKey}=${val}`);
    matched = true;
  }
  return { text: out.join("&"), matched };
}

function applyPathToken(requestLine: string, token: TokenConfig, val: string): string {
  const m = /^(\S+\s+)(\S+)(\s+HTTP\/\S+)?$/.exec(requestLine);
  if (!m) return requestLine;
  const [, methodSp, target, ver = " HTTP/1.1"] = m;
  const qIdx = target.indexOf("?");
  let pathPart = qIdx >= 0 ? target.slice(0, qIdx) : target;
  const queryPart = qIdx >= 0 ? target.slice(qIdx) : "";

  const flags = token.caseSensitiveTokenName ? "g" : "gi";
  // Matrix /path/name/val style
  const segRegex = new RegExp(`(\/${escapeRegExp(token.name)}\/)([^/;\\s]+)`, flags);
  pathPart = pathPart.replace(segRegex, `$1${val}`);
  // Semicolon ;name=val style
  const semiRegex = new RegExp(`(;${escapeRegExp(token.name)}=)([^;\\s]+)`, flags);
  pathPart = pathPart.replace(semiRegex, `$1${val}`);

  return `${methodSp}${pathPart}${queryPart}${ver}`;
}

export function modifyRequestForSession(
  rawRequest: string,
  requestUrl: string,
  session: AuthSession,
  promptOverrides: Record<string, string> = {},
): string {
  // 1. Apply session Match and Replace rules (string literals across whole request)
  let working = rawRequest;
  for (const rule of session.matchAndReplaceList) {
    if (rule.match) {
      working = working.split(rule.match).join(rule.replace);
    }
  }

  const parsed = splitRawHttp(working);
  const eol = parsed.eol;
  let requestLine = parsed.requestLine;
  let headers = [...parsed.headers];
  let body = parsed.body;

  // Prepare temporary tokens for Live Proxy Sync targets alongside configured tokens
  let reqHost = "";
  try {
    reqHost = new URL(requestUrl).hostname;
  } catch {
    /* ignore */
  }
  const syncTokens: Array<{ token: TokenConfig; autoInjectHeader: boolean; autoInjectCookie: boolean }> = [];
  for (const sync of session.autoSyncList) {
    const targetName = normalizeHeaderNameInput(sync.targetTokenName);
    const srcName = normalizeHeaderNameInput(sync.sourceHeaderName);
    if (!sync.currentValue?.trim() || !targetName) continue;
    if (!isHostMatch(reqHost, sync.targetHost)) continue;
    const isCookieSubKey = srcName.toLowerCase() === "cookie" && targetName.toLowerCase() !== "cookie";
    const referencedInHeaders =
      session.headersToReplace.includes(`${INSERTION_POINT}${targetName}${INSERTION_POINT}`) ||
      session.headersToReplace.includes(`__${targetName}__`);
    syncTokens.push({
      token: {
        ...createEmptyToken(targetName),
        mode: "staticValue",
        staticValue: sync.currentValue.trim(),
        currentValue: sync.currentValue.trim(),
        urlEncoded: false,
        caseSensitiveTokenName: false,
        addIfNotExists: false,
      },
      autoInjectHeader: !isCookieSubKey && !referencedInHeaders,
      autoInjectCookie: isCookieSubKey && !referencedInHeaders,
    });
  }

  const allTokenEntries: Array<{ token: TokenConfig; autoInjectHeader: boolean; autoInjectCookie: boolean }> = [
    ...session.tokens.map((token) => ({ token, autoInjectHeader: false, autoInjectCookie: false })),
    ...syncTokens,
  ];
  const allTokens = allTokenEntries.map((e) => e.token);

  // 2. Apply Token / Parameter modifications across PATH, URL, COOKIE, BODY, JSON, and HEADERS
  for (const { token, autoInjectHeader, autoInjectCookie } of allTokenEntries) {
    const val = getEffectiveTokenValue(token, promptOverrides[token.id]);
    const headerVal = getEffectiveTokenValue(token, promptOverrides[token.id], { forHeader: true });
    if (!token.remove && val === null) continue;
    let foundAnywhere = false;

    if (!token.remove && val !== null && token.tokenLocationSet.includes("PATH")) {
      const nextLine = applyPathToken(requestLine, token, val);
      if (nextLine !== requestLine) {
        requestLine = nextLine;
        foundAnywhere = true;
      }
    }

    if (token.tokenLocationSet.includes("URL")) {
      const lineMatch = /^(\S+\s+)(\S+)(\s+HTTP\/\S+)?$/.exec(requestLine);
      if (lineMatch) {
        const [, methodSp, target, ver = " HTTP/1.1"] = lineMatch;
        const qIdx = target.indexOf("?");
        const pathOnly = qIdx >= 0 ? target.slice(0, qIdx) : target;
        const queryOnly = qIdx >= 0 ? target.slice(qIdx + 1) : "";
        if (queryOnly || (!foundAnywhere && token.addIfNotExists && !body.trim().startsWith("{"))) {
          const isFormOrUrlAdd = !body.includes("=");
          const upd = updateQueryOrFormString(queryOnly, token, val, isFormOrUrlAdd);
          if (upd.matched) {
            foundAnywhere = true;
            const nextTarget = upd.text ? `${pathOnly}?${upd.text}` : pathOnly;
            requestLine = `${methodSp}${nextTarget}${ver}`;
          }
        }
      }
    }

    if (token.tokenLocationSet.includes("COOKIE")) {
      let cookieFound = false;
      headers = headers.map((h) => {
        if (!h.toLowerCase().startsWith("cookie:")) return h;
        const rawCookies = h.slice(7).trim();
        const parts = rawCookies.split(";").map((p) => p.trim()).filter(Boolean);
        const nextParts: string[] = [];
        let cookieMatched = false;
        for (const p of parts) {
          const eq = p.indexOf("=");
          if (eq >= 0) {
            const cName = p.slice(0, eq).trim();
            if (tokenNameMatches(cName, token)) {
              cookieMatched = true;
              cookieFound = true;
              foundAnywhere = true;
              if (!token.remove && val !== null) nextParts.push(`${cName}=${val}`);
              continue;
            }
          }
          nextParts.push(p);
        }
        return cookieMatched ? `Cookie: ${nextParts.join("; ")}` : h;
      }).filter((h) => h.toLowerCase() !== "cookie:");

      const shouldAddCookie =
        !cookieFound &&
        !token.remove &&
        val !== null &&
        (autoInjectCookie ||
          (token.addIfNotExists &&
            token.tokenLocationSet.length === 1 &&
            token.tokenLocationSet[0] === "COOKIE"));
      if (shouldAddCookie) {
        const cookieIdx = headers.findIndex((h) => h.toLowerCase().startsWith("cookie:"));
        if (cookieIdx >= 0) {
          const existing = headers[cookieIdx].slice(7).trim().replace(/;+$/, "");
          headers[cookieIdx] = existing ? `Cookie: ${existing}; ${token.name}=${val}` : `Cookie: ${token.name}=${val}`;
        } else {
          headers.push(`Cookie: ${token.name}=${val}`);
        }
        foundAnywhere = true;
      }
    }

    if (token.tokenLocationSet.includes("JSON") && body.trimStart().startsWith("{")) {
      const res = applyJsonTokenModification(body, token, val);
      if (res.matched) {
        body = res.body;
        foundAnywhere = true;
      }
    }

    if (token.tokenLocationSet.includes("BODY") && body && !body.trimStart().startsWith("{")) {
      const upd = updateQueryOrFormString(body, token, val, !foundAnywhere);
      if (upd.matched) {
        body = upd.text;
        foundAnywhere = true;
      }
    }

    // Automatically replace/remove header matching token name, and auto-inject missing Live Proxy Sync headers
    const hdrName = normalizeHeaderNameInput(token.name);
    const hdrPrefix = `${hdrName.toLowerCase()}:`;
    const nextHeaders: string[] = [];
    let headerMatched = false;
    for (const h of headers) {
      if (hdrName && h.toLowerCase().startsWith(hdrPrefix)) {
        if (!headerMatched) {
          headerMatched = true;
          if (!token.remove && headerVal !== null) {
            nextHeaders.push(`${hdrName}: ${headerVal}`);
          }
        }
      } else {
        nextHeaders.push(h);
      }
    }
    if (!headerMatched && autoInjectHeader && hdrName && !token.remove && headerVal !== null) {
      nextHeaders.push(`${hdrName}: ${headerVal}`);
    }
    headers = nextHeaders;
  }

  // 3. Test CORS (OPTIONS method)
  if (session.testCors) {
    requestLine = requestLine.replace(/^\S+/, "OPTIONS");
  }

  // 4. Remove Header(s)
  if (session.removeHeaders && session.headersToRemove.trim()) {
    const removeKeys = new Set(
      session.headersToRemove
        .replace(/\r/g, "")
        .split("\n")
        .map((l) => l.split(":")[0].trim().toLowerCase())
        .filter(Boolean),
    );
    headers = headers.filter((h) => !removeKeys.has(h.split(":")[0].trim().toLowerCase()));
  }

  // 5. Replace / Add Header(s) (resolving §tokenName§ or __tokenName__ insertion points)
  if (session.headersToReplace.trim()) {
    const lines = session.headersToReplace.replace(/\r/g, "").split("\n").filter((l) => l.trim().length > 0);
    for (let rl of lines) {
      for (const token of allTokens) {
        const marker = `${INSERTION_POINT}${token.name}${INSERTION_POINT}`;
        const altMarker = `__${token.name}__`;
        if (rl.includes(marker) || rl.includes(altMarker)) {
          const val = getEffectiveTokenValue(token, promptOverrides[token.id], { forHeader: true });
          if (val !== null) {
            rl = rl.split(marker).join(val).split(altMarker).join(val);
          }
        }
      }
      const colon = rl.indexOf(":");
      if (colon > 0) {
        const keyLower = rl.slice(0, colon).trim().toLowerCase();
        const idx = headers.findIndex((h) => h.split(":")[0].trim().toLowerCase() === keyLower);
        if (idx >= 0) headers[idx] = rl.trim();
        else headers.push(rl.trim());
      }
    }
  }

  // Update Content-Length if present and body length changed
  const bodyLen = new TextEncoder().encode(body).length;
  headers = headers.map((h) =>
    h.toLowerCase().startsWith("content-length:") ? `Content-Length: ${bodyLen}` : h,
  );

  return joinRawHttp(eol, requestLine, headers, body);
}

export function extractTokenValueFromResponse(
  rawHeaders: string[],
  body: string,
  token: TokenConfig,
): string | null {
  const extractKeyMatches = (candidate: string): boolean => {
    const targets = [token.extractName, token.name].filter(Boolean);
    if (token.aliases.trim()) {
      for (const a of token.aliases.split(",")) {
        const t = a.trim();
        if (t) targets.push(t);
      }
    }
    return targets.some((t) =>
      token.caseSensitiveTokenName ? candidate === t : candidate.toLowerCase() === t.toLowerCase(),
    );
  };

  if (token.mode === "autoExtract") {
    if (token.autoExtractLocationSet.includes("COOKIE")) {
      for (const h of rawHeaders) {
        if (!h.toLowerCase().startsWith("set-cookie:")) continue;
        const pair = h.slice(11).split(";")[0];
        const eq = pair.indexOf("=");
        if (eq > 0) {
          const name = pair.slice(0, eq).trim();
          const val = pair.slice(eq + 1).trim();
          if (extractKeyMatches(name)) return val;
        }
      }
    }
    if (token.autoExtractLocationSet.includes("HTML") && body) {
      const escaped = escapeRegExp(token.extractName || token.name);
      const flags = token.caseSensitiveTokenName ? "" : "i";
      const inputAttrRegex1 = new RegExp(
        `<(?:input|meta)\\b[^>]*\\bname=["']${escaped}["'][^>]*\\b(?:value|content)=["']([^"']*)["']`,
        flags || "i",
      );
      const inputAttrRegex2 = new RegExp(
        `<(?:input|meta)\\b[^>]*\\b(?:value|content)=["']([^"']*)["'][^>]*\\bname=["']${escaped}["']`,
        flags || "i",
      );
      const m = inputAttrRegex1.exec(body) || inputAttrRegex2.exec(body);
      if (m && m[1] !== "") return m[1];
    }
    if (token.autoExtractLocationSet.includes("JSON") && body.trimStart().match(/^[{\[]/)) {
      try {
        const parsed = JSON.parse(body);
        const search = (node: unknown): string | null => {
          if (Array.isArray(node)) {
            for (const x of node) {
              const found = search(x);
              if (found !== null) return found;
            }
          } else if (node && typeof node === "object") {
            const obj = node as Record<string, unknown>;
            for (const k of Object.keys(obj)) {
              const v = obj[k];
              if (v !== null && typeof v === "object") {
                const found = search(v);
                if (found !== null) return found;
              } else if (extractKeyMatches(k) && v != null) {
                return String(v);
              }
            }
          }
          return null;
        };
        const found = search(parsed);
        if (found !== null) return found;
      } catch {
        /* ignore non-JSON */
      }
    }
  }

  if (token.mode === "fromToString" && token.grepFromString) {
    const useHeader = token.fromToExtractLocationSet.includes("HEADER") || token.fromToExtractLocationSet.includes("ALL");
    const useBody = token.fromToExtractLocationSet.includes("BODY") || token.fromToExtractLocationSet.includes("ALL");
    const headerStr = rawHeaders.join("\n");
    const haystacks: string[] = [];
    if (useHeader && useBody) haystacks.push(`${headerStr}\n\n${body}`);
    else if (useHeader) haystacks.push(headerStr);
    else if (useBody) haystacks.push(body);
    else haystacks.push(`${headerStr}\n\n${body}`);

    for (const hay of haystacks) {
      const idx = hay.indexOf(token.grepFromString);
      if (idx !== -1) {
        const after = hay.slice(idx + token.grepFromString.length);
        const firstLine = after.split(/\r?\n/)[0];
        if (!token.grepToString) return firstLine;
        const toIdx = firstLine.indexOf(token.grepToString);
        if (toIdx !== -1) return firstLine.slice(0, toIdx);
      }
    }
  }
  return null;
}

export function classifyBypassStatus(
  originalStatus: number | null,
  originalBody: string,
  sessionStatus: number | null,
  sessionBody: string,
  settings: AnalyzerSettings,
): BypassStatus {
  if (originalStatus == null || sessionStatus == null) return "NA";
  const sameStatus = originalStatus === sessionStatus;
  if (originalBody === sessionBody && (sameStatus || !settings.statusSameResponseCode)) {
    return "SAME";
  }
  if (sameStatus || !settings.statusSimilarResponseCode) {
    const origLen = originalBody.length;
    const pct = Math.max(1, Math.min(100, settings.statusSimilarResponseLengthPct));
    const tolerance = Math.floor(origLen * (pct / 100));
    if (Math.abs(origLen - sessionBody.length) <= tolerance) {
      return "SIMILAR";
    }
  }
  return "DIFFERENT";
}

export function bypassBadgeClass(status: BypassStatus): string {
  if (status === "SAME") return "aa-status aa-same";
  if (status === "SIMILAR") return "aa-status aa-similar";
  if (status === "DIFFERENT") return "aa-status aa-diff";
  return "aa-status aa-na";
}

export function statusClass(s: number | null): string {
  if (s == null) return "s0";
  return s >= 500 ? "s5" : s >= 400 ? "s4" : s >= 300 ? "s3" : "s2";
}

export function filterRequestRows(
  rows: AuthRequestRow[],
  tf: TableFilterState,
  sessionIds: string[],
): AuthRequestRow[] {
  const seenEndpoints = new Set<string>();
  const pat = tf.searchPattern.trim().toLowerCase();

  return rows.filter((row) => {
    const isDuplicate = seenEndpoints.has(row.endpoint);
    seenEndpoints.add(row.endpoint);

    if (tf.onlyMarked && !row.marked) return false;
    if (!tf.showDuplicates && isDuplicate) return false;

    const statuses = sessionIds.map((id) => row.responses[id]?.bypassStatus ?? "NA");
    if (statuses.length > 0) {
      const anyAllowed = statuses.some((st) => {
        if (st === "SAME") return tf.showSame;
        if (st === "SIMILAR") return tf.showSimilar;
        if (st === "DIFFERENT") return tf.showDifferent;
        return tf.showNA;
      });
      if (!anyAllowed) return false;
    }

    if (pat) {
      let matched = false;
      if (tf.searchInPath && (`${row.method} ${row.host}${row.path}`.toLowerCase().includes(pat) || row.url.toLowerCase().includes(pat))) {
        matched = true;
      }
      if (!matched && tf.searchInRequest) {
        if (row.rawRequest.toLowerCase().includes(pat)) matched = true;
        else if (sessionIds.some((id) => row.responses[id]?.rawRequest?.toLowerCase().includes(pat))) matched = true;
      }
      if (!matched && tf.searchInResponse) {
        if (row.rawResponse.toLowerCase().includes(pat)) matched = true;
        else if (sessionIds.some((id) => row.responses[id]?.rawResponse?.toLowerCase().includes(pat))) matched = true;
      }
      if (tf.negativeSearch ? matched : !matched) return false;
    }

    return true;
  });
}

export function serializeSetupJson(sessions: AuthSession[], filters: GlobalFilters, settings: AnalyzerSettings): string {
  return JSON.stringify(
    {
      version: 1,
      sessions,
      filters,
      settings,
    },
    null,
    2,
  );
}

export function parseSetupJson(
  jsonText: string,
): { sessions: AuthSession[]; filters?: GlobalFilters; settings?: AnalyzerSettings } {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sessions)) {
    throw new Error("Setup JSON must contain a 'sessions' array.");
  }
  const sessions = parsed.sessions.map(normalizeSession);
  const filters = parsed.filters && !Array.isArray(parsed.filters) ? normalizeFilters(parsed.filters) : undefined;
  const settings =
    parsed.settings && typeof parsed.settings === "object"
      ? normalizeSettings(parsed.settings)
      : undefined;
  return { sessions, filters, settings };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
}

function escapeCsv(s: string): string {
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportRowsAsHtml(
  rows: AuthRequestRow[],
  sessions: AuthSession[],
  includeMessages = false,
): string {
  const headers = [
    "ID",
    "Method",
    "Host",
    "Path",
    "Comment",
    "Original Code",
    "Original Length",
    ...(includeMessages ? ["Original Request", "Original Response"] : []),
    ...sessions.flatMap((s) => [
      `${s.name} Code`,
      `${s.name} Length`,
      `${s.name} Status`,
      ...(includeMessages ? [`${s.name} Request`, `${s.name} Response`] : []),
    ]),
  ];
  const bodyRows = rows.map((r) => {
    const cells = [
      `<td>${r.id}</td>`,
      `<td>${escapeHtml(r.method)}</td>`,
      `<td>${escapeHtml(r.host)}</td>`,
      `<td>${escapeHtml(r.path)}</td>`,
      `<td>${escapeHtml(r.comment)}</td>`,
      `<td>${r.originalStatus ?? "-"}</td>`,
      `<td>${r.originalLength ?? "-"}</td>`,
      ...(includeMessages
        ? [`<td><div>${escapeHtml(r.rawRequest)}</div></td>`, `<td><div>${escapeHtml(r.rawResponse)}</div></td>`]
        : []),
      ...sessions.flatMap((s) => {
        const res = r.responses[s.id];
        const st = res?.bypassStatus ?? "NA";
        const bg =
          st === "SAME"
            ? "background:rgba(255,0,0,0.28)"
            : st === "SIMILAR"
              ? "background:rgba(255,165,0,0.28)"
              : st === "DIFFERENT"
                ? "background:rgba(0,200,80,0.22)"
                : "";
        return [
          `<td>${res?.status ?? "-"}</td>`,
          `<td>${res?.length ?? "-"}</td>`,
          `<td style="${bg}">${st}</td>`,
          ...(includeMessages
            ? [
                `<td><div>${escapeHtml(res?.rawRequest ?? "")}</div></td>`,
                `<td><div>${escapeHtml(res?.rawResponse ?? "")}</div></td>`,
              ]
            : []),
        ];
      }),
    ];
    return `<tr>${cells.join("")}</tr>`;
  });

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Auth Analyzer Report</title><style>
body{font-family:Arial,sans-serif;font-size:13px;margin:16px}
table{border-collapse:collapse;width:100%}
th{background:#333;color:#fff;text-align:left;padding:8px;border:1px solid #ccc}
td{border:1px solid #ddd;padding:6px;vertical-align:top}
tr:nth-child(even){background:#f7f7f7}
div{max-width:520px;max-height:240px;overflow:auto;font-family:monospace;font-size:11px;white-space:pre-wrap}
</style></head><body><h2>Auth Analyzer Report</h2><table><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>${bodyRows.join("\n")}</table></body></html>`;
}

export function exportRowsAsCsv(rows: AuthRequestRow[], sessions: AuthSession[]): string {
  const headers = [
    "ID",
    "Method",
    "Host",
    "Path",
    "Comment",
    "Original Code",
    "Original Length",
    ...sessions.flatMap((s) => [`${s.name} Code`, `${s.name} Length`, `${s.name} Status`]),
  ];
  const lines = [headers.map(escapeCsv).join(",")];
  for (const r of rows) {
    const cols = [
      String(r.id),
      r.method,
      r.host,
      r.path,
      r.comment,
      r.originalStatus == null ? "" : String(r.originalStatus),
      r.originalLength == null ? "" : String(r.originalLength),
      ...sessions.flatMap((s) => {
        const res = r.responses[s.id];
        return [
          res?.status == null ? "" : String(res.status),
          res?.length == null ? "" : String(res.length),
          res?.bypassStatus ?? "NA",
        ];
      }),
    ];
    lines.push(cols.map(escapeCsv).join(","));
  }
  return lines.join("\n");
}

export function pwnfoxColorName(hexColor: string): string | null {
  const norm = hexColor.trim().toLowerCase();
  const match = PWNFOX_COLORS.find((c) => c.value.toLowerCase() === norm);
  return match ? match.name.toLowerCase() : null;
}

export function effectiveConcurrency(settings: AnalyzerSettings, sessions: AuthSession[]): number {
  const hasPromptToken = sessions.some(
    (s) => s.running && s.tokens.some((t) => t.mode === "promptForInput" && !t.remove),
  );
  if (settings.onlyOneThreadIfPrompt && hasPromptToken) return 1;
  return Math.max(1, Math.min(50, Math.round(Number(settings.numberOfThreads) || 1)));
}

const IGNORED_AUTO_HEADERS = new Set([
  "host",
  "content-length",
  "content-type",
  "connection",
  "accept",
  "accept-encoding",
  "accept-language",
  "user-agent",
  "referer",
  "origin",
  "cookie",
  "cache-control",
  "pragma",
  "upgrade-insecure-requests",
  "te",
  "dnt",
]);

export function autoDetectParametersFromRequest(
  rawRequest: string,
  requestUrl: string,
  existingTokens: TokenConfig[],
  staticPatternsCsv: string,
  dynamicPatternsCsv: string,
): { added: TokenConfig[]; tokens: TokenConfig[] } {
  const staticPats = parseCsvLiterals(staticPatternsCsv).map((p) => p.toLowerCase());
  const dynamicPats = parseCsvLiterals(dynamicPatternsCsv).map((p) => p.toLowerCase());
  if (staticPats.length === 0 && dynamicPats.length === 0) {
    return { added: [], tokens: existingTokens };
  }

  const candidates: Array<{ name: string; value: string }> = [];
  const pushCandidate = (name: string, value: string) => {
    const clean = name.trim();
    if (!clean) return;
    candidates.push({ name: clean, value });
  };

  try {
    const u = new URL(requestUrl);
    u.searchParams.forEach((v, k) => pushCandidate(k, v));
  } catch {
    /* ignore invalid url */
  }

  const { headers, body } = splitRawHttp(rawRequest);
  for (const h of headers) {
    const colon = h.indexOf(":");
    if (colon <= 0) continue;
    const hName = h.slice(0, colon).trim();
    const hVal = h.slice(colon + 1).trim();
    const hLower = hName.toLowerCase();
    if (hLower === "cookie") {
      for (const pair of hVal.split(";")) {
        const eq = pair.indexOf("=");
        if (eq > 0) {
          pushCandidate(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
        }
      }
    } else if (!IGNORED_AUTO_HEADERS.has(hLower) && !hLower.startsWith("sec-")) {
      pushCandidate(hName, hVal);
    }
  }

  const trimmedBody = body.trim();
  if (trimmedBody.startsWith("{") || trimmedBody.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmedBody);
      const walk = (node: unknown) => {
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
        } else if (node && typeof node === "object") {
          for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            if (v !== null && typeof v === "object") walk(v);
            else if (v != null) pushCandidate(k, String(v));
          }
        }
      };
      walk(parsed);
    } catch {
      /* ignore invalid JSON */
    }
  } else if (trimmedBody && trimmedBody.includes("=")) {
    for (const part of trimmedBody.split("&")) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        let k = part.slice(0, eq);
        let v = part.slice(eq + 1);
        try {
          k = decodeURIComponent(k.replace(/\+/g, " "));
          v = decodeURIComponent(v.replace(/\+/g, " "));
        } catch {
          /* keep raw */
        }
        pushCandidate(k, v);
      }
    }
  }

  const seen = new Set(existingTokens.map((t) => t.name.trim().toLowerCase()));
  const added: TokenConfig[] = [];

  for (const c of candidates) {
    const lowerName = c.name.toLowerCase();
    if (seen.has(lowerName)) continue;
    const isDynamic = dynamicPats.some((pat) => lowerName.includes(pat));
    const isStatic = !isDynamic && staticPats.some((pat) => lowerName.includes(pat));
    if (!isDynamic && !isStatic) continue;

    seen.add(lowerName);
    const tok = createEmptyToken(c.name);
    if (isDynamic) {
      tok.mode = "autoExtract";
    } else {
      tok.mode = "staticValue";
      tok.staticValue = c.value;
      tok.currentValue = c.value;
    }
    added.push(tok);
  }

  return { added, tokens: added.length > 0 ? [...existingTokens, ...added] : existingTokens };
}

export type DuplicateHandlingMode = "queue" | "direct";

export interface VaultSettings {
  duplicateHandling: DuplicateHandlingMode;
  autoReplaceOnRun: boolean;
}

export const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  duplicateHandling: "queue",
  autoReplaceOnRun: false,
};

export interface StoredEndpointBaseline {
  id: string;
  endpointKey: string;
  method: string;
  url: string;
  host: string;
  path: string;
  storedAt: string;
  originalStatus: number | null;
  originalLength: number | null;
  rawRequest: string;
  rawResponse: string;
  responses: Record<string, SessionResponseResult>;
  comment?: string;
}

export interface ConfirmQueueItem {
  id: string;
  candidate: HistoryItem;
  matchedBaseline: StoredEndpointBaseline;
  enqueuedAt: string;
}

export function getEndpointKey(method: string, rawUrl: string): string {
  const m = (method || "GET").trim().toUpperCase();
  let host = "";
  let path = (rawUrl || "").trim();
  try {
    if (path.startsWith("http://") || path.startsWith("https://")) {
      const u = new URL(path);
      host = u.hostname.toLowerCase();
      path = u.pathname || "/";
    } else {
      const qIdx = path.indexOf("?");
      const pPart = qIdx >= 0 ? path.slice(0, qIdx) : path;
      const slashIdx = pPart.indexOf("/");
      if (slashIdx > 0) {
        host = pPart.slice(0, slashIdx).toLowerCase();
        path = pPart.slice(slashIdx);
      } else {
        host = "";
        path = pPart.startsWith("/") ? pPart : `/${pPart}`;
      }
    }
  } catch {
    const qIdx = path.indexOf("?");
    const pPart = qIdx >= 0 ? path.slice(0, qIdx) : path;
    const slashIdx = pPart.indexOf("/");
    if (slashIdx > 0) {
      host = pPart.slice(0, slashIdx).toLowerCase();
      path = pPart.slice(slashIdx);
    } else {
      host = "";
      path = pPart.startsWith("/") ? pPart : `/${pPart}`;
    }
  }
  if (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  return host ? `${m} ${host}${path}` : `${m} ${path}`;
}

export function normalizeVault(raw: any): StoredEndpointBaseline[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item: any) => item && typeof item.id === "string" && typeof item.endpointKey === "string")
    .map((item: any) => ({
      id: item.id,
      endpointKey: item.endpointKey,
      method: typeof item.method === "string" ? item.method : "GET",
      url: typeof item.url === "string" ? item.url : "",
      host: typeof item.host === "string" ? item.host : "",
      path: typeof item.path === "string" ? item.path : "",
      storedAt: typeof item.storedAt === "string" ? item.storedAt : new Date().toISOString(),
      originalStatus: typeof item.originalStatus === "number" ? item.originalStatus : null,
      originalLength: typeof item.originalLength === "number" ? item.originalLength : null,
      rawRequest: typeof item.rawRequest === "string" ? item.rawRequest : "",
      rawResponse: typeof item.rawResponse === "string" ? item.rawResponse : "",
      responses: item.responses && typeof item.responses === "object" ? item.responses : {},
      comment: typeof item.comment === "string" ? item.comment : "",
    }));
}

export function normalizeVaultSettings(raw: any): VaultSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_VAULT_SETTINGS };
  return {
    duplicateHandling: raw.duplicateHandling === "direct" ? "direct" : "queue",
    autoReplaceOnRun: Boolean(raw.autoReplaceOnRun),
  };
}

export interface PersistedAuthAnalyzerConfig {
  v: number;
  sessions: AuthSession[];
  filters: GlobalFilters;
  settings: AnalyzerSettings;
  columns: ColumnVisibility;
  configOpen: boolean;
  tableOpen: boolean;
  viewerOpen: boolean;
  activeSessionId: string;
  vault?: StoredEndpointBaseline[];
  vaultSettings?: VaultSettings;
}

export interface PersistedAuthAnalyzerRows {
  v: number;
  nextRowId: number;
  processedHistoryIds: number[];
  rows: AuthRequestRow[];
}

export function normalizeSettings(raw: any): AnalyzerSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
  return {
    autoSetParamStaticPatterns:
      typeof raw.autoSetParamStaticPatterns === "string"
        ? raw.autoSetParamStaticPatterns
        : DEFAULT_SETTINGS.autoSetParamStaticPatterns,
    autoSetParamDynamicPatterns:
      typeof raw.autoSetParamDynamicPatterns === "string"
        ? raw.autoSetParamDynamicPatterns
        : DEFAULT_SETTINGS.autoSetParamDynamicPatterns,
    numberOfThreads:
      typeof raw.numberOfThreads === "number" && Number.isFinite(raw.numberOfThreads)
        ? Math.max(1, Math.min(50, Math.round(raw.numberOfThreads)))
        : DEFAULT_SETTINGS.numberOfThreads,
    delayBetweenRequestsMs:
      typeof raw.delayBetweenRequestsMs === "number" && Number.isFinite(raw.delayBetweenRequestsMs)
        ? Math.max(0, Math.round(raw.delayBetweenRequestsMs))
        : DEFAULT_SETTINGS.delayBetweenRequestsMs,
    onlyOneThreadIfPrompt:
      typeof raw.onlyOneThreadIfPrompt === "boolean"
        ? raw.onlyOneThreadIfPrompt
        : DEFAULT_SETTINGS.onlyOneThreadIfPrompt,
    applyFilterOnManualRepeat:
      typeof raw.applyFilterOnManualRepeat === "boolean"
        ? raw.applyFilterOnManualRepeat
        : DEFAULT_SETTINGS.applyFilterOnManualRepeat,
    statusSameResponseCode:
      typeof raw.statusSameResponseCode === "boolean"
        ? raw.statusSameResponseCode
        : DEFAULT_SETTINGS.statusSameResponseCode,
    statusSimilarResponseCode:
      typeof raw.statusSimilarResponseCode === "boolean"
        ? raw.statusSimilarResponseCode
        : DEFAULT_SETTINGS.statusSimilarResponseCode,
    statusSimilarResponseLengthPct:
      typeof raw.statusSimilarResponseLengthPct === "number" && Number.isFinite(raw.statusSimilarResponseLengthPct)
        ? Math.max(1, Math.min(100, Math.round(raw.statusSimilarResponseLengthPct)))
        : DEFAULT_SETTINGS.statusSimilarResponseLengthPct,
  };
}

export function normalizePersistedConfig(raw: any): PersistedAuthAnalyzerConfig {
  const sessions =
    Array.isArray(raw?.sessions) && raw.sessions.length > 0
      ? raw.sessions.map(normalizeSession)
      : structuredClone(DEFAULT_SESSIONS);
  const filters = normalizeFilters(raw?.filters);
  const settings = normalizeSettings(raw?.settings);
  const columns: ColumnVisibility =
    raw?.columns && typeof raw.columns === "object"
      ? { ...DEFAULT_COLUMN_VISIBILITY, ...raw.columns }
      : { ...DEFAULT_COLUMN_VISIBILITY };
  const configOpen = typeof raw?.configOpen === "boolean" ? raw.configOpen : true;
  const tableOpen = typeof raw?.tableOpen === "boolean" ? raw.tableOpen : true;
  const viewerOpen = typeof raw?.viewerOpen === "boolean" ? raw.viewerOpen : true;
  const activeSessionId =
    typeof raw?.activeSessionId === "string" && sessions.some((s: AuthSession) => s.id === raw.activeSessionId)
      ? raw.activeSessionId
      : (sessions[0]?.id ?? "");
  const vault = normalizeVault(raw?.vault);
  const vaultSettings = normalizeVaultSettings(raw?.vaultSettings);
  return { v: 1, sessions, filters, settings, columns, configOpen, tableOpen, viewerOpen, activeSessionId, vault, vaultSettings };
}

export function normalizePersistedRows(raw: any): PersistedAuthAnalyzerRows {
  const rows: AuthRequestRow[] = Array.isArray(raw?.rows)
    ? raw.rows.filter((r: any) => r && typeof r.id === "number" && typeof r.url === "string")
    : [];
  const maxRowId = rows.reduce((m, r) => Math.max(m, r.id), 0);
  const nextRowId =
    typeof raw?.nextRowId === "number" && raw.nextRowId > maxRowId ? raw.nextRowId : maxRowId + 1;
  const processedHistoryIds = Array.isArray(raw?.processedHistoryIds)
    ? raw.processedHistoryIds.filter((n: unknown): n is number => typeof n === "number" && Number.isFinite(n))
    : [];
  return { v: 1, nextRowId, processedHistoryIds, rows };
}

export function capRowsForStorage(
  rows: AuthRequestRow[],
  processedHistoryIds: number[],
  nextRowId: number,
  maxBytes = 12 * 1024 * 1024,
): PersistedAuthAnalyzerRows {
  let kept = rows.slice(0, 500);
  const keptIds = processedHistoryIds.slice(-5000);
  let payload: PersistedAuthAnalyzerRows = {
    v: 1,
    nextRowId,
    processedHistoryIds: keptIds,
    rows: kept,
  };
  while (kept.length > 0 && JSON.stringify(payload).length > maxBytes) {
    kept = kept.slice(0, Math.max(0, Math.floor(kept.length * 0.75)));
    payload = { v: 1, nextRowId, processedHistoryIds: keptIds, rows: kept };
  }
  return payload;
}

