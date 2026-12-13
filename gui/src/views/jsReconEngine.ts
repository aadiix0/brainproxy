// Erasable TypeScript JS recon & static analysis engine.
// Mirrors `crates/core/src/js_recon.rs` so the GUI helpers, unit tests, and Vite dev bridge
// share identical LinkFinder + GAP + JS Miner + DOM XSS / postMessage extraction semantics.

export interface JsConfig {
  links: boolean;
  params: boolean;
  words: boolean;
  secrets: boolean;
  sinks: boolean;
  include_inline: boolean;
  sync_findings: boolean;
  notify_endpoints: boolean;
  exclude_patterns: string[];
  exclude_extensions: string[];
}

export interface JsDomainSummary {
  origin: string;
  scheme: string;
  host: string;
  port: number;
  file_count: number;
  endpoint_count: number;
  param_count: number;
  special_param_count: number;
  secret_count: number;
  sink_count: number;
}

export interface JsFileRecord {
  id: number;
  history_id: number;
  scheme: string;
  host: string;
  port: number;
  url: string;
  path: string;
  referer: string | null;
  content_type: string | null;
  status: number | null;
  body_sha256: string;
  is_inline: boolean;
  inline_index: number;
  is_vendor: boolean;
  byte_length: number;
  endpoint_count: number;
  param_count: number;
  special_param_count: number;
  word_count: number;
  secret_count: number;
  sink_count: number;
  analyzed_at: string;
}

export interface JsEndpointItem {
  id: number;
  js_file_id: number;
  value: string;
  kind: "api" | "relative" | "full_url" | "websocket" | "graphql" | string;
  http_method: string | null;
  sources: "linkfinder" | "gap" | "both" | string;
  byte_offset: number;
  occurrences: number;
  file_url: string;
  file_path: string;
  host: string;
  scheme: string;
  port: number;
  referer: string | null;
  history_id: number;
}

export interface JsParamItem {
  id: number;
  js_file_id: number;
  name: string;
  context: "query" | "json" | "body" | "cookie" | "header" | "form" | "js" | string;
  suspected_tags: string[];
  sources: string;
  byte_offset: number;
  occurrences: number;
  file_url: string;
  file_path: string;
  host: string;
  referer: string | null;
  history_id: number;
}

export interface JsWordItem {
  word: string;
  occurrences: number;
  files: number;
}

export interface JsFindingItem {
  id: number;
  js_file_id: number;
  category: "secret" | "cloud" | "subdomain" | "sourcemap" | "dom_sink" | "postmessage" | string;
  rule_id: string;
  rule_name: string;
  severity: "high" | "medium" | "low" | "info" | string;
  confidence: "high" | "medium" | "low" | string;
  entropy: number | null;
  match_value: string;
  match_preview: string;
  detail_note: string;
  byte_offset: number;
  finding_id: number | null;
  file_url: string;
  file_path: string;
  host: string;
  referer: string | null;
  history_id: number;
}

export interface JsContextLine {
  num: number;
  text: string;
  is_match: boolean;
}

export interface JsContextSnippet {
  file_id: number;
  history_id: number;
  url: string;
  referer: string | null;
  is_inline: boolean;
  match_line: number;
  lines: JsContextLine[];
}

export interface JsScanAlert {
  file_id: number;
  url: string;
  category: string;
  rule_name: string;
  severity: string;
  match_preview: string;
  byte_offset: number;
}

export interface JsScanReport {
  scanned_history: number;
  files_analyzed: number;
  endpoints_found: number;
  params_found: number;
  findings_found: number;
  synced_findings: number;
  alerts: JsScanAlert[];
}

export const DEFAULT_VENDOR_PATTERNS: readonly string[] = [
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
];

export const DEFAULT_EXCLUDED_EXTENSIONS: readonly string[] = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".ico",
  ".webp",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".css",
  ".scss",
  ".less",
  ".mp4",
  ".mp3",
  ".wav",
  ".webm",
  ".pdf",
  ".zip",
  ".gz",
];

export function defaultJsConfig(): JsConfig {
  return {
    links: true,
    params: true,
    words: true,
    secrets: true,
    sinks: true,
    include_inline: true,
    sync_findings: true,
    notify_endpoints: false,
    exclude_patterns: [...DEFAULT_VENDOR_PATTERNS],
    exclude_extensions: [...DEFAULT_EXCLUDED_EXTENSIONS],
  };
}

const JS_KEYWORDS = new Set([
  "abstract", "arguments", "async", "await", "boolean", "break", "byte", "case", "catch", "char",
  "class", "const", "continue", "debugger", "default", "delete", "do", "double", "else", "enum",
  "eval", "export", "extends", "false", "final", "finally", "float", "for", "function", "goto",
  "if", "implements", "import", "in", "instanceof", "int", "interface", "let", "long", "native",
  "new", "null", "package", "private", "protected", "public", "return", "short", "static", "super",
  "switch", "synchronized", "this", "throw", "throws", "transient", "true", "try", "typeof",
  "undefined", "var", "void", "volatile", "while", "with", "yield", "prototype", "constructor",
  "length", "toString", "valueOf", "hasOwnProperty", "object", "string", "number", "symbol",
  "window", "document", "console", "module", "exports", "require",
]);

export function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  const len = value.length;
  let h = 0;
  for (const c of counts.values()) {
    const p = c / len;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 100) / 100;
}

export function classifySuspectedParam(raw: string): string[] {
  const lower = raw.trim().toLowerCase();
  if (!lower) return [];
  const tags: string[] = [];
  const hasAny = (list: readonly string[]) =>
    list.some((n) => lower === n || lower.endsWith(`_${n}`) || lower.startsWith(`${n}_`));

  if (
    hasAny([
      "redirect", "redirect_uri", "redirect_url", "next", "return", "return_url", "returnto",
      "continue", "dest", "destination", "goto", "rurl", "checkout_url", "callback_url", "forward", "redir",
    ]) ||
    lower.includes("redirect") ||
    lower.includes("returnurl")
  ) {
    tags.push("redirect");
  }
  if (
    hasAny([
      "url", "uri", "webhook", "endpoint", "host", "domain", "proxy", "fetch", "feed",
      "img_url", "avatar_url", "site", "src", "target", "origin", "referer", "referrer",
    ]) ||
    lower.endsWith("url") ||
    lower.endsWith("uri")
  ) {
    tags.push("ssrf");
  }
  if (
    hasAny([
      "id", "user_id", "userid", "uid", "account_id", "account", "order_id", "profile_id",
      "org_id", "tenant_id", "member_id", "invoice_id", "doc_id", "customer_id", "uuid", "owner", "user",
    ])
  ) {
    tags.push("idor");
  }
  if (
    hasAny([
      "file", "filename", "filepath", "path", "doc", "document", "folder", "root",
      "pg", "page", "template", "include", "dir", "view", "layout", "download", "asset",
    ])
  ) {
    tags.push("lfi");
  }
  if (
    hasAny([
      "q", "query", "search", "s", "keyword", "msg", "message", "error", "title",
      "name", "text", "html", "body", "comment", "callback", "jsonp", "label", "desc", "description",
    ])
  ) {
    tags.push("xss");
  }
  if (
    hasAny([
      "sort", "order", "order_by", "sort_by", "filter", "where", "table", "column",
      "field", "limit", "offset", "group", "select", "category", "item",
    ])
  ) {
    tags.push("sqli");
  }
  if (hasAny(["cmd", "command", "exec", "execute", "run", "ping", "shell", "script", "code", "eval", "daemon", "process"])) {
    tags.push("rce");
  }
  if (
    hasAny([
      "token", "api_key", "apikey", "key", "secret", "auth", "jwt", "session", "role",
      "admin", "is_admin", "debug", "preview", "scope", "permission", "permissions",
      "tier", "price", "plan", "password",
    ])
  ) {
    tags.push("auth");
  }
  return tags;
}

export function isVendorScript(url: string, cfg: JsConfig): boolean {
  const lower = url.toLowerCase();
  return cfg.exclude_patterns.some((pat) => {
    const p = pat.trim().toLowerCase();
    return p.length > 0 && lower.includes(p);
  });
}

function isExcludedEndpoint(value: string, cfg: JsConfig): boolean {
  const clean = value.split(/[?#]/)[0].toLowerCase();
  if (clean.length < 2 || clean.length > 260) return true;
  if (["/", "//", "./", "../", "http://", "https://", "ws://", "wss://", "/.", "/.."].includes(clean)) return true;
  if (
    clean.startsWith("http://www.w3.org/") ||
    clean.startsWith("https://www.w3.org/") ||
    clean.startsWith("http://schemas.") ||
    clean.startsWith("https://schemas.") ||
    clean.startsWith("application/") ||
    clean.startsWith("text/") ||
    clean.startsWith("image/") ||
    clean.startsWith("audio/") ||
    clean.startsWith("video/") ||
    clean.startsWith("font/")
  ) {
    return true;
  }
  return cfg.exclude_extensions.some((ext) => {
    const e = ext.trim().toLowerCase();
    return e.length > 0 && clean.endsWith(e);
  });
}

function classifyEndpointKind(value: string): string {
  const lower = value.toLowerCase();
  if (lower.startsWith("ws://") || lower.startsWith("wss://")) return "websocket";
  if (lower.includes("graphql") || lower.includes("/gql")) return "graphql";
  if (lower.startsWith("http://") || lower.startsWith("https://")) return "full_url";
  if (
    lower.includes("/api/") ||
    lower.startsWith("/api") ||
    lower.includes("/v1/") ||
    lower.includes("/v2/") ||
    lower.includes("/v3/") ||
    lower.includes("/rest/") ||
    lower.includes("/rpc/")
  ) {
    return "api";
  }
  return "relative";
}

export function maskSecretPreview(category: string, value: string): string {
  if (category !== "secret" || value.length <= 12) return value;
  return `${value.slice(0, 6)}••••${value.slice(-4)}`;
}

function rootDomain(host: string): string | null {
  const h = host.trim().toLowerCase();
  if (!h || h === "localhost" || /^[0-9.]+$/.test(h) || h.includes(":")) return null;
  const parts = h.split(".").filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
}

export function resolveRelativeUrl(baseUrl: string, rel: string): string {
  if (/^https?:\/\//i.test(rel)) return rel;
  try {
    return new URL(rel, baseUrl).toString();
  } catch {
    return rel;
  }
}

export function decodeInlineSourcemapSources(dataUrl: string): string[] | null {
  const idx = dataUrl.indexOf("base64,");
  if (idx < 0) return null;
  try {
    const raw = dataUrl.slice(idx + 7).trim();
    const decoded =
      typeof Buffer !== "undefined"
        ? Buffer.from(raw, "base64").toString("utf8")
        : atob(raw);
    const parsed = JSON.parse(decoded) as { sources?: unknown };
    if (!Array.isArray(parsed.sources)) return null;
    return parsed.sources.filter((s): s is string => typeof s === "string");
  } catch {
    return null;
  }
}

export function extractInlineScripts(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && out.length < 48) {
    const attrs = (m[1] || "").toLowerCase();
    if (attrs.includes("src=") || attrs.includes("application/ld+json")) continue;
    const body = (m[2] || "").trim();
    if (body.length >= 16) out.push(body);
  }
  return out;
}

export interface RawScriptAnalysis {
  endpoints: {
    value: string;
    kind: string;
    http_method: string | null;
    sources: string;
    byte_offset: number;
    occurrences: number;
  }[];
  params: {
    name: string;
    context: string;
    suspected_tags: string[];
    sources: string;
    byte_offset: number;
    occurrences: number;
  }[];
  words: { word: string; occurrences: number }[];
  findings: {
    category: string;
    rule_id: string;
    rule_name: string;
    severity: string;
    confidence: string;
    entropy: number | null;
    match_value: string;
    detail_note: string;
    byte_offset: number;
  }[];
}

const SECRET_RULES: readonly [string, string, string, RegExp, boolean][] = [
  ["aws_access_key", "AWS Access Key ID", "high", /\b((?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16})\b/g, false],
  ["google_api_key", "Google / Firebase API Key", "medium", /\b(AIza[0-9A-Za-z\-_]{35})\b/g, false],
  ["stripe_live_key", "Stripe Live Secret Key", "high", /\b((?:sk|rk)_live_[0-9a-zA-Z]{24,})\b/g, false],
  ["stripe_pub_key", "Stripe Publishable Key", "low", /\b(pk_live_[0-9a-zA-Z]{24,})\b/g, false],
  ["github_pat", "GitHub Personal Access Token", "high", /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g, false],
  ["gitlab_pat", "GitLab Personal Access Token", "high", /\b(glpat-[A-Za-z0-9\-_]{20,})\b/g, false],
  ["slack_token", "Slack Token", "high", /\b(xox[baprs]-[0-9A-Za-z-]{10,48})\b/g, false],
  ["slack_webhook", "Slack Webhook URL", "high", /(https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{20,})/g, false],
  ["sendgrid_key", "SendGrid API Key", "high", /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/g, false],
  ["twilio_sid", "Twilio Account SID", "medium", /\b(AC[a-f0-9]{32})\b/g, false],
  ["private_key", "Embedded Private Key Block", "high", /(-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----)/g, false],
  ["jwt_token", "Hardcoded JWT Token", "medium", /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, true],
  ["bearer_token", "Hardcoded Bearer Authorization", "high", /["'`]Bearer\s+([A-Za-z0-9._\-+/=]{20,})["'`]/g, true],
];

const DOM_SINK_RULES: readonly [string, string, RegExp][] = [
  ["dom_inner_html", "DOM Sink: innerHTML / outerHTML", /\.(?:innerHTML|outerHTML)\s*\+?=/g],
  ["dom_insert_adj", "DOM Sink: insertAdjacentHTML", /\.insertAdjacentHTML\s*\(/g],
  ["dom_doc_write", "DOM Sink: document.write", /\bdocument\.write(?:ln)?\s*\(/g],
  ["dom_eval", "DOM Sink: eval / Function", /(?:\beval\s*\(|\bnew\s+Function\s*\()/g],
  ["dom_timer_str", "DOM Sink: setTimeout / setInterval string", /\b(?:setTimeout|setInterval)\s*\(\s*(?:["'`]|[^,)]*\+)/g],
  ["dom_location", "DOM Sink: location redirect / open", /(?:\blocation(?:\.href)?\s*=|\blocation\.(?:assign|replace)\s*\(|\bwindow\.open\s*\()/g],
  ["dom_react_html", "DOM Sink: dangerouslySetInnerHTML / v-html", /\b(?:dangerouslySetInnerHTML|v-html)\b/g],
  ["dom_jquery_html", "DOM Sink: jQuery .html() / .append()", /\$\([^)]{1,80}\)\.(?:html|append|prepend|after|before)\s*\(/g],
  ["dom_script_src", "DOM Sink: dynamic script/iframe src", /\b(?:script|iframe|el|elem|node)\.src\s*=/g],
];

const DOM_SOURCES_RE =
  /\b(?:location\.(?:search|hash|href|pathname)|document\.(?:URL|documentURI|referrer|cookie)|window\.name|URLSearchParams|localStorage\.getItem|sessionStorage\.getItem)\b/g;

function extractHandlerWindow(slice: string, start: number, maxLen: number): string {
  const limit = Math.min(slice.length, start + maxLen);
  let depth = 0;
  let opened = false;
  let quote: string | null = null;
  let escaped = false;
  for (let i = start; i < limit; i++) {
    const ch = slice[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
      opened = true;
    } else if (ch === "}") {
      if (depth > 0) depth--;
      if (opened && depth === 0) {
        return slice.slice(start, i + 1);
      }
    }
  }
  return slice.slice(start, limit);
}

export function analyzeScriptText(
  body: string,
  url: string,
  host: string,
  query: string | null,
  reqHeaders: Record<string, string> | null,
  cfg: JsConfig = defaultJsConfig(),
): RawScriptAnalysis {
  const slice = body.length > 4 * 1024 * 1024 ? body.slice(0, 4 * 1024 * 1024) : body;
  const out: RawScriptAnalysis = { endpoints: [], params: [], words: [], findings: [] };

  // 1. Combined Endpoints (LinkFinder + GAP)
  if (cfg.links) {
    const epMap = new Map<
      string,
      { kind: string; method: string | null; lf: boolean; gap: boolean; offset: number; count: number }
    >();
    const addEp = (raw: string, method: string | null, lf: boolean, gap: boolean, offset: number) => {
      const trimmed = raw.trim();
      if (isExcludedEndpoint(trimmed, cfg)) return;
      const cur = epMap.get(trimmed);
      if (cur) {
        if (!cur.method && method) cur.method = method.toUpperCase();
        cur.lf = cur.lf || lf;
        cur.gap = cur.gap || gap;
        cur.offset = Math.min(cur.offset, offset);
        cur.count += 1;
      } else {
        epMap.set(trimmed, {
          kind: classifyEndpointKind(trimmed),
          method: method ? method.toUpperCase() : null,
          lf,
          gap,
          offset,
          count: 1,
        });
      }
    };

    const lfRe =
      /["'`]((?:https?|wss?):\/\/[a-zA-Z0-9._~:/?#[\]@!$&()*+,;=%-]{4,220}|(?:\/|\.\.\/|\.\/)[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.~:${}-]+){0,12}(?:\?[a-zA-Z0-9_=&%./:+~-]+)?|[a-zA-Z0-9_.-]+\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:php|asp|aspx|jsp|json|action|do|cfm|cgi|graphql|gql|map)(?:\?[a-zA-Z0-9_=&%./:+~-]+)?)["'`]/g;
    for (const m of slice.matchAll(lfRe)) {
      if (m[1]) addEp(m[1], null, true, false, (m.index ?? 0) + 1);
    }

    const methRe = /\b(?:axios|http|api|client|request|\$http|\$)\.(get|post|put|delete|patch|head|options)\s*\(\s*["'`]([^"'`\s]{2,220})["'`]/gi;
    for (const m of slice.matchAll(methRe)) {
      if (m[2]) addEp(m[2], m[1], false, true, m.index ?? 0);
    }

    const xhrRe = /\.open\s*\(\s*["'`](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)["'`]\s*,\s*["'`]([^"'`\s]{2,220})["'`]/gi;
    for (const m of slice.matchAll(xhrRe)) {
      if (m[2]) addEp(m[2], m[1], false, true, m.index ?? 0);
    }

    const propRe = /\b(?:url|endpoint|apiUrl|api_url|baseUrl|base_url|path|route|action)\s*[:=]\s*["'`]((?:https?:\/\/|wss?:\/\/|\/)[^"'`\s]{1,220})["'`]/gi;
    for (const m of slice.matchAll(propRe)) {
      if (m[1]) addEp(m[1], null, false, true, m.index ?? 0);
    }

    const fetchRe = /\bfetch\s*\(\s*["'`]([^"'`\s]{2,220})["'`]/g;
    for (const m of slice.matchAll(fetchRe)) {
      if (m[1]) addEp(m[1], "GET", false, true, m.index ?? 0);
    }

    out.endpoints = [...epMap.entries()].map(([value, d]) => ({
      value,
      kind: d.kind,
      http_method: d.method,
      sources: d.lf && d.gap ? "both" : d.lf ? "linkfinder" : "gap",
      byte_offset: d.offset,
      occurrences: d.count,
    }));
  }

  // 2. GAP Parameters + Suspected/Special Tags
  if (cfg.params) {
    const pMap = new Map<string, { name: string; context: string; offset: number; count: number }>();
    const addParam = (name: string, context: string, offset: number) => {
      const n = name.trim();
      if (!n || n.length > 48 || JS_KEYWORDS.has(n)) return;
      const key = `${n}\0${context}`;
      const cur = pMap.get(key);
      if (cur) {
        cur.offset = Math.min(cur.offset, offset);
        cur.count += 1;
      } else {
        pMap.set(key, { name: n, context, offset, count: 1 });
      }
    };

    if (query) {
      for (const part of query.split("&")) {
        const eq = part.indexOf("=");
        if (eq > 0) addParam(part.slice(0, eq), "query", 0);
      }
    }
    if (reqHeaders) {
      for (const [k, v] of Object.entries(reqHeaders)) {
        const lk = k.toLowerCase();
        if (lk === "cookie") {
          for (const part of v.split(";")) {
            const eq = part.indexOf("=");
            if (eq > 0) addParam(part.slice(0, eq), "cookie", 0);
          }
        } else if (lk.startsWith("x-") && lk !== "x-requested-with") {
          addParam(k, "header", 0);
        }
      }
    }

    for (const m of slice.matchAll(/[?&]([a-zA-Z_][a-zA-Z0-9_.-]{0,48})=/g)) {
      if (m[1]) addParam(m[1], "query", m.index ?? 0);
    }
    for (const m of slice.matchAll(/\.(?:append|set|get|delete|has)\s*\(\s*["'`]([a-zA-Z_][a-zA-Z0-9_.-]{0,48})["'`]/g)) {
      if (m[1]) addParam(m[1], "js", m.index ?? 0);
    }
    for (const m of slice.matchAll(/["']([a-zA-Z_][a-zA-Z0-9_-]{1,40})["']\s*:/g)) {
      if (m[1]) addParam(m[1], "json", m.index ?? 0);
    }
    for (const m of slice.matchAll(/<(?:input|select|textarea)\b[^>]*\bname\s*=\s*["']([a-zA-Z0-9_.\[\]-]{1,48})["']/gi)) {
      if (m[1]) addParam(m[1], "form", m.index ?? 0);
    }

    out.params = [...pMap.values()].map((d) => ({
      name: d.name,
      context: d.context,
      suspected_tags: classifySuspectedParam(d.name),
      sources: "gap",
      byte_offset: d.offset,
      occurrences: d.count,
    }));
  }

  // 3. GAP Words Mode
  if (cfg.words) {
    const wc = new Map<string, number>();
    for (const m of slice.matchAll(/\b[a-zA-Z][a-zA-Z0-9_-]{2,39}\b/g)) {
      const tok = m[0];
      if (!JS_KEYWORDS.has(tok)) wc.set(tok, (wc.get(tok) ?? 0) + 1);
    }
    out.words = [...wc.entries()]
      .map(([word, occurrences]) => ({ word, occurrences }))
      .sort((a, b) => b.occurrences - a.occurrences || a.word.localeCompare(b.word))
      .slice(0, 600);
  }

  // 4. JS Miner Secrets, Cloud URLs, Subdomains, Source Maps
  const seenF = new Set<string>();
  const addFinding = (f: RawScriptAnalysis["findings"][number]) => {
    const perSite = f.category === "dom_sink" || f.category === "postmessage";
    const key = perSite
      ? `${f.category}\0${f.rule_id}\0${f.byte_offset}`
      : `${f.category}\0${f.rule_id}\0${f.match_value}`;
    if (seenF.has(key)) return;
    seenF.add(key);
    out.findings.push(f);
  };

  if (cfg.secrets) {
    for (const [ruleId, ruleName, severity, re, checkEntropy] of SECRET_RULES) {
      re.lastIndex = 0;
      for (const m of slice.matchAll(re)) {
        const val = m[1];
        if (!val) continue;
        const ent = shannonEntropy(val);
        if (checkEntropy && ent < 3.4) continue;
        const confidence = !checkEntropy || ent >= 4.2 ? "high" : ent >= 3.7 ? "medium" : "low";
        addFinding({
          category: "secret",
          rule_id: ruleId,
          rule_name: ruleName,
          severity,
          confidence,
          entropy: ent,
          match_value: val,
          detail_note: `Shannon entropy: ${ent.toFixed(2)} bits/char`,
          byte_offset: m.index ?? 0,
        });
      }
    }

    const genSecretRe =
      /\b([a-z0-9_]*(?:api_?key|api_?secret|client_?secret|access_?token|auth_?token|secret_?key|private_?key|signing_?key|db_?pass(?:word)?|app_?secret)[a-z0-9_]*)\s*[:=]\s*["'`]([A-Za-z0-9_+/=.:-]{12,120})["'`]/gi;
    for (const m of slice.matchAll(genSecretRe)) {
      const varName = m[1];
      const val = m[2];
      if (!varName || !val) continue;
      const lv = val.toLowerCase();
      if (lv.includes("example") || lv.includes("placeholder") || lv.includes("your_") || lv.startsWith("http")) continue;
      const ent = shannonEntropy(val);
      if (ent < 3.6) continue;
      const severity = ent >= 4.3 ? "high" : ent >= 3.9 ? "medium" : "low";
      addFinding({
        category: "secret",
        rule_id: "generic_high_entropy_secret",
        rule_name: `High-Entropy Secret (${varName})`,
        severity,
        confidence: severity,
        entropy: ent,
        match_value: val,
        detail_note: `Assigned to \`${varName}\` · Shannon entropy ${ent.toFixed(2)}`,
        byte_offset: m.index ?? 0,
      });
    }

    const cloudRe =
      /https?:\/\/(?:[a-zA-Z0-9.-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com(?:\/[^\s"'`<>]*)?|s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com\/[a-zA-Z0-9._-]+(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.cloudfront\.net(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.blob\.core\.windows\.net(?:\/[^\s"'`<>]*)?|storage\.googleapis\.com\/[a-zA-Z0-9._-]+(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.storage\.googleapis\.com(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.firebaseio\.com(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.firebaseapp\.com(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.digitaloceanspaces\.com(?:\/[^\s"'`<>]*)?|[a-zA-Z0-9.-]+\.aliyuncs\.com(?:\/[^\s"'`<>]*)?)/g;
    for (const m of slice.matchAll(cloudRe)) {
      addFinding({
        category: "cloud",
        rule_id: "cloud_storage_url",
        rule_name: "Cloud Storage / Service URL",
        severity: "info",
        confidence: "high",
        entropy: null,
        match_value: m[0],
        detail_note: "Embedded cloud asset or storage endpoint",
        byte_offset: m.index ?? 0,
      });
    }

    const root = rootDomain(host);
    if (root) {
      const hostRe = /https?:\/\/([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9-]{1,63})+)/g;
      for (const m of slice.matchAll(hostRe)) {
        const h = (m[1] || "").toLowerCase();
        if ((h === root || h.endsWith(`.${root}`)) && h !== host.toLowerCase()) {
          addFinding({
            category: "subdomain",
            rule_id: "passive_subdomain",
            rule_name: "Passive Subdomain Reference",
            severity: "info",
            confidence: "high",
            entropy: null,
            match_value: h,
            detail_note: `Related to target domain \`${root}\``,
            byte_offset: m.index ?? 0,
          });
        }
      }
    }

    const mapRe = /[/@][#@]\s*sourceMappingURL\s*=\s*([^\s"'<>]+)/g;
    for (const m of slice.matchAll(mapRe)) {
      const mapRef = (m[1] || "").trim();
      if (!mapRef) continue;
      if (mapRef.startsWith("data:")) {
        const srcs = decodeInlineSourcemapSources(mapRef);
        addFinding({
          category: "sourcemap",
          rule_id: "inline_sourcemap",
          rule_name: "Inline JavaScript Source Map",
          severity: "low",
          confidence: "high",
          entropy: null,
          match_value: "data:application/json;base64,...",
          detail_note: srcs
            ? `Inline source map (${srcs.length} source files): ${srcs.slice(0, 6).join(", ")}`
            : "Inline base64 source map detected",
          byte_offset: m.index ?? 0,
        });
      } else {
        addFinding({
          category: "sourcemap",
          rule_id: "external_sourcemap",
          rule_name: "JavaScript Source Map Reference",
          severity: "low",
          confidence: "high",
          entropy: null,
          match_value: resolveRelativeUrl(url, mapRef),
          detail_note: `Referenced via sourceMappingURL=${mapRef}`,
          byte_offset: m.index ?? 0,
        });
      }
    }
  }

  // 5. DOM XSS Sinks & postMessage
  if (cfg.sinks) {
    for (const [ruleId, ruleName, re] of DOM_SINK_RULES) {
      re.lastIndex = 0;
      let count = 0;
      for (const m of slice.matchAll(re)) {
        if (count++ >= 25) break;
        const idx = m.index ?? 0;
        const win = slice.slice(Math.max(0, idx - 350), Math.min(slice.length, idx + m[0].length + 350));
        const nearby = [...new Set([...win.matchAll(DOM_SOURCES_RE)].map((s) => s[0]))];
        const preview = slice.slice(idx, Math.min(slice.length, idx + m[0].length + 48)).split(/\r?\n/)[0].trim();
        addFinding({
          category: "dom_sink",
          rule_id: ruleId,
          rule_name: ruleName,
          severity: nearby.length > 0 ? "high" : "medium",
          confidence: nearby.length > 0 ? "high" : "medium",
          entropy: null,
          match_value: preview,
          detail_note:
            nearby.length > 0
              ? `Controllable DOM source nearby: ${nearby.join(", ")}`
              : "Dangerous DOM sink; verify whether untrusted input reaches this assignment",
          byte_offset: idx,
        });
      }
    }

    const pmListenerRe = /(?:\baddEventListener\s*\(\s*["'`]message["'`]|\bonmessage\s*=)/g;
    let pmCount = 0;
    for (const m of slice.matchAll(pmListenerRe)) {
      if (pmCount++ >= 25) break;
      const idx = m.index ?? 0;
      const win = extractHandlerWindow(slice, idx, m[0].length + 650);
      const hasOrigin =
        win.includes(".origin") ||
        win.includes("origin===") ||
        win.includes("origin!==") ||
        win.includes("origin ==") ||
        win.includes("origin !=");
      const preview = slice.slice(idx, Math.min(slice.length, idx + m[0].length + 60)).split(/\r?\n/)[0].trim();
      addFinding({
        category: "postmessage",
        rule_id: "postmessage_listener",
        rule_name: "postMessage Listener",
        severity: hasOrigin ? "low" : "high",
        confidence: hasOrigin ? "medium" : "high",
        entropy: null,
        match_value: preview,
        detail_note: hasOrigin
          ? "Origin check detected near message listener — verify exact allowlist logic"
          : "No origin check detected near postMessage listener — inspect handler for DOM XSS/CSRF",
        byte_offset: idx,
      });
    }

    const pmSenderRe = /\.postMessage\s*\([^)]{1,180}\)/g;
    let pmSendCount = 0;
    for (const m of slice.matchAll(pmSenderRe)) {
      if (pmSendCount++ >= 25) break;
      const call = m[0];
      const wildcard = call.includes('"*"') || call.includes("'*'") || call.includes("`*`");
      addFinding({
        category: "postmessage",
        rule_id: wildcard ? "postmessage_wildcard_sender" : "postmessage_sender",
        rule_name: wildcard ? "postMessage Wildcard Target Origin (*)" : "postMessage Sender",
        severity: wildcard ? "medium" : "info",
        confidence: "high",
        entropy: null,
        match_value: call.split(/\r?\n/)[0].trim(),
        detail_note: wildcard
          ? "Wildcard '*' targetOrigin allows any embedding origin to receive the message"
          : "Outbound postMessage call — inspect payload sensitivity and targetOrigin",
        byte_offset: m.index ?? 0,
      });
    }
  }

  return out;
}

export function formatJsContextLines(body: string, byteOffset: number, radius = 1200): { lines: JsContextLine[]; match_line: number } {
  if (!body) return { lines: [], match_line: 1 };
  const clamped = Math.max(0, Math.min(body.length, byteOffset));
  const winStart = Math.max(0, clamped - radius);
  const winEnd = Math.min(body.length, clamped + radius);
  const relTarget = clamped - winStart;
  const snippet = body.slice(winStart, winEnd);

  let out = "";
  let indent = 0;
  let inQuote: string | null = null;
  let escaped = false;
  let currentLine = 1;
  let targetLine = 1;
  let recorded = false;

  for (let i = 0; i < snippet.length; i++) {
    if (!recorded && i >= relTarget) {
      targetLine = currentLine;
      recorded = true;
    }
    const ch = snippet[i];
    if (inQuote) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === inQuote) inQuote = null;
      if (ch === "\n") currentLine += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      inQuote = ch;
      out += ch;
    } else if (ch === "{") {
      out += "{\n";
      currentLine += 1;
      indent = Math.min(8, indent + 1);
      out += "  ".repeat(indent);
    } else if (ch === "}") {
      indent = Math.max(0, indent - 1);
      if (!out.endsWith("\n")) {
        out += "\n";
        currentLine += 1;
      }
      out += "  ".repeat(indent) + "}";
    } else if (ch === ";") {
      out += ";\n";
      currentLine += 1;
      out += "  ".repeat(indent);
    } else if (ch === "\n") {
      if (!out.endsWith("\n")) {
        out += "\n";
        currentLine += 1;
        out += "  ".repeat(indent);
      }
    } else if (ch !== "\r") {
      out += ch;
    }
  }

  const allLines = out.split("\n");
  const start = Math.max(0, targetLine - 16);
  const end = Math.min(allLines.length, targetLine + 16);
  const lines: JsContextLine[] = [];
  for (let i = start; i < end; i++) {
    const num = i + 1;
    lines.push({ num, text: allLines[i], is_match: num === targetLine });
  }
  return { lines, match_line: targetLine };
}

/** Builds a raw HTTP/1.1 request for sending an extracted JS endpoint directly to Replay, preserving Referer when present. */
export function buildEndpointReplayRequest(ep: Pick<JsEndpointItem, "value" | "http_method" | "scheme" | "host" | "port" | "referer" | "file_url">): {
  raw: string;
  target: string;
  title: string;
} {
  const def = (ep.scheme === "http" && ep.port === 80) || (ep.scheme === "https" && ep.port === 443);
  const defaultOrigin = `${ep.scheme}://${ep.host}${def ? "" : `:${ep.port}`}`;
  const resolved = resolveRelativeUrl(ep.file_url || defaultOrigin, ep.value);
  let target = defaultOrigin;
  let hostHeader = def ? ep.host : `${ep.host}:${ep.port}`;
  let reqTarget = ep.value.startsWith("/") ? ep.value : `/${ep.value}`;
  try {
    const u = new URL(resolved);
    target = u.origin;
    hostHeader = u.host;
    reqTarget = `${u.pathname}${u.search}` || "/";
  } catch {
    /* keep fallback */
  }
  const method = (ep.http_method || "GET").toUpperCase();
  const headers = [`${method} ${reqTarget} HTTP/1.1`, `Host: ${hostHeader}`, "User-Agent: brainproxy"];
  if (ep.referer) headers.push(`Referer: ${ep.referer}`);
  else if (ep.file_url) headers.push(`Referer: ${ep.file_url}`);
  const body = method === "POST" || method === "PUT" || method === "PATCH" ? "{}" : "";
  if (body) {
    headers.push("Content-Type: application/json", `Content-Length: ${body.length}`);
  }
  return {
    raw: `${headers.join("\r\n")}\r\n\r\n${body}`,
    target,
    title: reqTarget.slice(0, 26),
  };
}

/** Formats human-readable label for a GAP suspected parameter tag. */
export function suspectedTagLabel(tag: string): string {
  switch (tag) {
    case "redirect":
      return "Redirect";
    case "ssrf":
      return "SSRF";
    case "idor":
      return "IDOR";
    case "lfi":
      return "LFI / Path";
    case "xss":
      return "XSS";
    case "sqli":
      return "SQLi";
    case "rce":
      return "RCE";
    case "auth":
      return "Auth / Debug";
    default:
      return tag;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
