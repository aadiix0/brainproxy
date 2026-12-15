import { splitRaw } from "../ui/message.ts";
import { decode as decodePercent, encodeAll as encodePercentAll } from "../ui/urlencode.ts";
import { splitVariables } from "./environments.ts";

export interface HeaderItem {
  index: number;
  name: string;
  value: string;
}

export interface ParamItem {
  index: number;
  name: string;
  value: string;
  rawName: string;
  rawValue: string;
}

export type BodyKind = "empty" | "urlencoded" | "json" | "xml" | "multipart" | "raw";

export interface BodyParamItem {
  index: number;
  name: string;
  value: string;
  kind: BodyKind;
  filename?: string;
  contentType?: string;
}

export interface SetCookieItem {
  index: number;
  name: string;
  value: string;
  attributes: string;
  raw: string;
  domain?: string;
  path?: string;
  expires?: string;
  maxAge?: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
}

export interface ParsedRequest {
  method: string;
  target: string;
  path: string;
  queryRaw: string;
  version: string;
  headers: HeaderItem[];
  queryParams: ParamItem[];
  cookies: ParamItem[];
  bodyKind: BodyKind;
  body: string;
  bodyParams: BodyParamItem[];
  contentType: string;
  bodyBytes: number;
}

export interface ParsedResponse {
  version: string;
  status: number;
  reason: string;
  headers: HeaderItem[];
  cookies: SetCookieItem[];
  body: string;
  contentType: string;
  bodyBytes: number;
}

export interface DecodedCandidate {
  id: string;
  label: string;
  value: string;
  applicableToEdit: boolean;
}

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: false });

export function utf8ByteLength(text: string): number {
  return utf8Enc.encode(text).length;
}

function lineEndingOfHead(head: string): string {
  return head.includes("\r\n") ? "\r\n" : "\n";
}

function splitHeadLines(head: string): string[] {
  return head ? head.replace(/\r\n/g, "\n").split("\n") : [];
}

function rebuildRaw(headLines: string[], sep: string, body: string, preferCrlf: boolean): string {
  const eol = preferCrlf ? "\r\n" : "\n";
  const headText = headLines.join(eol);
  if (!sep && !body) return headText + eol + eol;
  const usedSep = sep ? (preferCrlf ? "\r\n\r\n" : "\n\n") : eol + eol;
  return headText + usedSep + body;
}

function parseUrlTarget(target: string): { path: string; queryRaw: string } {
  const q = target.indexOf("?");
  if (q < 0) return { path: target || "/", queryRaw: "" };
  const hash = target.indexOf("#", q);
  return {
    path: target.slice(0, q) || "/",
    queryRaw: hash >= 0 ? target.slice(q + 1, hash) : target.slice(q + 1),
  };
}

function safeDecodeQueryPart(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, " "));
  } catch {
    return decodePercent(part, true);
  }
}

function parseKeyValues(rawQuery: string): ParamItem[] {
  if (!rawQuery) return [];
  return rawQuery
    .split("&")
    .filter((p) => p.length > 0)
    .map((part, index) => {
      const eq = part.indexOf("=");
      const rawName = eq >= 0 ? part.slice(0, eq) : part;
      const rawValue = eq >= 0 ? part.slice(eq + 1) : "";
      return {
        index,
        name: safeDecodeQueryPart(rawName),
        value: safeDecodeQueryPart(rawValue),
        rawName,
        rawValue,
      };
    });
}

function headerValue(headers: HeaderItem[], name: string): string {
  const lower = name.toLowerCase();
  return headers.find((h) => h.name.toLowerCase() === lower)?.value ?? "";
}

function extractBoundary(contentType: string): string | null {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  return m?.[1] ?? m?.[2] ?? null;
}

function flattenJson(val: unknown, prefix = "", out: { name: string; value: string }[] = []): { name: string; value: string }[] {
  if (val === null || typeof val !== "object") {
    out.push({ name: prefix || "(root)", value: val === undefined ? "" : String(val) });
    return out;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) {
      out.push({ name: prefix || "(root)", value: "[]" });
      return out;
    }
    val.forEach((item, i) => flattenJson(item, prefix ? `${prefix}[${i}]` : `[${i}]`, out));
    return out;
  }
  const entries = Object.entries(val as Record<string, unknown>);
  if (entries.length === 0) {
    out.push({ name: prefix || "(root)", value: "{}" });
    return out;
  }
  for (const [k, v] of entries) {
    flattenJson(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

function parseJsonPathTokens(path: string): (string | number)[] {
  const tokens: (string | number)[] = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path)) !== null) {
    tokens.push(m[2] !== undefined ? Number(m[2]) : m[1]);
  }
  return tokens;
}

function parseJsonLeafValue(rawNewValue: string): unknown {
  const trimmed = rawNewValue.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  // Preserve leading-zero strings ("00123") and integers outside IEEE-754 safe range (64-bit IDs).
  if (/^(?:0|-?[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (trimmed.includes(".") ? Number.isFinite(num) : Number.isSafeInteger(num)) {
      return num;
    }
  }
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed);
    } catch {}
  }
  return rawNewValue;
}

function setJsonPath(root: unknown, path: string, rawNewValue: string): unknown {
  const parsedLeaf = parseJsonLeafValue(rawNewValue);
  if (!path || path === "(root)") return parsedLeaf;

  const tokens = parseJsonPathTokens(path);
  if (tokens.length === 0) return parsedLeaf;

  const clone: any = Array.isArray(root) ? [...root] : (root && typeof root === "object" ? { ...(root as Record<string, unknown>) } : {});
  let cur: any = clone;
  for (let i = 0; i < tokens.length - 1; i++) {
    const key = tokens[i];
    const nextKey = tokens[i + 1];
    const existing = cur[key];
    if (existing && typeof existing === "object") {
      cur[key] = Array.isArray(existing) ? [...existing] : { ...existing };
    } else {
      cur[key] = typeof nextKey === "number" ? [] : {};
    }
    cur = cur[key];
  }
  cur[tokens[tokens.length - 1]] = parsedLeaf;
  return clone;
}

function deleteJsonPath(root: unknown, path: string): unknown {
  if (!root || typeof root !== "object" || !path || path === "(root)") return root;
  const tokens = parseJsonPathTokens(path);
  if (tokens.length === 0) return root;

  const clone: any = Array.isArray(root) ? [...root] : { ...(root as Record<string, unknown>) };
  let cur: any = clone;
  for (let i = 0; i < tokens.length - 1; i++) {
    const k = tokens[i];
    const existing = cur?.[k];
    if (!existing || typeof existing !== "object") return root;
    cur[k] = Array.isArray(existing) ? [...existing] : { ...existing };
    cur = cur[k];
  }
  const last = tokens[tokens.length - 1];
  if (Array.isArray(cur) && typeof last === "number" && last >= 0 && last < cur.length) {
    cur.splice(last, 1);
  } else if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, last)) {
    delete cur[last];
  }
  return clone;
}

function parseXmlParams(body: string): BodyParamItem[] {
  const items: BodyParamItem[] = [];
  const re = /<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    items.push({ index: items.length, name: m[1], value: m[2], kind: "xml" });
  }
  return items;
}

function parseMultipartBody(body: string, boundary: string): BodyParamItem[] {
  const delim = `--${boundary}`;
  const sections = body.split(delim);
  const items: BodyParamItem[] = [];
  let idx = 0;
  for (const sec of sections) {
    const cleaned = sec.replace(/^\r?\n/, "");
    if (!cleaned || cleaned.startsWith("--")) continue;
    const { head: partHead, body: partBody } = splitRaw(cleaned);
    const trimmedBody = partBody.replace(/\r?\n$/, "");
    const lines = splitHeadLines(partHead);
    let name = "";
    let filename: string | undefined;
    let contentType: string | undefined;
    for (const l of lines) {
      const colon = l.indexOf(":");
      if (colon < 0) continue;
      const k = l.slice(0, colon).trim().toLowerCase();
      const v = l.slice(colon + 1).trim();
      if (k === "content-disposition") {
        const nm = /name="([^"]*)"/i.exec(v);
        if (nm) name = nm[1];
        const fn = /filename="([^"]*)"/i.exec(v);
        if (fn) filename = fn[1];
      } else if (k === "content-type") {
        contentType = v;
      }
    }
    if (name || filename) {
      items.push({ index: idx++, name: name || filename || `part_${idx}`, value: trimmedBody, kind: "multipart", filename, contentType });
    }
  }
  return items;
}

function buildMultipartBody(items: { name: string; value: string; filename?: string; contentType?: string }[], boundary: string): string {
  const crlf = "\r\n";
  const parts = items
    .map((p) => {
      const disp = p.filename != null
        ? `Content-Disposition: form-data; name="${p.name.replace(/"/g, '\\"')}"; filename="${p.filename.replace(/"/g, '\\"')}"`
        : `Content-Disposition: form-data; name="${p.name.replace(/"/g, '\\"')}"`;
      const ct = p.contentType ? `${crlf}Content-Type: ${p.contentType}` : "";
      return `--${boundary}${crlf}${disp}${ct}${crlf}${crlf}${p.value}${crlf}`;
    })
    .join("");
  return parts ? `${parts}--${boundary}--${crlf}` : `--${boundary}--${crlf}`;
}

export function detectBodyKind(contentType: string, body: string): BodyKind {
  const trimmed = body.trim();
  if (!trimmed) return "empty";
  const ct = contentType.toLowerCase();
  if (ct.includes("application/json") || ct.includes("+json")) return "json";
  if (ct.includes("multipart/form-data")) return "multipart";
  if (ct.includes("application/x-www-form-urlencoded")) return "urlencoded";
  if (ct.includes("xml") || ct.includes("soap")) return "xml";
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try { JSON.parse(trimmed); return "json"; } catch {}
  }
  if (trimmed.startsWith("<") && trimmed.endsWith(">") && /<\/[A-Za-z_][\w:.-]*>/.test(trimmed)) return "xml";
  if (/^[A-Za-z0-9_.%\-[\]]+=[^&\r\n]*(?:&[A-Za-z0-9_.%\-[\]]*=[^&\r\n]*)*$/.test(trimmed)) return "urlencoded";
  return "raw";
}

export function parseRequestMessage(raw: string): ParsedRequest {
  const { head, body } = splitRaw(raw);
  const lines = splitHeadLines(head);
  const first = (lines[0] ?? "").trim();
  const match = /^(\S+)\s+(\S+)(?:\s+(HTTP\/\S+))?$/.exec(first);
  const method = match?.[1] ?? (first || "GET");
  const target = match?.[2] ?? "/";
  const version = match?.[3] ?? "HTTP/1.1";
  const { path, queryRaw } = parseUrlTarget(target);
  const headers: HeaderItem[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers.push({ index: headers.length, name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trimStart() });
  }
  const queryParams = parseKeyValues(queryRaw);
  const cookies: ParamItem[] = [];
  for (const h of headers) {
    if (h.name.toLowerCase() !== "cookie") continue;
    for (const part of h.value.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf("=");
      const name = eq >= 0 ? trimmed.slice(0, eq).trim() : trimmed;
      const value = eq >= 0 ? trimmed.slice(eq + 1).trim() : "";
      cookies.push({ index: cookies.length, name, value, rawName: name, rawValue: value });
    }
  }
  const contentType = headerValue(headers, "content-type");
  const bodyKind = detectBodyKind(contentType, body);
  let bodyParams: BodyParamItem[] = [];
  if (bodyKind === "urlencoded") {
    bodyParams = parseKeyValues(body.trim()).map((p) => ({
      index: p.index,
      name: p.name,
      value: p.value,
      kind: "urlencoded",
    }));
  } else if (bodyKind === "json") {
    try {
      const parsed = JSON.parse(body.trim());
      bodyParams = flattenJson(parsed).map((entry, index) => ({
        index,
        name: entry.name,
        value: entry.value,
        kind: "json",
      }));
    } catch {}
  } else if (bodyKind === "xml") {
    bodyParams = parseXmlParams(body);
  } else if (bodyKind === "multipart") {
    const boundary = extractBoundary(contentType);
    if (boundary) bodyParams = parseMultipartBody(body, boundary);
  }
  return {
    method,
    target,
    path,
    queryRaw,
    version,
    headers,
    queryParams,
    cookies,
    bodyKind,
    body,
    bodyParams,
    contentType,
    bodyBytes: utf8ByteLength(body),
  };
}

function parseSetCookieAttributes(attrs: string): Pick<SetCookieItem, "domain" | "path" | "expires" | "maxAge" | "httpOnly" | "secure" | "sameSite"> {
  let domain: string | undefined;
  let path: string | undefined;
  let expires: string | undefined;
  let maxAge: string | undefined;
  let sameSite: string | undefined;
  let httpOnly = false;
  let secure = false;
  for (const part of attrs.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    const k = (eq >= 0 ? trimmed.slice(0, eq) : trimmed).trim().toLowerCase();
    const v = eq >= 0 ? trimmed.slice(eq + 1).trim() : "";
    if (k === "domain") domain = v;
    else if (k === "path") path = v;
    else if (k === "expires") expires = v;
    else if (k === "max-age") maxAge = v;
    else if (k === "samesite") sameSite = v;
    else if (k === "httponly") httpOnly = true;
    else if (k === "secure") secure = true;
  }
  return { domain, path, expires, maxAge, httpOnly, secure, sameSite };
}

export function parseResponseMessage(raw: string): ParsedResponse {
  const { head, body } = splitRaw(raw);
  const lines = splitHeadLines(head);
  const first = (lines[0] ?? "").trim();
  const match = /^(HTTP\/\S+)\s+(\d{3})(?:\s+(.*))?$/.exec(first);
  const version = match?.[1] ?? "HTTP/1.1";
  const status = match ? Number(match[2]) : 0;
  const reason = match?.[3] ?? "";
  const headers: HeaderItem[] = [];
  const cookies: SetCookieItem[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trimStart();
    headers.push({ index: headers.length, name, value });
    if (name.toLowerCase() === "set-cookie") {
      const semi = value.indexOf(";");
      const main = (semi >= 0 ? value.slice(0, semi) : value).trim();
      const attrs = semi >= 0 ? value.slice(semi + 1).trim() : "";
      const eq = main.indexOf("=");
      const parsedAttrs = parseSetCookieAttributes(attrs);
      cookies.push({
        index: cookies.length,
        name: eq >= 0 ? main.slice(0, eq).trim() : main,
        value: eq >= 0 ? main.slice(eq + 1).trim() : "",
        attributes: attrs,
        raw: value,
        ...parsedAttrs,
      });
    }
  }
  return {
    version,
    status,
    reason,
    headers,
    cookies,
    body,
    contentType: headerValue(headers, "content-type"),
    bodyBytes: utf8ByteLength(body),
  };
}

function updateContentLengthIfPresent(lines: string[], body: string, forceAdd = false): string[] {
  const bytes = utf8ByteLength(body);
  let found = false;
  const next = lines.map((line, i) => {
    if (i > 0 && /^content-length\s*:/i.test(line)) {
      found = true;
      return `Content-Length: ${bytes}`;
    }
    return line;
  });
  if (!found && (forceAdd || bytes > 0)) {
    next.push(`Content-Length: ${bytes}`);
  }
  return next;
}

export function setRequestAttributes(raw: string, patch: { method?: string; target?: string; version?: string }): string {
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = splitHeadLines(head);
  const parsed = parseRequestMessage(raw);
  const method = (patch.method ?? parsed.method).trim() || "GET";
  const target = (patch.target ?? parsed.target).trim() || "/";
  const version = (patch.version ?? parsed.version).trim() || "HTTP/1.1";
  lines[0] = `${method} ${target} ${version}`.trim();
  return rebuildRaw(lines, sep, body, preferCrlf);
}

export function encodeParamPreservingVars(text: string): string {
  return splitVariables(text)
    .map((part) => (part.keep ? part.text : encodeURIComponent(part.text)))
    .join("");
}

function rebuildQuery(path: string, params: { name: string; value: string }[]): string {
  if (params.length === 0) return path;
  const encoded = params
    .map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`)
    .join("&");
  return `${path}?${encoded}`;
}

export function upsertQueryParam(raw: string, index: number | null, name: string, value: string): string {
  const parsed = parseRequestMessage(raw);
  const list = parsed.queryParams.map((p) => ({ name: p.name, value: p.value }));
  if (index !== null && index >= 0 && index < list.length) {
    list[index] = { name, value };
  } else {
    list.push({ name, value });
  }
  return setRequestAttributes(raw, { target: rebuildQuery(parsed.path, list) });
}

export function removeQueryParam(raw: string, index: number): string {
  const parsed = parseRequestMessage(raw);
  const list = parsed.queryParams.filter((_, i) => i !== index).map((p) => ({ name: p.name, value: p.value }));
  return setRequestAttributes(raw, { target: rebuildQuery(parsed.path, list) });
}

export function moveQueryParam(raw: string, index: number, delta: -1 | 1): string {
  const parsed = parseRequestMessage(raw);
  const nextIndex = index + delta;
  if (index < 0 || index >= parsed.queryParams.length || nextIndex < 0 || nextIndex >= parsed.queryParams.length) return raw;
  const list = parsed.queryParams.map((p) => ({ name: p.name, value: p.value }));
  const [item] = list.splice(index, 1);
  list.splice(nextIndex, 0, item);
  return setRequestAttributes(raw, { target: rebuildQuery(parsed.path, list) });
}

export function upsertHeader(raw: string, index: number | null, name: string, value: string): string {
  const trimmedName = name.trim();
  if (!trimmedName) return raw;
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = splitHeadLines(head);
  if (lines.length === 0) lines.push("GET / HTTP/1.1");
  let headerIdx = -1;
  if (index !== null && index >= 0) {
    let cur = 0;
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim() || !lines[i].includes(":")) continue;
      if (cur === index) { headerIdx = i; break; }
      cur++;
    }
  }
  const line = `${trimmedName}: ${value}`;
  if (headerIdx > 0) lines[headerIdx] = line;
  else lines.push(line);
  return rebuildRaw(lines, sep, body, preferCrlf);
}

export function removeHeaderAt(raw: string, index: number): string {
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = splitHeadLines(head);
  let cur = 0;
  const next = lines.filter((line, i) => {
    if (i === 0 || !line.trim() || !line.includes(":")) return true;
    const keep = cur !== index;
    cur++;
    return keep;
  });
  return rebuildRaw(next, sep, body, preferCrlf);
}

export function moveHeader(raw: string, index: number, delta: -1 | 1): string {
  const parsed = parseRequestMessage(raw);
  const nextIndex = index + delta;
  if (index < 0 || index >= parsed.headers.length || nextIndex < 0 || nextIndex >= parsed.headers.length) return raw;
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = splitHeadLines(head);
  const headerLineIndices: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() && lines[i].includes(":")) headerLineIndices.push(i);
  }
  const a = headerLineIndices[index];
  const b = headerLineIndices[nextIndex];
  if (a == null || b == null) return raw;
  [lines[a], lines[b]] = [lines[b], lines[a]];
  return rebuildRaw(lines, sep, body, preferCrlf);
}

function consolidateCookieHeaders(raw: string, cookies: { name: string; value: string }[]): string {
  const parsed = parseRequestMessage(raw);
  const cookieIndices = parsed.headers.filter((h) => h.name.toLowerCase() === "cookie").map((h) => h.index);
  const joined = cookies.filter((c) => c.name).map((c) => `${c.name}=${c.value}`).join("; ");
  let out = raw;
  // Remove any trailing duplicate cookie headers (HTTP/2 allows multiple lowercase cookie headers).
  for (let i = cookieIndices.length - 1; i >= 1; i--) {
    out = removeHeaderAt(out, cookieIndices[i]);
  }
  const firstIdx = cookieIndices[0] ?? null;
  if (!joined) return firstIdx !== null ? removeHeaderAt(out, firstIdx) : out;
  const firstName = firstIdx !== null ? parsed.headers[firstIdx]?.name || "Cookie" : "Cookie";
  return upsertHeader(out, firstIdx, firstName, joined);
}

export function upsertCookie(raw: string, index: number | null, name: string, value: string): string {
  const parsed = parseRequestMessage(raw);
  const list = parsed.cookies.map((c) => ({ name: c.name, value: c.value }));
  if (index !== null && index >= 0 && index < list.length) {
    list[index] = { name: name.trim(), value };
  } else if (name.trim()) {
    list.push({ name: name.trim(), value });
  }
  return consolidateCookieHeaders(raw, list);
}

export function removeCookieAt(raw: string, index: number): string {
  const parsed = parseRequestMessage(raw);
  const list = parsed.cookies.filter((_, i) => i !== index).map((c) => ({ name: c.name, value: c.value }));
  return consolidateCookieHeaders(raw, list);
}

function withNewBody(raw: string, newBody: string, contentType?: string, opts?: { skipLengthUpdate?: boolean }): string {
  const { head, sep } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  let lines = splitHeadLines(head);
  if (lines.length === 0) lines.push("POST / HTTP/1.1");
  if (contentType !== undefined) {
    let replaced = false;
    lines = lines.map((l, i) => {
      if (i > 0 && /^content-type\s*:/i.test(l)) {
        replaced = true;
        return `Content-Type: ${contentType}`;
      }
      return l;
    });
    if (!replaced && contentType) lines.push(`Content-Type: ${contentType}`);
  }
  if (!opts?.skipLengthUpdate) {
    lines = updateContentLengthIfPresent(lines, newBody, newBody.length > 0);
  }
  return rebuildRaw(lines, sep || (preferCrlf ? "\r\n\r\n" : "\n\n"), newBody, preferCrlf);
}

export function upsertBodyParam(
  raw: string,
  index: number | null,
  name: string,
  value: string,
  opts?: { skipLengthUpdate?: boolean },
): string {
  const parsed = parseRequestMessage(raw);
  if (parsed.bodyKind === "json") {
    try {
      const root = JSON.parse(parsed.body.trim() || "{}");
      const oldPath = index !== null && parsed.bodyParams[index] ? parsed.bodyParams[index].name : null;
      const targetKey = name.trim() || oldPath || "";
      const base = oldPath && targetKey !== oldPath ? deleteJsonPath(root, oldPath) : root;
      const updated = setJsonPath(base, targetKey, value);
      return withNewBody(raw, JSON.stringify(updated, null, 2), undefined, opts);
    } catch {
      return raw;
    }
  }
  if (parsed.bodyKind === "xml") {
    const safeTag = name.trim().replace(/[^A-Za-z0-9_:.-]/g, "") || "item";
    const escapedVal = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let nextBody = parsed.body;
    if (index !== null && parsed.bodyParams[index]) {
      let seen = 0;
      nextBody = nextBody.replace(/<([A-Za-z_][\w:.-]*)(\s[^>]*)?>([^<]*)<\/\1>/g, (full, _tag, attrs = "") => {
        if (seen++ !== index) return full;
        return `<${safeTag}${attrs}>${escapedVal}</${safeTag}>`;
      });
    } else {
      const snippet = `<${safeTag}>${escapedVal}</${safeTag}>`;
      const closeIdx = nextBody.lastIndexOf("</");
      nextBody = closeIdx >= 0 ? `${nextBody.slice(0, closeIdx)}${snippet}${nextBody.slice(closeIdx)}` : `${nextBody}${snippet}`;
    }
    return withNewBody(raw, nextBody, undefined, opts);
  }
  if (parsed.bodyKind === "multipart") {
    const boundary = extractBoundary(parsed.contentType) ?? "----BrainproxyBoundary7e4a9c";
    const list = parsed.bodyParams.map((p) => ({ name: p.name, value: p.value, filename: p.filename, contentType: p.contentType }));
    if (index !== null && index >= 0 && index < list.length) {
      list[index] = { ...list[index], name, value };
    } else if (name) {
      list.push({ name, value, filename: undefined, contentType: undefined });
    }
    return withNewBody(raw, buildMultipartBody(list, boundary), parsed.contentType || `multipart/form-data; boundary=${boundary}`, opts);
  }
  const list = parsed.bodyParams.map((p) => ({ name: p.name, value: p.value }));
  if (index !== null && index >= 0 && index < list.length) {
    list[index] = { name, value };
  } else if (name) {
    list.push({ name, value });
  }
  const encoded = list.map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`).join("&");
  return withNewBody(raw, encoded, parsed.contentType || "application/x-www-form-urlencoded", opts);
}

export function removeBodyParamAt(raw: string, index: number, opts?: { skipLengthUpdate?: boolean }): string {
  const parsed = parseRequestMessage(raw);
  if (parsed.bodyKind === "urlencoded") {
    const list = parsed.bodyParams.filter((_, i) => i !== index);
    const encoded = list.map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`).join("&");
    return withNewBody(raw, encoded, undefined, opts);
  }
  if (parsed.bodyKind === "multipart") {
    const boundary = extractBoundary(parsed.contentType);
    if (!boundary) return raw;
    const list = parsed.bodyParams.filter((_, i) => i !== index).map((p) => ({ name: p.name, value: p.value, filename: p.filename, contentType: p.contentType }));
    return withNewBody(raw, buildMultipartBody(list, boundary), undefined, opts);
  }
  if (parsed.bodyKind === "xml") {
    let seen = 0;
    const nextBody = parsed.body.replace(/<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>\s*/g, (full) => (seen++ === index ? "" : full));
    return withNewBody(raw, nextBody, undefined, opts);
  }
  if (parsed.bodyKind === "json" && parsed.bodyParams[index]) {
    try {
      const root = JSON.parse(parsed.body.trim());
      const path = parsed.bodyParams[index].name;
      const updated = deleteJsonPath(root, path);
      return withNewBody(raw, JSON.stringify(updated, null, 2), undefined, opts);
    } catch {}
  }
  return raw;
}

export function updateContentLengthHeader(raw: string): string {
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = updateContentLengthIfPresent(splitHeadLines(head), body, body.length > 0);
  return rebuildRaw(lines, sep, body, preferCrlf);
}

export function stripConnectionHeader(raw: string): string {
  const { head, sep, body } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  const lines = splitHeadLines(head).filter((l, i) => i === 0 || !/^connection\s*:/i.test(l));
  return rebuildRaw(lines, sep, body, preferCrlf);
}

export function toggleRequestMethod(raw: string): string {
  const parsed = parseRequestMessage(raw);
  const { head, sep } = splitRaw(raw);
  const preferCrlf = lineEndingOfHead(head) === "\r\n";
  let lines = splitHeadLines(head);
  if (lines.length === 0) return raw;
  const upper = parsed.method.toUpperCase();
  if (upper === "GET" || upper === "HEAD") {
    const newTarget = parsed.path;
    lines[0] = `POST ${newTarget} ${parsed.version}`;
    const newBody = parsed.queryRaw;
    if (!lines.some((l, i) => i > 0 && /^content-type\s*:/i.test(l))) {
      lines.push("Content-Type: application/x-www-form-urlencoded");
    }
    lines = updateContentLengthIfPresent(lines, newBody, true);
    return rebuildRaw(lines, sep, newBody, preferCrlf);
  }
  const mergedParams = [
    ...parsed.queryParams.map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`),
    ...(parsed.bodyKind === "urlencoded"
      ? parsed.bodyParams.map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`)
      : []),
  ];
  const newTarget = mergedParams.length > 0 ? `${parsed.path}?${mergedParams.join("&")}` : parsed.path;
  lines[0] = `GET ${newTarget} ${parsed.version}`;
  lines = lines.filter((l, i) => i === 0 || !/^(content-type|content-length)\s*:/i.test(l));
  return rebuildRaw(lines, sep, "", preferCrlf);
}

export function convertBodyFormat(
  raw: string,
  to: "urlencoded" | "json" | "multipart",
  opts?: { skipLengthUpdate?: boolean },
): string {
  const parsed = parseRequestMessage(raw);
  let pairs: { name: string; value: string }[] = parsed.bodyParams.map((p) => ({ name: p.name, value: p.value }));
  if (pairs.length === 0 && parsed.body.trim()) {
    pairs = [{ name: "data", value: parsed.body.trim() }];
  }
  if (to === "urlencoded") {
    const body = pairs.map((p) => `${encodeParamPreservingVars(p.name)}=${encodeParamPreservingVars(p.value)}`).join("&");
    return withNewBody(raw, body, "application/x-www-form-urlencoded", opts);
  }
  if (to === "json") {
    const obj: Record<string, unknown> = {};
    for (const p of pairs) obj[p.name] = p.value;
    const body = JSON.stringify(obj, null, 2);
    return withNewBody(raw, body, "application/json", opts);
  }
  const boundary = "----BrainproxyBoundary7e4a9c";
  return withNewBody(raw, buildMultipartBody(pairs, boundary), `multipart/form-data; boundary=${boundary}`, opts);
}

export function extractRequestUrl(raw: string, target?: string): string {
  const parsed = parseRequestMessage(raw);
  if (/^https?:\/\//i.test(parsed.target)) return parsed.target;
  const host = headerValue(parsed.headers, "host");
  const base = (target ?? "").trim() || (host ? `https://${host}` : "");
  const cleanPath = parsed.target.startsWith("/") ? parsed.target : `/${parsed.target}`;
  return base ? `${base.replace(/\/$/, "")}${cleanPath}` : cleanPath;
}

export function requestFromUrl(urlInput: string): { target: string; request: string } | null {
  let u: URL;
  try {
    u = new URL(urlInput.trim().includes("://") ? urlInput.trim() : `https://${urlInput.trim()}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const target = u.origin;
  const path = `${u.pathname || "/"}${u.search}`;
  const request = [
    `GET ${path} HTTP/1.1`,
    `Host: ${u.host}`,
    "User-Agent: brainproxy",
    "Accept: */*",
    "",
    "",
  ].join("\n");
  return { target, request };
}

export interface TargetParts {
  scheme: "http" | "https";
  host: string;
  port: string;
  valid: boolean;
}

export function parseTargetParts(target: string): TargetParts {
  const raw = target.trim();
  if (!raw) return { scheme: "https", host: "", port: "", valid: false };
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
    const scheme = u.protocol === "http:" ? "http" : "https";
    const host = u.hostname;
    const port = u.port;
    return { scheme, host, port, valid: Boolean(host) };
  } catch {
    return { scheme: "https", host: raw, port: "", valid: false };
  }
}

export function buildTargetUrl(scheme: "http" | "https", host: string, port: string): string {
  const cleanHost = host.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!cleanHost) return "";
  const formattedHost = cleanHost.includes(":") && !cleanHost.startsWith("[") ? `[${cleanHost}]` : cleanHost;
  const cleanPort = port.trim();
  const isDefault = (scheme === "https" && cleanPort === "443") || (scheme === "http" && cleanPort === "80");
  if (!cleanPort || isDefault) return `${scheme}://${formattedHost}`;
  return `${scheme}://${formattedHost}:${cleanPort}`;
}

export function toFetchSnippet(raw: string, target?: string): string {
  const parsed = parseRequestMessage(raw);
  const url = extractRequestUrl(raw, target);
  const headers: Record<string, string> = {};
  for (const h of parsed.headers) {
    const low = h.name.toLowerCase();
    if (low === "host" || low === "content-length") continue;
    headers[h.name] = h.value;
  }
  const opts: Record<string, unknown> = { method: parsed.method, headers };
  if (parsed.body && parsed.method.toUpperCase() !== "GET" && parsed.method.toUpperCase() !== "HEAD") {
    opts.body = parsed.body;
  }
  return `fetch(${JSON.stringify(url)}, ${JSON.stringify(opts, null, 2)});`;
}

export function toPythonRequestsSnippet(raw: string, target?: string): string {
  const parsed = parseRequestMessage(raw);
  const url = extractRequestUrl(raw, target);
  const headers: Record<string, string> = {};
  for (const h of parsed.headers) {
    const low = h.name.toLowerCase();
    if (low === "host" || low === "content-length") continue;
    headers[h.name] = h.value;
  }
  const lines = [
    "import requests",
    "",
    `url = ${JSON.stringify(url)}`,
    `headers = ${JSON.stringify(headers, null, 2)}`,
  ];
  const hasBody = parsed.body && parsed.method.toUpperCase() !== "GET" && parsed.method.toUpperCase() !== "HEAD";
  if (hasBody) {
    lines.push(`data = ${JSON.stringify(parsed.body)}`);
    lines.push(`resp = requests.request(${JSON.stringify(parsed.method)}, url, headers=headers, data=data, verify=False)`);
  } else {
    lines.push(`resp = requests.request(${JSON.stringify(parsed.method)}, url, headers=headers, verify=False)`);
  }
  lines.push("print(resp.status_code, resp.text)");
  return lines.join("\n");
}

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function toHttpieSnippet(raw: string, target?: string): string {
  const parsed = parseRequestMessage(raw);
  const url = extractRequestUrl(raw, target);
  const parts = ["http", "--verify=no", parsed.method.toUpperCase(), shQuote(url)];
  for (const h of parsed.headers) {
    const low = h.name.toLowerCase();
    if (low === "host" || low === "content-length") continue;
    parts.push(shQuote(`${h.name}:${h.value}`));
  }
  const hasBody = parsed.body && parsed.method.toUpperCase() !== "GET" && parsed.method.toUpperCase() !== "HEAD";
  if (hasBody) {
    return `printf %s ${shQuote(parsed.body)} | ${parts.join(" ")}`;
  }
  return parts.join(" ");
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type CodecKind = "url" | "url-all" | "base64" | "base64url" | "hex" | "ascii-hex" | "html" | "unicode";

export function encodeCodec(kind: CodecKind, text: string): string {
  if (kind === "url") return encodeURIComponent(text);
  if (kind === "url-all") return encodePercentAll(text);
  if (kind === "base64") return bytesToBase64(utf8Enc.encode(text));
  if (kind === "base64url") return bytesToBase64(utf8Enc.encode(text)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (kind === "hex") return Array.from(utf8Enc.encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
  if (kind === "ascii-hex") return Array.from(utf8Enc.encode(text), (b) => `\\x${b.toString(16).padStart(2, "0")}`).join("");
  if (kind === "html") {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  return Array.from(text, (ch) => {
    const cp = ch.codePointAt(0)!;
    return cp <= 0xffff ? `\\u${cp.toString(16).padStart(4, "0")}` : `\\u{${cp.toString(16)}}`;
  }).join("");
}

export function decodeCodec(kind: Exclude<CodecKind, "url-all">, text: string): string {
  if (kind === "url") return decodePercent(text, true);
  if (kind === "base64" || kind === "base64url") {
    let norm = text.trim().replace(/\s+/g, "");
    if (kind === "base64url") norm = norm.replace(/-/g, "+").replace(/_/g, "/");
    while (norm.length % 4) norm += "=";
    return utf8Dec.decode(base64ToBytes(norm));
  }
  if (kind === "hex" || kind === "ascii-hex") {
    const clean = text.replace(/\\x|0x/gi, "").replace(/\s+/g, "");
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) throw new Error("Invalid hex input");
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return utf8Dec.decode(out);
  }
  if (kind === "html") {
    return text
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&quot;/g, "\"")
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }
  return text
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export async function gzipEncodeBase64(text: string): Promise<string> {
  if (typeof CompressionStream === "undefined") throw new Error("CompressionStream is unavailable in this environment");
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(utf8Enc.encode(text));
  await writer.close();
  return bytesToBase64(await collectStream(cs.readable));
}

export async function gzipDecodeFromText(text: string): Promise<string> {
  if (typeof DecompressionStream === "undefined") throw new Error("DecompressionStream is unavailable in this environment");
  let bytes: Uint8Array;
  const trimmed = text.trim();
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed) && trimmed.length >= 8) {
    bytes = base64ToBytes(trimmed.replace(/\s+/g, ""));
  } else {
    bytes = new Uint8Array(Array.from(text, (ch) => ch.charCodeAt(0) & 0xff));
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const data = new Uint8Array(bytes.byteLength);
  data.set(bytes);
  await writer.write(data);
  await writer.close();
  return utf8Dec.decode(await collectStream(ds.readable));
}

export function md5Hex(input: string): string {
  const bytes = utf8Enc.encode(input);
  const bitLen = bytes.length * 8;
  const padLen = (((bytes.length + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, bitLen >>> 0, true);
  dv.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  for (let offset = 0; offset < padLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(offset + j * 4, true);
    let A = a0; let B = b0; let C = c0; let D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0; let g = 0;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true); odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function digestHex(alg: "SHA-1" | "SHA-256" | "SHA-512", text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(alg, utf8Enc.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function mostlyPrintable(text: string): boolean {
  if (!text) return false;
  let bad = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 65533 || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++;
  }
  return bad / text.length < 0.15;
}

export function inspectSelection(text: string): DecodedCandidate[] {
  const t = text.trim();
  if (!t) return [];
  const out: DecodedCandidate[] = [];

  if (/%[0-9a-fA-F]{2}|\+/.test(t)) {
    const dec = decodeCodec("url", t);
    if (dec !== t) out.push({ id: "url", label: "URL decoded", value: dec, applicableToEdit: true });
  }

  const jwtParts = t.split(".");
  if (jwtParts.length === 3 && jwtParts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    try {
      const h = JSON.parse(decodeCodec("base64url", jwtParts[0]));
      const p = JSON.parse(decodeCodec("base64url", jwtParts[1]));
      out.push({
        id: "jwt",
        label: "JWT decoded",
        value: `Header:\n${JSON.stringify(h, null, 2)}\n\nPayload:\n${JSON.stringify(p, null, 2)}\n\nSignature (b64url):\n${jwtParts[2]}`,
        applicableToEdit: false,
      });
    } catch {}
  }

  if (/^[A-Za-z0-9+/_-]{4,}={0,2}$/.test(t) && t.length <= 8192) {
    try {
      const dec = decodeCodec(t.includes("-") || t.includes("_") ? "base64url" : "base64", t);
      if (dec && dec !== t && mostlyPrintable(dec)) {
        out.push({ id: "base64", label: "Base64 decoded", value: dec, applicableToEdit: true });
      }
    } catch {}
  }

  if (/^(?:[0-9a-fA-F]{4,}|(?:\\x[0-9a-fA-F]{2})+)$/.test(t) && t.length <= 8192) {
    try {
      const dec = decodeCodec("hex", t);
      if (dec && mostlyPrintable(dec)) out.push({ id: "hex", label: "Hex decoded", value: dec, applicableToEdit: true });
    } catch {}
  }

  if (/&(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);/.test(t)) {
    const dec = decodeCodec("html", t);
    if (dec !== t) out.push({ id: "html", label: "HTML decoded", value: dec, applicableToEdit: true });
  }

  if (/\\u(?:[0-9a-fA-F]{4}|\{[0-9a-fA-F]+\})/.test(t)) {
    const dec = decodeCodec("unicode", t);
    if (dec !== t) out.push({ id: "unicode", label: "Unicode decoded", value: dec, applicableToEdit: true });
  }

  if (/^\d{10}$/.test(t) || /^\d{13}$/.test(t)) {
    const ms = t.length === 10 ? Number(t) * 1000 : Number(t);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1970 && d.getUTCFullYear() <= 2100) {
      out.push({ id: "timestamp", label: "Unix timestamp (UTC)", value: d.toISOString(), applicableToEdit: false });
    }
  }

  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try {
      const pretty = JSON.stringify(JSON.parse(t), null, 2);
      if (pretty !== t) out.push({ id: "json", label: "JSON pretty", value: pretty, applicableToEdit: true });
    } catch {}
  }

  if (text.length <= 256) {
    out.push({ id: "ascii", label: "Hex bytes", value: encodeCodec("hex", text).replace(/(..)/g, "$1 ").trim(), applicableToEdit: false });
  }

  return out;
}

const HEADER_DOCS: Record<string, string> = {
  "access-control-allow-origin": "CORS origin allowed to read this response.",
  "access-control-allow-credentials": "Whether browsers may expose responses with credentials.",
  "cache-control": "Directives controlling browser and shared proxy caching.",
  "content-disposition": "Indicates inline display vs attachment filename (watch for XSS/CSRF).",
  "content-encoding": "Compression encoding applied to the HTTP response body.",
  "content-security-policy": "Restricts allowed script, frame, and resource origins in browsers.",
  "content-type": "Media type and charset of the response payload.",
  "etag": "Resource validator tag used for conditional caching.",
  "location": "Redirect target URL for 3xx responses (test for Open Redirect / SSRF).",
  "server": "Web server software banner disclosed by the target.",
  "set-cookie": "Sets a browser cookie; inspect HttpOnly, Secure, and SameSite flags.",
  "strict-transport-security": "Enforces HTTPS connections for the domain (HSTS).",
  "transfer-encoding": "Framing method used to transfer the body (e.g., chunked).",
  "vary": "Headers that affect cache key selection (cache poisoning vector).",
  "www-authenticate": "Authentication scheme and realm requested by a 401/407 response.",
  "x-content-type-options": "Prevents MIME-type sniffing when set to 'nosniff'.",
  "x-frame-options": "Clickjacking protection controlling whether framing is permitted.",
  "x-powered-by": "Framework/runtime disclosure banner.",
};

export function describeHeader(name: string): string | null {
  return HEADER_DOCS[name.trim().toLowerCase()] ?? null;
}

function prettyXml(xml: string): string | null {
  if (!xml.startsWith("<") || !xml.includes(">")) return null;
  const tokens = xml.replace(/>\s*</g, ">\n<").split("\n");
  const out: string[] = [];
  let indent = 0;
  for (const rawTok of tokens) {
    const tok = rawTok.trim();
    if (!tok) continue;
    const isClose = /^<\//.test(tok);
    const isSelf = /\/>$/.test(tok) || /^<[!?]/.test(tok) || /<\/[^>]+>$/.test(tok);
    if (isClose) indent = Math.max(0, indent - 1);
    out.push(`${"  ".repeat(indent)}${tok}`);
    if (!isClose && !isSelf && /^<[^/!?]/.test(tok)) indent++;
  }
  return out.join("\n");
}

function prettyCss(css: string): string {
  const lines: string[] = [];
  let indent = 0;
  let buf = "";
  let quote: string | null = null;
  let inComment = false;
  let prevSpace = false;

  const pushLine = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) lines.push(`${"  ".repeat(indent)}${trimmed}`);
  };

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1] ?? "";
    if (inComment) {
      buf += ch;
      if (ch === "*" && next === "/") {
        buf += "/";
        i++;
        inComment = false;
        pushLine(buf);
        buf = "";
      }
      continue;
    }
    if (quote) {
      buf += ch;
      if (ch === quote && css[i - 1] !== "\\") quote = null;
      prevSpace = false;
      continue;
    }
    if (ch === "/" && next === "*") {
      if (buf.trim()) {
        pushLine(buf);
        buf = "";
      }
      inComment = true;
      buf = "/*";
      i++;
      continue;
    }
    if (ch === "'" || ch === "\"") {
      quote = ch;
      buf += ch;
      prevSpace = false;
      continue;
    }
    if (/\s/.test(ch)) {
      if (!prevSpace && buf.length > 0) {
        buf += " ";
        prevSpace = true;
      }
      continue;
    }
    prevSpace = false;
    if (ch === "{") {
      lines.push(`${"  ".repeat(indent)}${buf.trim()} {`);
      indent++;
      buf = "";
    } else if (ch === "}") {
      pushLine(buf);
      indent = Math.max(0, indent - 1);
      lines.push(`${"  ".repeat(indent)}}`);
      buf = "";
    } else if (ch === ";") {
      pushLine(`${buf.trim()};`);
      buf = "";
    } else {
      buf += ch;
    }
  }
  pushLine(buf);
  return lines.join("\n");
}

function prettyJs(js: string): string {
  const trimmed = js.trim();
  if (!trimmed) return js;

  const out: string[] = [];
  let indent = 0;
  let buf = "";
  let mode: "code" | "sq" | "dq" | "tpl" | "line_comment" | "block_comment" | "regex" = "code";
  let regexInClass = false;
  let escaped = false;
  let parenDepth = 0;
  let prevSigChar = "";
  let prevWord = "";
  const tplBraceStack: number[] = [];
  const braceKinds: ("block" | "tpl")[] = [];

  const REGEX_PRECEDERS = new Set(["return", "throw", "case", "else", "yield", "await", "typeof", "void", "delete", "in", "of", "new"]);
  const canStartRegex = () => {
    if (!prevSigChar) return true;
    if ("([{:;,=!?&|+-*%^~<>".includes(prevSigChar)) return true;
    return prevSigChar === "\n" || REGEX_PRECEDERS.has(prevWord);
  };

  const flushLine = () => {
    const t = buf.trim();
    if (t) out.push(`${"  ".repeat(indent)}${t}`);
    buf = "";
  };

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1] ?? "";

    if (mode === "line_comment") {
      if (ch === "\n" || ch === "\r") {
        flushLine();
        mode = "code";
        prevSigChar = "\n";
      } else {
        buf += ch;
      }
      continue;
    }
    if (mode === "block_comment") {
      buf += ch;
      if (ch === "*" && next === "/") {
        buf += "/";
        i++;
        mode = "code";
        flushLine();
      }
      continue;
    }
    if (mode === "sq" || mode === "dq") {
      buf += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if ((mode === "sq" && ch === "'") || (mode === "dq" && ch === "\"")) {
        mode = "code";
        prevSigChar = ch;
        prevWord = "";
      }
      continue;
    }
    if (mode === "tpl") {
      buf += ch;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "$" && next === "{") {
        buf += "{";
        i++;
        tplBraceStack.push(braceKinds.length);
        braceKinds.push("tpl");
        mode = "code";
        prevSigChar = "{";
        prevWord = "";
        continue;
      }
      if (ch === "`") {
        mode = "code";
        prevSigChar = "`";
        prevWord = "";
      }
      continue;
    }
    if (mode === "regex") {
      buf += ch;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "[") regexInClass = true;
      else if (ch === "]") regexInClass = false;
      else if (ch === "/" && !regexInClass) {
        while (i + 1 < trimmed.length && /[a-z]/i.test(trimmed[i + 1])) {
          buf += trimmed[++i];
        }
        mode = "code";
        prevSigChar = "/";
        prevWord = "";
      }
      continue;
    }

    // Code mode
    if (ch === "/" && next === "/") {
      flushLine();
      buf = "//";
      mode = "line_comment";
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      flushLine();
      buf = "/*";
      mode = "block_comment";
      i++;
      continue;
    }
    if (ch === "'") {
      buf += ch;
      mode = "sq";
      escaped = false;
      continue;
    }
    if (ch === "\"") {
      buf += ch;
      mode = "dq";
      escaped = false;
      continue;
    }
    if (ch === "`") {
      buf += ch;
      mode = "tpl";
      escaped = false;
      continue;
    }
    if (ch === "/" && canStartRegex()) {
      buf += ch;
      mode = "regex";
      regexInClass = false;
      escaped = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      const t = buf.trim();
      if (t && parenDepth === 0 && !prevWord && !t.endsWith("=>")) {
        // Keep clean newlines on top-level statements if original had line breaks
        if (/[;{}]$/.test(t) || out.length === 0) flushLine();
        else buf += " ";
      } else if (t && !buf.endsWith(" ")) {
        buf += " ";
      }
      continue;
    }
    if (ch === " " || ch === "\t") {
      if (buf.length > 0 && !buf.endsWith(" ")) buf += " ";
      continue;
    }

    if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;

    if (ch === "{") {
      const headPart = buf.trim();
      out.push(`${"  ".repeat(indent)}${headPart ? `${headPart} ` : ""}{`);
      indent++;
      buf = "";
      braceKinds.push("block");
      prevSigChar = "{";
      prevWord = "";
      continue;
    }
    if (ch === "}") {
      const popped = braceKinds.pop();
      if (popped === "tpl") {
        tplBraceStack.pop();
        buf += "}";
        mode = "tpl";
        continue;
      }
      flushLine();
      indent = Math.max(0, indent - 1);
      // Keep trailing `,` or `;` or `)` adjacent if immediately following `}`
      let suffix = "";
      if (next === ";" || next === ",") {
        suffix = next;
        i++;
      }
      out.push(`${"  ".repeat(indent)}}${suffix}`);
      prevSigChar = suffix || "}";
      prevWord = "";
      continue;
    }
    if (ch === ";" && parenDepth === 0) {
      out.push(`${"  ".repeat(indent)}${buf.trim()};`);
      buf = "";
      prevSigChar = ";";
      prevWord = "";
      continue;
    }

    buf += ch;
    if (/[A-Za-z0-9_$]/.test(ch)) {
      const wm = /[A-Za-z0-9_$]+$/.exec(buf);
      prevWord = wm?.[0] ?? "";
    } else {
      prevWord = "";
    }
    prevSigChar = ch;
  }

  flushLine();
  return out.join("\n");
}

function splitMultipartSections(body: string, boundary: string): { headers: string; body: string }[] {
  const delim = `--${boundary}`;
  const sections = body.split(delim);
  const out: { headers: string; body: string }[] = [];
  for (const sec of sections) {
    const cleaned = sec.replace(/^\r?\n/, "");
    if (!cleaned || cleaned.startsWith("--")) continue;
    const { head: partHead, body: partBody } = splitRaw(cleaned);
    // Strip only the single boundary-preceding CRLF/LF delimiter.
    const cleanBody = partBody.endsWith("\r\n")
      ? partBody.slice(0, -2)
      : partBody.endsWith("\n")
        ? partBody.slice(0, -1)
        : partBody;
    out.push({ headers: partHead.replace(/\r\n/g, "\n"), body: cleanBody });
  }
  return out;
}

export function prettyFormatMessage(raw: string, preserveWire = false): string {
  const { head, sep, body } = splitRaw(raw);
  if (!body) return raw;
  const trimmed = body.trim();
  if (!trimmed) return raw;

  const ct = /^content-type:\s*([^\r\n]+)/im.exec(head)?.[1]?.toLowerCase() ?? "";

  if (ct.includes("json") || (trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return `${head}${sep}${JSON.stringify(JSON.parse(trimmed), null, 2)}`;
    } catch {}
  }

  if (ct.includes("xml") || ct.includes("html") || trimmed.startsWith("<")) {
    const formatted = prettyXml(trimmed);
    if (formatted) return `${head}${sep}${formatted}`;
  }

  if (ct.includes("text/css")) {
    return `${head}${sep}${prettyCss(trimmed)}`;
  }

  if (ct.includes("javascript") || ct.includes("ecmascript")) {
    return `${head}${sep}${prettyJs(trimmed)}`;
  }

  if (!preserveWire && ct.includes("multipart/form-data")) {
    const boundary = extractBoundary(ct);
    if (boundary) {
      const parts = splitMultipartSections(body, boundary);
      if (parts.length > 0) {
        const formatted = parts
          .map((p) => `--${boundary}\n${p.headers}\n\n${p.body}`)
          .join("\n");
        return `${head}${sep}${formatted}\n--${boundary}--`;
      }
    }
  }

  if (!preserveWire && ct.includes("application/x-www-form-urlencoded")) {
    const singleLine = trimmed.replace(/\r?\n/g, "");
    const pairs = parseKeyValues(singleLine);
    if (pairs.length > 0) {
      return `${head}${sep}${pairs.map((p) => `${p.name} = ${p.value}`).join("\n")}`;
    }
  }

  return raw;
}

export interface SearchResult {
  ranges: [number, number][];
  error: string | null;
}

export function findSearchMatches(text: string, query: string, opts: { caseSensitive?: boolean; regex?: boolean } = {}): SearchResult {
  if (!query) return { ranges: [], error: null };
  const ranges: [number, number][] = [];
  const cap = 5000;
  if (opts.regex) {
    try {
      const re = new RegExp(query, opts.caseSensitive ? "g" : "gi");
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        ranges.push([m.index, m.index + m[0].length]);
        if (ranges.length >= cap) break;
      }
      return { ranges, error: null };
    } catch (e: any) {
      return { ranges: [], error: e?.message ?? "Invalid regular expression" };
    }
  }
  const hay = opts.caseSensitive ? text : text.toLowerCase();
  const needle = opts.caseSensitive ? query : query.toLowerCase();
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
    ranges.push([i, i + needle.length]);
    if (ranges.length >= cap) break;
  }
  return { ranges, error: null };
}

const CANONICAL_HTTP_HEADERS: Record<string, string> = {
  "etag": "ETag",
  "te": "TE",
  "dnt": "DNT",
  "www-authenticate": "WWW-Authenticate",
  "content-md5": "Content-MD5",
  "x-xss-protection": "X-XSS-Protection",
  "x-csrf-token": "X-CSRF-Token",
  "x-xsrf-token": "X-XSRF-Token",
  "x-pwnfox-color": "X-PwnFox-Color",
  "x-pwnfoxy-color": "X-PwnFoxy-Color",
  "x-api-key": "X-API-Key",
  "sec-websocket-key": "Sec-WebSocket-Key",
  "sec-websocket-version": "Sec-WebSocket-Version",
  "sec-websocket-accept": "Sec-WebSocket-Accept",
  "sec-websocket-extensions": "Sec-WebSocket-Extensions",
  "sec-websocket-protocol": "Sec-WebSocket-Protocol",
};

const HTTP_HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Title-cases an HTTP header name like Burp Suite (e.g. `content-type` -> `Content-Type`,
 * `authorization` -> `Authorization`) while strictly preserving string length so editor
 * cursors, selection offsets, and search ranges stay aligned character-for-character.
 */
export function canonicalizeHeaderName(name: string): string {
  if (!name || !HTTP_HEADER_TOKEN_RE.test(name)) return name;
  const known = CANONICAL_HTTP_HEADERS[name.toLowerCase()];
  if (known && known.length === name.length) return known;
  return name
    .split("-")
    .map((seg) => {
      if (!seg) return seg;
      const c = seg.charCodeAt(0);
      if (c >= 97 && c <= 122) {
        return String.fromCharCode(c - 32) + seg.slice(1);
      }
      return seg;
    })
    .join("-");
}

/**
 * Title-cases HTTP header field names in the header section (lines 1..N before the first blank
 * line) without touching the start line, header values, body, or overall character length.
 */
export function titleCaseHttpHeaders(raw: string): string {
  if (!raw) return raw;
  const { head, sep, body } = splitRaw(raw);
  if (!head) return raw;
  const eol = head.includes("\r\n") ? "\r\n" : "\n";
  const lines = head.split(eol);
  if (lines.length <= 1) return raw;
  let changed = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const c = line.indexOf(":");
    if (c <= 0) continue;
    const origName = line.slice(0, c);
    const nextName = canonicalizeHeaderName(origName);
    if (nextName !== origName && nextName.length === origName.length) {
      lines[i] = nextName + line.slice(c);
      changed = true;
    }
  }
  return changed ? lines.join(eol) + sep + body : raw;
}


