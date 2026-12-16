// Site Map Filter model, Settings evaluator, Burp Bambda Java + JavaScript transpiler/runtime,
// summary formatter, Settings-to-Script converter, built-in presets, and script library storage.

import { highlightColorFromTags } from "./trafficActions.ts";

export type SiteMapFilterMode = "settings" | "script";

export interface SiteMapFilterSettings {
  // Filter by request type
  onlyInScope: boolean;
  onlyRequested: boolean;
  onlyParameterized: boolean;
  hideNotFound: boolean;
  includeScannerFuzzer: boolean;

  // Filter by MIME type
  mimeHtml: boolean;
  mimeScript: boolean;
  mimeXml: boolean;
  mimeCss: boolean;
  mimeOtherText: boolean;
  mimeImages: boolean;
  mimeOtherBinary: boolean;
  mimeJson: boolean;

  // Filter by status code
  status2xx: boolean;
  status3xx: boolean;
  status4xx: boolean;
  status5xx: boolean;

  // Filter by folders
  hideEmptyFolders: boolean;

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
}

export interface SiteMapFilter {
  mode: SiteMapFilterMode;
  settings: SiteMapFilterSettings;
  script: string;
  activeScriptName?: string;
}

export interface SavedSiteMapScript {
  id: string;
  name: string;
  description?: string;
  code: string;
  builtIn?: boolean;
  updatedAt?: string;
}

/** One candidate row from the `history` table evaluated by Site Map Filter. */
export interface SiteMapCandidateRow {
  id: number;
  scheme: string;
  host: string;
  port: number;
  path: string;
  query: string | null;
  url: string;
  method: string;
  status: number | null;
  resp_content_type: string | null;
  resp_body_length: number | null;
  title: string | null;
  source: string;
  error: string | null;
  note: string | null;
  tags: string | string[] | null;
  // Deep columns populated only when search/script needs them:
  req_headers?: string | null;
  resp_headers?: string | null;
  req_body_text?: string | null;
  resp_body_text?: string | null;
}

export const DEFAULT_SITEMAP_FILTER_SETTINGS: SiteMapFilterSettings = {
  onlyInScope: true,
  onlyRequested: false,
  onlyParameterized: false,
  hideNotFound: false,
  includeScannerFuzzer: false,

  mimeHtml: true,
  mimeScript: true,
  mimeXml: true,
  mimeCss: true,
  mimeOtherText: true,
  mimeImages: true,
  mimeOtherBinary: true,
  mimeJson: true,

  status2xx: true,
  status3xx: true,
  status4xx: true,
  status5xx: true,

  hideEmptyFolders: false,

  searchTerm: "",
  searchRegex: false,
  searchCaseSensitive: false,
  searchNegative: false,

  extShowOnlyEnabled: false,
  extShowOnly: "",
  extHideEnabled: false,
  extHide: "js,gif,jpg,png,css,woff,woff2,svg,ico",

  onlyWithNotes: false,
  onlyHighlighted: false,
};

export const DEFAULT_SITEMAP_SCRIPT = `// Return true to show a Site map item (supports Burp Bambda Java syntax & JavaScript).
// Available: node.requestResponse(), .request(), .response(), .annotations(), utilities, StatusCodeClass, MimeType, HighlightColor
return node.requestResponse().hasResponse();
`;

export const DEFAULT_SITEMAP_FILTER: SiteMapFilter = {
  mode: "settings",
  settings: { ...DEFAULT_SITEMAP_FILTER_SETTINGS },
  script: DEFAULT_SITEMAP_SCRIPT,
};

const FILTER_STORAGE_KEY = "brainproxy.sitemap.filter.v1";
const SCRIPTS_STORAGE_KEY = "brainproxy.sitemap.scripts.v1";

export function showAllSettings(cur: SiteMapFilterSettings): SiteMapFilterSettings {
  return {
    ...cur,
    onlyInScope: false,
    onlyRequested: false,
    onlyParameterized: false,
    hideNotFound: false,
    includeScannerFuzzer: true,
    mimeHtml: true,
    mimeScript: true,
    mimeXml: true,
    mimeCss: true,
    mimeOtherText: true,
    mimeImages: true,
    mimeOtherBinary: true,
    mimeJson: true,
    status2xx: true,
    status3xx: true,
    status4xx: true,
    status5xx: true,
    hideEmptyFolders: false,
    searchTerm: "",
    searchNegative: false,
    extShowOnlyEnabled: false,
    extHideEnabled: false,
    onlyWithNotes: false,
    onlyHighlighted: false,
  };
}

export function hideAllSettings(cur: SiteMapFilterSettings): SiteMapFilterSettings {
  return {
    ...cur,
    mimeHtml: false,
    mimeScript: false,
    mimeXml: false,
    mimeCss: false,
    mimeOtherText: false,
    mimeImages: false,
    mimeOtherBinary: false,
    mimeJson: false,
    status2xx: false,
    status3xx: false,
    status4xx: false,
    status5xx: false,
  };
}

export function normalizeSiteMapFilter(raw: unknown): SiteMapFilter {
  if (!raw || typeof raw !== "object") {
    return {
      mode: "settings",
      settings: { ...DEFAULT_SITEMAP_FILTER_SETTINGS },
      script: DEFAULT_SITEMAP_SCRIPT,
    };
  }
  const obj = raw as Record<string, unknown>;
  const s: Partial<SiteMapFilterSettings> = (
    obj.settings && typeof obj.settings === "object" ? obj.settings : {}
  ) as Partial<SiteMapFilterSettings>;
  const bool = (v: unknown, fb: boolean): boolean => (typeof v === "boolean" ? v : fb);
  const str = (v: unknown, fb: string): string => (typeof v === "string" ? v : fb);
  return {
    mode: obj.mode === "script" ? "script" : "settings",
    settings: {
      onlyInScope: bool(s.onlyInScope, DEFAULT_SITEMAP_FILTER_SETTINGS.onlyInScope),
      onlyRequested: bool(s.onlyRequested, DEFAULT_SITEMAP_FILTER_SETTINGS.onlyRequested),
      onlyParameterized: bool(s.onlyParameterized, DEFAULT_SITEMAP_FILTER_SETTINGS.onlyParameterized),
      hideNotFound: bool(s.hideNotFound, DEFAULT_SITEMAP_FILTER_SETTINGS.hideNotFound),
      includeScannerFuzzer: bool(s.includeScannerFuzzer, DEFAULT_SITEMAP_FILTER_SETTINGS.includeScannerFuzzer),

      mimeHtml: bool(s.mimeHtml, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeHtml),
      mimeScript: bool(s.mimeScript, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeScript),
      mimeXml: bool(s.mimeXml, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeXml),
      mimeCss: bool(s.mimeCss, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeCss),
      mimeOtherText: bool(s.mimeOtherText, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeOtherText),
      mimeImages: bool(s.mimeImages, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeImages),
      mimeOtherBinary: bool(s.mimeOtherBinary, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeOtherBinary),
      mimeJson: bool(s.mimeJson, DEFAULT_SITEMAP_FILTER_SETTINGS.mimeJson),

      status2xx: bool(s.status2xx, DEFAULT_SITEMAP_FILTER_SETTINGS.status2xx),
      status3xx: bool(s.status3xx, DEFAULT_SITEMAP_FILTER_SETTINGS.status3xx),
      status4xx: bool(s.status4xx, DEFAULT_SITEMAP_FILTER_SETTINGS.status4xx),
      status5xx: bool(s.status5xx, DEFAULT_SITEMAP_FILTER_SETTINGS.status5xx),

      hideEmptyFolders: bool(s.hideEmptyFolders, DEFAULT_SITEMAP_FILTER_SETTINGS.hideEmptyFolders),

      searchTerm: str(s.searchTerm, DEFAULT_SITEMAP_FILTER_SETTINGS.searchTerm),
      searchRegex: bool(s.searchRegex, DEFAULT_SITEMAP_FILTER_SETTINGS.searchRegex),
      searchCaseSensitive: bool(s.searchCaseSensitive, DEFAULT_SITEMAP_FILTER_SETTINGS.searchCaseSensitive),
      searchNegative: bool(s.searchNegative, DEFAULT_SITEMAP_FILTER_SETTINGS.searchNegative),

      extShowOnlyEnabled: bool(s.extShowOnlyEnabled, DEFAULT_SITEMAP_FILTER_SETTINGS.extShowOnlyEnabled),
      extShowOnly: str(s.extShowOnly, DEFAULT_SITEMAP_FILTER_SETTINGS.extShowOnly),
      extHideEnabled: bool(s.extHideEnabled, DEFAULT_SITEMAP_FILTER_SETTINGS.extHideEnabled),
      extHide: str(s.extHide, DEFAULT_SITEMAP_FILTER_SETTINGS.extHide),

      onlyWithNotes: bool(s.onlyWithNotes, DEFAULT_SITEMAP_FILTER_SETTINGS.onlyWithNotes),
      onlyHighlighted: bool(s.onlyHighlighted, DEFAULT_SITEMAP_FILTER_SETTINGS.onlyHighlighted),
    },
    script: typeof obj.script === "string" ? obj.script : DEFAULT_SITEMAP_SCRIPT,
    activeScriptName: typeof obj.activeScriptName === "string" ? obj.activeScriptName : undefined,
  };
}

export function loadLocalSiteMapFilter(): SiteMapFilter {
  try {
    const raw = localStorage.getItem(FILTER_STORAGE_KEY);
    if (!raw) return normalizeSiteMapFilter(null);
    return normalizeSiteMapFilter(JSON.parse(raw));
  } catch {
    return normalizeSiteMapFilter(null);
  }
}

export function saveLocalSiteMapFilter(filter: SiteMapFilter): void {
  try {
    localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(filter));
  } catch {
    /* ignore storage errors */
  }
}

export function normalizeSavedScripts(raw: unknown): SavedSiteMapScript[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedSiteMapScript[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string" || typeof o.code !== "string") continue;
    out.push({
      id: o.id,
      name: o.name.trim() || "Untitled script",
      description: typeof o.description === "string" ? o.description : undefined,
      code: o.code,
      updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : undefined,
    });
  }
  return out;
}

export function loadLocalSavedScripts(): SavedSiteMapScript[] {
  try {
    const raw = localStorage.getItem(SCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    return normalizeSavedScripts(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveLocalSavedScripts(scripts: SavedSiteMapScript[]): void {
  try {
    localStorage.setItem(SCRIPTS_STORAGE_KEY, JSON.stringify(scripts));
  } catch {
    /* ignore */
  }
}

// ---------------- MIME & extension helpers ----------------

export type MimeBucket = "html" | "script" | "xml" | "css" | "otherText" | "images" | "otherBinary" | "json";

export function classifyMimeBucket(contentType: string | null | undefined, path?: string): MimeBucket {
  const ct = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (ct) {
    if (ct === "text/html" || ct === "application/xhtml+xml") return "html";
    if (ct.includes("json")) return "json";
    if (ct.includes("javascript") || ct.includes("ecmascript") || ct === "text/jsx" || ct === "application/typescript") return "script";
    if (ct === "text/css") return "css";
    if (ct.includes("xml") || ct.includes("rss") || ct.includes("atom")) return "xml";
    if (ct.startsWith("image/")) return "images";
    if (ct.startsWith("text/") || ct === "application/x-www-form-urlencoded") return "otherText";
    return "otherBinary";
  }
  const ext = extractPathExtension(path ?? "");
  if (ext === "html" || ext === "htm" || ext === "xhtml") return "html";
  if (ext === "json" || ext === "map") return "json";
  if (ext === "js" || ext === "mjs" || ext === "cjs" || ext === "ts" || ext === "jsx" || ext === "tsx") return "script";
  if (ext === "css") return "css";
  if (ext === "xml" || ext === "xsd" || ext === "xsl" || ext === "rss") return "xml";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"].includes(ext)) return "images";
  if (["woff", "woff2", "ttf", "otf", "eot", "pdf", "zip", "gz", "wasm", "mp4", "mp3", "webm"].includes(ext)) return "otherBinary";
  return "otherText";
}

export function extractPathExtension(path: string): string {
  const clean = path.split("?")[0].split("#")[0];
  const lastSlash = clean.lastIndexOf("/");
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function parseExtensionList(raw: string): Set<string> {
  const set = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim().replace(/^\./, "").toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

function parseTagsArray(tags: string | string[] | null | undefined): string[] {
  if (Array.isArray(tags)) return tags;
  if (typeof tags === "string" && tags.trim()) {
    try {
      const parsed = JSON.parse(tags);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      /* ignore */
    }
  }
  return [];
}

function parseHeadersPairs(raw: string | null | undefined): [string, string][] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const pairs: [string, string][] = [];
    for (const entry of parsed) {
      if (Array.isArray(entry) && entry.length >= 2) {
        pairs.push([String(entry[0]), String(entry[1])]);
      } else if (entry && typeof entry === "object" && "name" in entry && "value" in entry) {
        pairs.push([String((entry as { name: unknown }).name), String((entry as { value: unknown }).value)]);
      }
    }
    return pairs;
  } catch {
    return [];
  }
}

function headersToText(pairs: [string, string][]): string {
  return pairs.map(([k, v]) => `${k}: ${v}`).join("\r\n");
}

/** Whether evaluating `filter` requires header/body columns from SQLite. */
export function filterNeedsDeepColumns(filter: SiteMapFilter): boolean {
  if (filter.mode === "script") return true;
  if (filter.settings.searchTerm.trim().length > 0) return true;
  if (filter.settings.onlyParameterized) return true;
  return false;
}

// ---------------- Settings evaluator ----------------

export interface SearchMatcherResult {
  test: (haystack: string) => boolean;
  error?: string;
}

export function compileSearchMatcher(
  term: string,
  opts: { regex: boolean; caseSensitive: boolean },
): SearchMatcherResult {
  const trimmed = term;
  if (!trimmed) return { test: () => true };
  if (opts.regex) {
    try {
      const re = new RegExp(trimmed, opts.caseSensitive ? "" : "i");
      return { test: (s) => re.test(s) };
    } catch (err) {
      return {
        test: () => false,
        error: err instanceof Error ? err.message : "Invalid regular expression",
      };
    }
  }
  if (opts.caseSensitive) {
    return { test: (s) => s.includes(trimmed) };
  }
  const needle = trimmed.toLowerCase();
  return { test: (s) => s.toLowerCase().includes(needle) };
}

function rowHasParameters(row: SiteMapCandidateRow): boolean {
  if (row.query && row.query.trim().length > 0) return true;
  if (row.url.includes("?")) return true;
  const body = (row.req_body_text ?? "").trim();
  if (body.length > 0 && (body.includes("=") || body.startsWith("{") || body.startsWith("[") || body.includes("name=\""))) {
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

export function evaluateSettingsRow(
  row: SiteMapCandidateRow,
  settings: SiteMapFilterSettings,
  searchMatcher?: SearchMatcherResult,
  isInScope?: (url: string) => boolean,
): boolean {
  // 1. Request type
  if (!settings.includeScannerFuzzer && (row.source === "scan" || row.source === "fuzz")) {
    return false;
  }
  if (settings.onlyInScope) {
    if (row.error && row.error.startsWith("out of scope")) return false;
    if (isInScope && !isInScope(row.url)) return false;
  }
  if (settings.onlyRequested && (row.status == null || row.status === 0)) {
    return false;
  }
  if (settings.onlyParameterized && !rowHasParameters(row)) {
    return false;
  }
  if (settings.hideNotFound && row.status === 404) {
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

  // 3. MIME type
  const bucket = classifyMimeBucket(row.resp_content_type, row.path);
  if (bucket === "html" && !settings.mimeHtml) return false;
  if (bucket === "script" && !settings.mimeScript) return false;
  if (bucket === "xml" && !settings.mimeXml) return false;
  if (bucket === "css" && !settings.mimeCss) return false;
  if (bucket === "otherText" && !settings.mimeOtherText) return false;
  if (bucket === "images" && !settings.mimeImages) return false;
  if (bucket === "otherBinary" && !settings.mimeOtherBinary) return false;
  if (bucket === "json" && !settings.mimeJson) return false;

  // 4. File extensions
  const ext = extractPathExtension(row.path);
  if (settings.extShowOnlyEnabled) {
    const allowed = parseExtensionList(settings.extShowOnly);
    if (allowed.size > 0 && (!ext || !allowed.has(ext))) return false;
  }
  if (settings.extHideEnabled) {
    const hidden = parseExtensionList(settings.extHide);
    if (hidden.size > 0 && ext && hidden.has(ext)) return false;
  }

  // 5. Annotations
  if (settings.onlyWithNotes && !(row.note && row.note.trim().length > 0)) {
    return false;
  }
  if (settings.onlyHighlighted) {
    const tags = parseTagsArray(row.tags);
    if (highlightColorFromTags(tags) === "none") return false;
  }

  // 6. Search term
  if (settings.searchTerm.trim().length > 0) {
    const matcher =
      searchMatcher ??
      compileSearchMatcher(settings.searchTerm, {
        regex: settings.searchRegex,
        caseSensitive: settings.searchCaseSensitive,
      });
    if (matcher.error) return false;
    const hit = matcher.test(rowSearchCorpus(row));
    if (settings.searchNegative ? hit : !hit) return false;
  }

  return true;
}

// ---------------- Summary & badge helpers ----------------

export function countActiveSiteMapFilters(filter: SiteMapFilter): number {
  if (filter.mode === "script") return 1;
  const s = filter.settings;
  let n = 0;
  if (s.onlyRequested) n++;
  if (s.onlyParameterized) n++;
  if (s.hideNotFound) n++;
  if (s.includeScannerFuzzer) n++;
  if (!s.onlyInScope) n++;
  if (
    !s.mimeHtml ||
    !s.mimeScript ||
    !s.mimeXml ||
    !s.mimeCss ||
    !s.mimeOtherText ||
    !s.mimeImages ||
    !s.mimeOtherBinary ||
    !s.mimeJson
  ) {
    n++;
  }
  if (!s.status2xx || !s.status3xx || !s.status4xx || !s.status5xx) n++;
  if (s.hideEmptyFolders) n++;
  if (s.searchTerm.trim()) n++;
  if (s.extShowOnlyEnabled && s.extShowOnly.trim()) n++;
  if (s.extHideEnabled && s.extHide.trim()) n++;
  if (s.onlyWithNotes) n++;
  if (s.onlyHighlighted) n++;
  return n;
}

export function summarizeSiteMapFilter(filter: SiteMapFilter): string {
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

  parts.push(s.onlyInScope ? "In-scope only" : "All hosts");
  if (s.onlyRequested) parts.push("Requested only");
  if (s.onlyParameterized) parts.push("Parameterized only");
  if (s.hideNotFound) parts.push("Hide 404s");
  if (s.includeScannerFuzzer) parts.push("Include scan/fuzz");

  const mimes: [boolean, string][] = [
    [s.mimeHtml, "HTML"],
    [s.mimeScript, "Script"],
    [s.mimeXml, "XML"],
    [s.mimeCss, "CSS"],
    [s.mimeOtherText, "Other text"],
    [s.mimeImages, "Images"],
    [s.mimeOtherBinary, "Binary"],
    [s.mimeJson, "JSON"],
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
  if (s.hideEmptyFolders) parts.push("Hide empty folders");

  return parts.join("; ");
}

// ---------------- Convert Settings -> Bambda Script ----------------

function quoteJs(s: string): string {
  return JSON.stringify(s);
}

export function convertSettingsToBambdaScript(settings: SiteMapFilterSettings): string {
  const lines: string[] = [
    "// Converted from Site map Settings filter (Burp Bambda compatible)",
    "var rr = node.requestResponse();",
    "var req = rr.request();",
  ];

  if (settings.onlyInScope) {
    lines.push("if (!req.isInScope()) return false;");
  }
  if (!settings.includeScannerFuzzer) {
    lines.push('if (node.source().equals("scan") || node.source().equals("fuzz")) return false;');
  }
  if (settings.onlyRequested) {
    lines.push("if (!rr.hasResponse()) return false;");
  }
  if (settings.onlyParameterized) {
    lines.push("if (!req.hasParameters()) return false;");
  }
  if (settings.hideNotFound) {
    lines.push("if (rr.hasResponse() && rr.response().statusCode() == 404) return false;");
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
      const checks = classes.map((c) => `rr.response().isStatusCodeClass(${c})`).join(" || ");
      lines.push(`if (rr.hasResponse() && !(${checks})) return false;`);
    }
  }

  const allMimesOn =
    settings.mimeHtml &&
    settings.mimeScript &&
    settings.mimeXml &&
    settings.mimeCss &&
    settings.mimeOtherText &&
    settings.mimeImages &&
    settings.mimeOtherBinary &&
    settings.mimeJson;
  if (!allMimesOn) {
    const allowed: string[] = [];
    if (settings.mimeHtml) allowed.push("MimeType.HTML");
    if (settings.mimeScript) allowed.push("MimeType.SCRIPT");
    if (settings.mimeXml) allowed.push("MimeType.XML");
    if (settings.mimeCss) allowed.push("MimeType.CSS");
    if (settings.mimeOtherText) allowed.push("MimeType.PLAIN_TEXT");
    if (settings.mimeImages) allowed.push("MimeType.IMAGE_UNKNOWN");
    if (settings.mimeOtherBinary) allowed.push("MimeType.APPLICATION_UNKNOWN");
    if (settings.mimeJson) allowed.push("MimeType.JSON");
    if (allowed.length === 0) {
      lines.push("return false;");
    } else {
      lines.push("if (rr.hasResponse()) {");
      lines.push("  var mime = String(rr.response().statedMimeType());");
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
    lines.push("if (!rr.annotations().hasNotes()) return false;");
  }
  if (settings.onlyHighlighted) {
    lines.push("if (!rr.annotations().hasHighlightColor()) return false;");
  }

  if (settings.searchTerm.trim()) {
    const term = settings.searchTerm;
    const caseSens = settings.searchCaseSensitive ? "true" : "false";
    const expr = settings.searchRegex
      ? `rr.contains(Pattern.compile(${quoteJs(term)}${settings.searchCaseSensitive ? "" : ", Pattern.CASE_INSENSITIVE"}))`
      : `rr.contains(${quoteJs(term)}, ${caseSens})`;
    lines.push(settings.searchNegative ? `if (${expr}) return false;` : `if (!${expr}) return false;`);
  }

  lines.push("return true;");
  return lines.join("\n") + "\n";
}

// ---------------- Burp Bambda Montoya Runtime Shim ----------------

export const StatusCodeClass = {
  CLASS_1XX_INFORMATIONAL: "1xx",
  CLASS_2XX_SUCCESS: "2xx",
  CLASS_3XX_REDIRECTION: "3xx",
  CLASS_4XX_CLIENT_ERRORS: "4xx",
  CLASS_5XX_SERVER_ERRORS: "5xx",
} as const;

export const MimeType = {
  HTML: "HTML",
  SCRIPT: "SCRIPT",
  XML: "XML",
  CSS: "CSS",
  JSON: "JSON",
  PLAIN_TEXT: "PLAIN_TEXT",
  IMAGE_UNKNOWN: "IMAGE_UNKNOWN",
  IMAGE_JPEG: "IMAGE_JPEG",
  IMAGE_GIF: "IMAGE_GIF",
  IMAGE_PNG: "IMAGE_PNG",
  IMAGE_SVG_XML: "IMAGE_SVG_XML",
  APPLICATION_UNKNOWN: "APPLICATION_UNKNOWN",
  UNRECOGNIZED: "UNRECOGNIZED",
  NONE: "NONE",
} as const;

export const HighlightColor = {
  NONE: "NONE",
  RED: "RED",
  ORANGE: "ORANGE",
  YELLOW: "YELLOW",
  GREEN: "GREEN",
  CYAN: "CYAN",
  BLUE: "BLUE",
  PINK: "PINK",
  MAGENTA: "MAGENTA",
  GRAY: "GRAY",
} as const;

interface BambdaRegExp extends RegExp {
  pattern: () => string;
  matcher: (input: unknown) => {
    find: () => boolean;
    matches: () => boolean;
    group: (idx?: number) => string | null;
  };
}

function decorateRegex(re: RegExp): BambdaRegExp {
  const b = re as BambdaRegExp;
  b.pattern = () => re.source;
  b.matcher = (input: unknown) => {
    const text = String(input ?? "");
    let lastMatch: RegExpExecArray | null = null;
    return {
      find: () => {
        const clone = new RegExp(re.source, re.flags.replace(/g/g, ""));
        lastMatch = clone.exec(text);
        return lastMatch !== null;
      },
      matches: () => {
        const clone = new RegExp(`^(?:${re.source})$`, re.flags.replace(/g/g, ""));
        lastMatch = clone.exec(text);
        return lastMatch !== null;
      },
      group: (idx = 0) => (lastMatch && idx < lastMatch.length ? (lastMatch[idx] ?? null) : null),
    };
  };
  return b;
}

export const BambdaPattern = {
  CASE_INSENSITIVE: 2,
  MULTILINE: 8,
  DOTALL: 32,
  compile(regex: string, flags = 0): BambdaRegExp {
    let f = "";
    if (flags & 2) f += "i";
    if (flags & 8) f += "m";
    if (flags & 32) f += "s";
    return decorateRegex(new RegExp(regex, f));
  },
};

function bucketToMimeType(bucket: MimeBucket): string {
  switch (bucket) {
    case "html":
      return MimeType.HTML;
    case "script":
      return MimeType.SCRIPT;
    case "xml":
      return MimeType.XML;
    case "css":
      return MimeType.CSS;
    case "json":
      return MimeType.JSON;
    case "images":
      return MimeType.IMAGE_UNKNOWN;
    case "otherBinary":
      return MimeType.APPLICATION_UNKNOWN;
    default:
      return MimeType.PLAIN_TEXT;
  }
}

function testPatternOrTerm(haystack: string, patternOrTerm: string | RegExp, caseSensitive = true): boolean {
  if (patternOrTerm instanceof RegExp) {
    return patternOrTerm.test(haystack);
  }
  const needle = String(patternOrTerm ?? "");
  if (!needle) return true;
  return caseSensitive ? haystack.includes(needle) : haystack.toLowerCase().includes(needle.toLowerCase());
}

/**
 * Wraps a JavaScript string with Java String method shims (`contains`, `equals`, `equalsIgnoreCase`,
 * `isEmpty`, `isBlank`, `length`, `matches`) via a boxed String object so both Java Bambda scripts
 * (`bodyToString().contains("visibility=")`) and JS expressions (`bodyToString().includes("foo")`)
 * work seamlessly without polluting `String.prototype`.
 */
export function javaStr(value: string): string {
  const raw = String(value ?? "");
  const s = new String(raw);
  Object.defineProperties(s, {
    contains: { value: (sub: unknown) => raw.includes(String(sub ?? "")) },
    equals: { value: (other: unknown) => raw === String(other ?? "") },
    equalsIgnoreCase: { value: (other: unknown) => raw.toLowerCase() === String(other ?? "").toLowerCase() },
    isEmpty: { value: () => raw.length === 0 },
    isBlank: { value: () => raw.trim().length === 0 },
    matches: {
      value: (regex: string | RegExp) => {
        const re = regex instanceof RegExp ? regex : new RegExp(`^(?:${regex})$`);
        return re.test(raw);
      },
    },
    toLowerCase: { value: () => javaStr(raw.toLowerCase()) },
    toUpperCase: { value: () => javaStr(raw.toUpperCase()) },
    trim: { value: () => javaStr(raw.trim()) },
    substring: { value: (a: number, b?: number) => javaStr(raw.substring(a, b)) },
    slice: { value: (a?: number, b?: number) => javaStr(raw.slice(a, b)) },
    replace: {
      value: (search: string | RegExp, repl: string) => javaStr(raw.replace(search, repl)),
    },
    replaceAll: {
      value: (search: string | RegExp, repl: string) =>
        javaStr(search instanceof RegExp ? raw.replace(search, repl) : raw.replace(new RegExp(search, "g"), repl)),
    },
  });
  return s as unknown as string;
}

export function createSiteMapNode(row: SiteMapCandidateRow, isInScope?: (url: string) => boolean) {
  const reqHeaders = parseHeadersPairs(row.req_headers);
  const respHeaders = parseHeadersPairs(row.resp_headers);
  const reqBody = row.req_body_text ?? "";
  const respBody = row.resp_body_text ?? "";
  const reqRaw = `${row.method} ${row.path}${row.query ? `?${row.query}` : ""} HTTP/1.1\r\n${headersToText(reqHeaders)}\r\n\r\n${reqBody}`;
  const respRaw =
    row.status != null
      ? `HTTP/1.1 ${row.status}\r\n${headersToText(respHeaders)}\r\n\r\n${respBody}`
      : "";
  const tags = parseTagsArray(row.tags);
  const hlColor = highlightColorFromTags(tags);
  const hlUpper = hlColor === "none" ? HighlightColor.NONE : hlColor.toUpperCase();
  const inScope = !(row.error && row.error.startsWith("out of scope")) && (isInScope ? isInScope(row.url) : true);
  const hasResp = row.status != null && row.status > 0;
  const mimeStr = bucketToMimeType(classifyMimeBucket(row.resp_content_type, row.path));
  const ext = extractPathExtension(row.path);

  const findHeader = (pairs: [string, string][], name: string): string | null => {
    const low = name.toLowerCase();
    const hit = pairs.find(([k]) => k.toLowerCase() === low);
    return hit ? hit[1] : null;
  };

  const toHeaderObjs = (pairs: [string, string][]) =>
    pairs.map(([name, value]) => ({
      name: () => javaStr(name),
      value: () => javaStr(value),
      toString: () => `${name}: ${value}`,
    }));

  const parseParams = () => {
    const list: { name: () => string; value: () => string; type: () => string }[] = [];
    if (row.query) {
      for (const [k, v] of new URLSearchParams(row.query)) {
        list.push({ name: () => javaStr(k), value: () => javaStr(v), type: () => javaStr("URL") });
      }
    }
    const ct = (findHeader(reqHeaders, "content-type") ?? "").toLowerCase();
    if (ct.includes("application/x-www-form-urlencoded") && reqBody) {
      for (const [k, v] of new URLSearchParams(reqBody)) {
        list.push({ name: () => javaStr(k), value: () => javaStr(v), type: () => javaStr("BODY") });
      }
    }
    return list;
  };

  const requestObj = {
    url: () => javaStr(row.url),
    path: () => javaStr(row.path + (row.query ? `?${row.query}` : "")),
    pathWithoutQuery: () => javaStr(row.path),
    query: () => javaStr(row.query ?? ""),
    method: () => javaStr(row.method),
    host: () => javaStr(row.host),
    port: () => row.port,
    scheme: () => javaStr(row.scheme),
    fileExtension: () => javaStr(ext),
    isInScope: () => inScope,
    hasParameters: () => rowHasParameters(row),
    parameters: () => parseParams(),
    parameterValue: (name: string) => {
      const p = parseParams().find((x) => x.name().toString() === name);
      return p ? p.value() : null;
    },
    hasHeader: (name: string, value?: string) => {
      const val = findHeader(reqHeaders, name);
      if (val === null) return false;
      return value === undefined ? true : val.toLowerCase().includes(value.toLowerCase());
    },
    headerValue: (name: string) => {
      const val = findHeader(reqHeaders, name);
      return val === null ? null : javaStr(val);
    },
    headers: () => toHeaderObjs(reqHeaders),
    bodyToString: () => javaStr(reqBody),
    body: () => javaStr(reqBody),
    toString: () => javaStr(reqRaw),
    contains: (term: string | RegExp, caseSensitive = true) => testPatternOrTerm(reqRaw, term, caseSensitive),
  };

  const statusCode = row.status ?? 0;
  const responseObj = {
    statusCode: () => statusCode,
    isStatusCodeClass: (cls: string) => {
      if (!hasResp) return false;
      if (cls === StatusCodeClass.CLASS_1XX_INFORMATIONAL) return statusCode >= 100 && statusCode < 200;
      if (cls === StatusCodeClass.CLASS_2XX_SUCCESS) return statusCode >= 200 && statusCode < 300;
      if (cls === StatusCodeClass.CLASS_3XX_REDIRECTION) return statusCode >= 300 && statusCode < 400;
      if (cls === StatusCodeClass.CLASS_4XX_CLIENT_ERRORS) return statusCode >= 400 && statusCode < 500;
      if (cls === StatusCodeClass.CLASS_5XX_SERVER_ERRORS) return statusCode >= 500 && statusCode < 600;
      return false;
    },
    mimeType: () => javaStr(mimeStr),
    statedMimeType: () => javaStr(mimeStr),
    inferredMimeType: () => javaStr(mimeStr),
    contentType: () => javaStr(row.resp_content_type ?? ""),
    hasHeader: (name: string, value?: string) => {
      const val = findHeader(respHeaders, name);
      if (val === null) return false;
      return value === undefined ? true : val.toLowerCase().includes(value.toLowerCase());
    },
    headerValue: (name: string) => {
      const val = findHeader(respHeaders, name);
      return val === null ? null : javaStr(val);
    },
    headers: () => toHeaderObjs(respHeaders),
    bodyToString: () => javaStr(respBody),
    body: () => javaStr(respBody),
    bodyLength: () => row.resp_body_length ?? respBody.length,
    toString: () => javaStr(respRaw),
    contains: (term: string | RegExp, caseSensitive = true) => testPatternOrTerm(respRaw, term, caseSensitive),
  };

  const annotationsObj = {
    notes: () => javaStr(row.note ?? ""),
    hasNotes: () => Boolean(row.note && row.note.trim().length > 0),
    highlightColor: () => javaStr(hlUpper),
    hasHighlightColor: () => hlColor !== "none",
  };

  const requestResponseObj = {
    request: () => requestObj,
    response: () => responseObj,
    hasResponse: () => hasResp,
    annotations: () => annotationsObj,
    contains: (term: string | RegExp, caseSensitive = true) =>
      testPatternOrTerm(reqRaw + "\n" + respRaw, term, caseSensitive),
    timingData: () => null,
  };

  return {
    id: () => row.id,
    url: () => javaStr(row.url),
    source: () => javaStr(row.source),
    title: () => javaStr(row.title ?? ""),
    tags: () => tags,
    requestResponse: () => requestResponseObj,
    request: () => requestObj,
    response: () => responseObj,
    annotations: () => annotationsObj,
    hasResponse: () => hasResp,
  };
}

export const BAMBDA_UTILITIES = {
  base64Utils: () => ({
    decode: (s: string) => {
      try {
        return javaStr(atob(String(s)));
      } catch {
        return javaStr("");
      }
    },
    encode: (s: string) => {
      try {
        return javaStr(btoa(String(s)));
      } catch {
        return javaStr("");
      }
    },
  }),
  urlUtils: () => ({
    decode: (s: string) => {
      try {
        return javaStr(decodeURIComponent(String(s)));
      } catch {
        return javaStr(String(s));
      }
    },
    encode: (s: string) => javaStr(encodeURIComponent(String(s))),
  }),
  stringUtils: () => ({
    containsIgnoreCase: (s: string, sub: string) =>
      String(s ?? "").toLowerCase().includes(String(sub ?? "").toLowerCase()),
    isEmpty: (s: string | null | undefined) => !s || String(s).length === 0,
    trim: (s: string) => javaStr(String(s ?? "").trim()),
    toLowerCase: (s: string) => javaStr(String(s ?? "").toLowerCase()),
    toUpperCase: (s: string) => javaStr(String(s ?? "").toUpperCase()),
  }),
};

// ---------------- Burp Bambda Java-to-JS Transpiler ----------------

/**
 * Light-weight transpiler that converts common Burp Bambda Java constructs into valid JavaScript
 * while leaving valid JavaScript intact (comments and string literals are preserved verbatim).
 */
export function transpileBambdaToJs(source: string): string {
  // Tokenize into strings, comments, and code segments so we never mutate string contents.
  const tokens: { kind: "code" | "raw"; text: string }[] = [];
  let i = 0;
  let codeStart = 0;
  const pushCode = (end: number) => {
    if (end > codeStart) tokens.push({ kind: "code", text: source.slice(codeStart, end) });
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      pushCode(i);
      const nl = source.indexOf("\n", i + 2);
      const end = nl < 0 ? source.length : nl + 1;
      tokens.push({ kind: "raw", text: source.slice(i, end) });
      i = end;
      codeStart = i;
      continue;
    }
    if (ch === "/" && next === "*") {
      pushCode(i);
      const close = source.indexOf("*/", i + 2);
      const end = close < 0 ? source.length : close + 2;
      tokens.push({ kind: "raw", text: source.slice(i, end) });
      i = end;
      codeStart = i;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      pushCode(i);
      const quote = ch;
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") {
          j += 2;
          continue;
        }
        if (source[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ kind: "raw", text: source.slice(i, j) });
      i = j;
      codeStart = i;
      continue;
    }
    i++;
  }
  pushCode(source.length);

  const javaTypeNames =
    "(?:String|boolean|Boolean|int|Integer|long|Long|double|Double|float|Float|short|Short|byte|char|Object|Pattern|Matcher|HttpRequest|HttpResponse|HttpRequestResponse|Annotations|MimeType|StatusCodeClass|HighlightColor|List<[^>]+>|Set<[^>]+>|Map<[^>]+>)";
  const declRe = new RegExp(`(^|[;{}()\\n\\r]\\s*)(?:final\\s+)?${javaTypeNames}\\s+([A-Za-z_$][\\w$]*)\\s*=`, "g");
  const forEachRe = new RegExp(`for\\s*\\(\\s*(?:final\\s+)?(?:var|${javaTypeNames})\\s+([A-Za-z_$][\\w$]*)\\s*:\\s*`, "g");
  const importLineRe = /^\s*import\s+[\w.*]+\s*;\s*$/gm;

  const transformed = tokens
    .map((tok) => {
      if (tok.kind === "raw") return tok.text;
      let c = tok.text;
      // Strip Java `import ...;` lines (e.g. `import java.util.regex.Pattern;`)
      c = c.replace(importLineRe, "");
      // Convert Java enhanced-for loops: `for (var h : headers)` -> `for (const h of headers)`
      c = c.replace(forEachRe, "for (const $1 of ");
      // Convert Java typed variable declarations: `String body = ...` -> `let body = ...`
      c = c.replace(declRe, "$1let $2 =");
      // Convert `.length()` method calls on Java Strings to `.length`
      c = c.replace(/\.length\s*\(\s*\)/g, ".length");
      // Convert `String.valueOf(x)` -> `String(x)`
      c = c.replace(/\bString\.valueOf\s*\(/g, "String(");
      // Convert `Objects.equals(a, b)` -> `(String(a) === String(b))`
      c = c.replace(/\bObjects\.equals\s*\(/g, "__bambdaEquals(");
      // Convert `Pattern.compile(` -> `Pattern.compile(` (provided in scope)
      return c;
    })
    .join("");

  return transformed;
}

export interface CompiledSiteMapScript {
  fn: ((row: SiteMapCandidateRow) => boolean) | null;
  error: string | null;
  transpiled: string;
}

export function compileSiteMapScript(code: string, isInScope?: (url: string) => boolean): CompiledSiteMapScript {
  const trimmed = code.trim();
  if (!trimmed) {
    return { fn: () => true, error: null, transpiled: "return true;" };
  }
  const transpiled = transpileBambdaToJs(trimmed);
  try {
    // eslint-disable-next-line no-new-func
    const runner = new Function(
      "node",
      "utilities",
      "StatusCodeClass",
      "MimeType",
      "HighlightColor",
      "Pattern",
      "__bambdaEquals",
      `"use strict";\n${transpiled}`,
    ) as (
      node: ReturnType<typeof createSiteMapNode>,
      utilities: typeof BAMBDA_UTILITIES,
      statusCodeClass: typeof StatusCodeClass,
      mimeType: typeof MimeType,
      highlightColor: typeof HighlightColor,
      pattern: typeof BambdaPattern,
      bambdaEquals: (a: unknown, b: unknown) => boolean,
    ) => unknown;

    const eq = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "");
    const fn = (row: SiteMapCandidateRow): boolean => {
      const node = createSiteMapNode(row, isInScope);
      return Boolean(runner(node, BAMBDA_UTILITIES, StatusCodeClass, MimeType, HighlightColor, BambdaPattern, eq));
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

export interface SiteMapFilterEvalResult {
  matched: SiteMapCandidateRow[];
  matchedIds: Set<number>;
  total: number;
  error: string | null;
  runtimeErrors: number;
}

export function evaluateSiteMapFilterRows(
  rows: readonly SiteMapCandidateRow[],
  filter: SiteMapFilter,
  isInScope?: (url: string) => boolean,
): SiteMapFilterEvalResult {
  if (filter.mode === "script") {
    const compiled = compileSiteMapScript(filter.script, isInScope);
    if (compiled.error || !compiled.fn) {
      return {
        matched: [],
        matchedIds: new Set(),
        total: rows.length,
        error: compiled.error ?? "Failed to compile script",
        runtimeErrors: 0,
      };
    }
    const matched: SiteMapCandidateRow[] = [];
    const matchedIds = new Set<number>();
    let runtimeErrors = 0;
    let firstRuntimeErr: string | null = null;
    for (const row of rows) {
      try {
        if (compiled.fn(row)) {
          matched.push(row);
          matchedIds.add(row.id);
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
      matchedIds,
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
      matchedIds: new Set(),
      total: rows.length,
      error: `Invalid regex: ${matcher.error}`,
      runtimeErrors: 0,
    };
  }

  const matched: SiteMapCandidateRow[] = [];
  const matchedIds = new Set<number>();
  for (const row of rows) {
    if (evaluateSettingsRow(row, filter.settings, matcher, isInScope)) {
      matched.push(row);
      matchedIds.add(row.id);
    }
  }
  return {
    matched,
    matchedIds,
    total: rows.length,
    error: null,
    runtimeErrors: 0,
  };
}

// ---------------- Built-in Preset Scripts ----------------

export const BUILT_IN_SITEMAP_SCRIPTS: SavedSiteMapScript[] = [
  {
    id: "builtin-secrets",
    name: "Secrets & tokens in responses",
    description: "Finds JWTs, API keys, AWS/Stripe keys, or bearer tokens in response bodies.",
    builtIn: true,
    code: `// Matches responses containing likely tokens, JWTs, or secret keys
if (!node.requestResponse().hasResponse()) return false;
String body = node.requestResponse().response().bodyToString();
Pattern secretRe = Pattern.compile("(eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}|AKIA[0-9A-Z]{16}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35}|api[_-]?key\\"?:\\s*\\"[A-Za-z0-9_\\-]{12,}|client_secret)", Pattern.CASE_INSENSITIVE);
return secretRe.matcher(body).find();
`,
  },
  {
    id: "builtin-api-graphql",
    name: "API & GraphQL endpoints",
    description: "Shows JSON responses and /api/ or /graphql endpoints.",
    builtIn: true,
    code: `// Show JSON responses, /api/ paths, or GraphQL calls
var rr = node.requestResponse();
var path = rr.request().path().toLowerCase();
if (path.contains("/api/") || path.contains("graphql")) return true;
return rr.hasResponse() && rr.response().statedMimeType().equals(MimeType.JSON);
`,
  },
  {
    id: "builtin-auth-errors",
    name: "401 / 403 Auth boundaries",
    description: "Finds unauthorized or forbidden endpoints worth testing for IDOR / auth bypass.",
    builtIn: true,
    code: `// Show 401 Unauthorized and 403 Forbidden responses
var rr = node.requestResponse();
if (!rr.hasResponse()) return false;
int code = rr.response().statusCode();
return code == 401 || code == 403;
`,
  },
  {
    id: "builtin-js-routes",
    name: "JavaScript bundles & sourcemaps",
    description: "Shows JS files, .map files, and script responses for recon.",
    builtIn: true,
    code: `// Show JavaScript assets and sourcemaps
var rr = node.requestResponse();
String ext = rr.request().fileExtension().toLowerCase();
if (ext.equals("js") || ext.equals("mjs") || ext.equals("map")) return true;
return rr.hasResponse() && rr.response().statedMimeType().equals(MimeType.SCRIPT);
`,
  },
  {
    id: "builtin-mutations",
    name: "State-changing requests (POST/PUT/PATCH/DELETE)",
    description: "Highlights write operations and parameterized mutations.",
    builtIn: true,
    code: `// Show POST, PUT, PATCH, DELETE requests (in-scope)
var req = node.requestResponse().request();
if (!req.isInScope()) return false;
String m = req.method().toUpperCase();
return m.equals("POST") || m.equals("PUT") || m.equals("PATCH") || m.equals("DELETE");
`,
  },
  {
    id: "builtin-annotated",
    name: "Annotated or highlighted items",
    description: "Shows only requests that have a note or highlight color.",
    builtIn: true,
    code: `// Show only items with notes or highlight colors
var ann = node.requestResponse().annotations();
return ann.hasNotes() || ann.hasHighlightColor();
`,
  },
];
