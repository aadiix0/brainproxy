// Per-tab send options for Replay: which `send` / `ws send` flags a tab adds, the short
// labels the tab shows for the ones that aren't the default, and the request text a send
// writes on stdin.

// With their extensions, so the tests can load these modules.
import { splitRaw } from "../ui/message.ts";
import { autoEncodeRequest } from "../ui/urlencode.ts";
import { splitVariables } from "./environments.ts";

export type RedirectPolicy = "never" | "onsite" | "inscope" | "always";

export const REDIRECT_POLICIES: RedirectPolicy[] = ["never", "onsite", "inscope", "always"];

export interface ReplayOptions {
  /** `--http2`: ALPN h2 for https, prior knowledge for http. */
  http2: boolean;
  /**
   * `--http3`: QUIC to an https target that offers it (its own UDP port, or its Alt-Svc
   * endpoint), else TCP with a warning. Like HTTP/2 it rebuilds the request, so not as typed.
   */
  http3: boolean;
  /**
   * `--verbatim`: no Content-Length update and no header end added; the GUI skips auto URL-encode
   * too. HTTP/1 only: with `http2` on it is kept but not used (sendsAsTyped).
   */
  verbatim: boolean;
  /** Not a CLI flag: the GUI writes a text body's line breaks as CRLF (the editor can't hold a CR). */
  crlfBody: boolean;
  /** Not a CLI flag: per-tab auto URL-encoding before send (HTTP tabs; true by default). */
  autoEncode: boolean;
  /** `--sni`: the TLS server name to send instead of the target's host. Empty: the target's. */
  sni: string;
  /** `--timeout` in seconds, as typed. Empty: the CLI's 30. */
  timeout: string;
  /** `--verify-tls`: check the server certificate (off by default). */
  verifyTls: boolean;
  /** `--no-store`: keep the exchange's content out of history (it still gets a row). */
  noStore: boolean;
  /**
   * `--environment` (HTTP tabs): whose variables replace {{name}}. Empty: none, and nothing is
   * replaced. Kept but not used while the tab sends as typed (chosenEnvironment).
   */
  environment: string;
  /** `--auth`: auth profile name to apply before sending. Empty: none. */
  auth: string;
  /** `--host-header-test`: deliberately permit a Host header targeting an unlisted host. */
  hostHeaderTest: boolean;
  /** `--remove-header`: comma-separated header names removed before sending. */
  removeHeaders: string;
  /** `--no-update-length` (HTTP tabs, ignored while sendsAsTyped): keep typed Content-Length. */
  noUpdateLength: boolean;
  /** `--strip-connection` (HTTP tabs, ignored while sendsAsTyped): strip Connection header. */
  stripConnection: boolean;
  /** `--follow-redirects` (HTTP tabs): never, onsite, inscope, or always. */
  followRedirects: RedirectPolicy;
  /** `--redirect-cookies` (HTTP tabs, when following redirects): forward Set-Cookie values. */
  redirectCookies: boolean;
  /** `--raw-encoding` (HTTP tabs): keep compressed/encoded response bytes unpacked. */
  rawEncoding: boolean;
  /** `--stream-wait` (HTTP tabs): seconds to read an SSE response stream. Empty: CLI default 5. */
  streamWait: string;
  /** `--max-events` (HTTP tabs): max SSE events to read. Empty: CLI default 100. */
  maxEvents: string;
}

/** HTTP tabs offer every option; WebSocket tabs only what `ws send` has. */
export type TabKind = "http" | "ws";

export const DEFAULT_OPTIONS: ReplayOptions = {
  http2: false,
  http3: false,
  verbatim: false,
  crlfBody: false,
  autoEncode: true,
  sni: "",
  timeout: "",
  verifyTls: false,
  noStore: false,
  environment: "",
  auth: "",
  hostHeaderTest: false,
  removeHeaders: "",
  noUpdateLength: false,
  stripConnection: false,
  followRedirects: "never",
  redirectCookies: false,
  rawEncoding: false,
  streamWait: "",
  maxEvents: "",
};

/** The CLI's default `--timeout` for both `send` and `ws send`. */
export const DEFAULT_TIMEOUT = 30;
/** The longest timeout a tab takes (a day); the CLI can't hold a much larger one. */
export const MAX_TIMEOUT = 86400;
/** CLI defaults for SSE capture flags. */
export const DEFAULT_STREAM_WAIT = 5;
export const DEFAULT_MAX_EVENTS = 100;

/** A tab's options with every field filled (tabs made before a field existed have none). */
export function withDefaults(o: Partial<ReplayOptions> | undefined): ReplayOptions {
  return { ...DEFAULT_OPTIONS, ...o };
}

/**
 * Whether the tab sends as typed. Only over HTTP/1: HTTP/2 rebuilds the request into frames from
 * the parsed text, so "as typed" means nothing on the wire there and `--verbatim` isn't passed.
 */
export function sendsAsTyped(o: Partial<ReplayOptions> | undefined): boolean {
  const f = withDefaults(o);
  return f.verbatim && !f.http2 && !f.http3;
}

/** The environment whose variables an HTTP tab's send uses: none ("") when it sends as typed. */
export function chosenEnvironment(o: Partial<ReplayOptions> | undefined): string {
  return sendsAsTyped(o) ? "" : withDefaults(o).environment;
}

/** Splits comma/newline-separated header names for `--remove-header`. */
export function parseRemoveHeaders(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    const cleaned = part.trim().replace(/:$/, "").trim();
    if (!cleaned) continue;
    const low = cleaned.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(cleaned);
  }
  return out;
}

function validHeaderName(name: string): boolean {
  return name.length > 0 && name.length <= 256 && /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name);
}

/**
 * The timeout in seconds; null for the CLI's default (empty, or exactly the default);
 * "invalid" when it isn't a plain number of seconds in range (optionsProblem says why).
 * Plain digits only: Number() would also take `0x10`, `1e3` or `+5`.
 */
function timeoutSeconds(o: ReplayOptions): number | null | "invalid" {
  const t = o.timeout.trim();
  if (!t) return null;
  if (!/^\d+(\.\d+)?$/.test(t)) return "invalid";
  const n = Number(t);
  if (!(n > 0 && n <= MAX_TIMEOUT)) return "invalid";
  return n === DEFAULT_TIMEOUT ? null : n;
}

function streamWaitSeconds(o: ReplayOptions): number | null | "invalid" {
  const s = o.streamWait.trim();
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return "invalid";
  const n = Number(s);
  if (!(n >= 0 && n <= MAX_TIMEOUT)) return "invalid";
  return n === DEFAULT_STREAM_WAIT ? null : n;
}

function maxEventsCount(o: ReplayOptions): number | null | "invalid" {
  const s = o.maxEvents.trim();
  if (!s) return null;
  if (!/^\d+$/.test(s)) return "invalid";
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 1 || n > 10_000_000) return "invalid";
  return n === DEFAULT_MAX_EVENTS ? null : n;
}

/** Why the options can't be sent, or null. */
export function optionsProblem(o: Partial<ReplayOptions> | undefined): string | null {
  const f = withDefaults(o);
  const t = f.timeout.trim();
  if (timeoutSeconds(f) === "invalid") return `Timeout must be a plain number of seconds above 0 and at most ${MAX_TIMEOUT}, such as 60 or 2.5, not "${t}"`;
  const sni = f.sni.trim();
  if (/\s/.test(sni)) return "The SNI host name can't contain spaces";
  if (sni && !validServerName(sni)) return `The SNI "${sni}" isn't a valid TLS server name (a DNS name or an IP address)`;
  if (streamWaitSeconds(f) === "invalid") return `SSE wait must be a plain number of seconds from 0 to ${MAX_TIMEOUT}, not "${f.streamWait.trim()}"`;
  if (maxEventsCount(f) === "invalid") return `Max SSE events must be a whole number >= 1, not "${f.maxEvents.trim()}"`;
  for (const h of parseRemoveHeaders(f.removeHeaders)) {
    if (!validHeaderName(h)) return `Header name "${h}" to remove contains invalid characters`;
  }
  return null;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Whether `name` is an IPv6 address as rustls reads one: Rust's own parser, which this follows
 * step by step. Eight groups of 1 to 4 hex digits, or fewer with one `::` standing for at least
 * one zero group; the last two groups may be an IPv4 address, but not before a `::`. No brackets
 * and no zone (`%eth0`). A URL's host parser is looser: it takes `::1]/x/[`, say.
 */
function validIpv6(name: string): boolean {
  let at = 0;
  // Each read moves on only if it succeeds.
  const char = (c: string) => name[at] === c && ++at > 0;
  const number = (digit: RegExp, maxDigits: number, max: number, zeroPrefix: boolean) => {
    let n = 0;
    while (at + n < name.length && digit.test(name[at + n])) n++;
    if (n === 0 || n > maxDigits || (!zeroPrefix && n > 1 && name[at] === "0")) return false;
    if (parseInt(name.slice(at, at + n), digit === HEX ? 16 : 10) > max) return false;
    at += n;
    return true;
  };
  const atomically = (read: () => boolean) => {
    const from = at;
    if (read()) return true;
    at = from;
    return false;
  };
  const ipv4 = () => [0, 1, 2, 3].every((i) => (i === 0 || char(".")) && number(DEC, 3, 255, false));
  // Up to `limit` groups, the first without a ':' before it: how many, and whether the last two
  // were an IPv4 address.
  const groups = (limit: number): [number, boolean] => {
    for (let i = 0; i < limit; i++) {
      if (i < limit - 1 && atomically(() => (i === 0 || char(":")) && ipv4())) return [i + 2, true];
      if (!atomically(() => (i === 0 || char(":")) && number(HEX, 4, 0xffff, true))) return [i, false];
    }
    return [limit, false];
  };
  const [head, headIpv4] = groups(8);
  if (head < 8) {
    if (headIpv4 || !char(":") || !char(":")) return false;
    groups(7 - head);
  }
  return at === name.length;
}

const HEX = /[0-9A-Fa-f]/;
const DEC = /[0-9]/;

/**
 * Whether `name` is a TLS server name `--sni` takes: an IP address, or a DNS name as rustls
 * reads one (at most 253 bytes; labels of 1 to 63 letters, digits, `_` and `-`, not starting or
 * ending with `-`; a trailing dot allowed; the last label not all digits).
 */
export function validServerName(name: string): boolean {
  if (IPV4.test(name)) return true;
  if (name.includes(":")) return validIpv6(name);
  if (!name || name.length > 253) return false;
  const labels = (name.endsWith(".") ? name.slice(0, -1) : name).split(".");
  if (!labels.every((l) => /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$/.test(l))) return false;
  return !/^\d+$/.test(labels[labels.length - 1]);
}

/** A tab's options as `replay tabs save` keeps them (`options`), or undefined when all are defaults. */
export interface SavedOptions {
  http2?: true;
  http3?: true;
  verbatim?: true;
  crlfBody?: true;
  autoEncode?: false;
  sni?: string;
  timeout?: number;
  verifyTls?: true;
  environment?: string;
  auth?: string;
  hostHeaderTest?: true;
  removeHeaders?: string[];
  noUpdateLength?: true;
  stripConnection?: true;
  followRedirects?: Exclude<RedirectPolicy, "never">;
  redirectCookies?: true;
  rawEncoding?: true;
  streamWait?: number;
  maxEvents?: number;
}

/**
 * The options kept with a saved tab, in the order the CLI writes them. Never Don't record: a
 * reopened tab, or one an agent prepared, must not make a person's send unrecorded. An SNI or
 * timeout that isn't valid yet (still being typed) is left out rather than failing the save.
 */
export function savedOptions(o: Partial<ReplayOptions> | undefined, kind: TabKind): SavedOptions | undefined {
  const f = withDefaults(o);
  const out: SavedOptions = {};
  if (kind === "http" && f.http2) out.http2 = true;
  if (kind === "http" && f.http3) out.http3 = true;
  if (kind === "http" && f.verbatim) out.verbatim = true;
  if (kind === "http" && f.crlfBody) out.crlfBody = true;
  if (kind === "http" && f.autoEncode === false) out.autoEncode = false;
  const sni = f.sni.trim();
  if (sni && validServerName(sni)) out.sni = sni;
  const t = timeoutSeconds(f);
  if (typeof t === "number") out.timeout = t;
  if (f.verifyTls) out.verifyTls = true;
  if (kind === "http" && f.environment) out.environment = f.environment;
  const auth = f.auth.trim();
  if (auth && auth.length <= 128 && !/[\u0000-\u001f\u007f]/.test(auth)) out.auth = auth;
  if (f.hostHeaderTest) out.hostHeaderTest = true;
  const removeHeaders = parseRemoveHeaders(f.removeHeaders).filter(validHeaderName);
  if (removeHeaders.length) out.removeHeaders = removeHeaders;
  if (kind === "http" && f.noUpdateLength) out.noUpdateLength = true;
  if (kind === "http" && f.stripConnection) out.stripConnection = true;
  if (kind === "http" && f.followRedirects !== "never") out.followRedirects = f.followRedirects;
  if (kind === "http" && f.redirectCookies) out.redirectCookies = true;
  if (kind === "http" && f.rawEncoding) out.rawEncoding = true;
  const sw = streamWaitSeconds(f);
  if (kind === "http" && typeof sw === "number") out.streamWait = sw;
  const me = maxEventsCount(f);
  if (kind === "http" && typeof me === "number") out.maxEvents = me;
  return Object.keys(out).length ? out : undefined;
}

/** A saved tab's options back as a tab's; anything unknown or out of range is ignored. */
export function optionsFromSaved(v: unknown, kind: TabKind): Partial<ReplayOptions> | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Record<string, unknown>;
  const out: Partial<ReplayOptions> = {};
  if (kind === "http" && s.http2 === true) out.http2 = true;
  if (kind === "http" && s.http3 === true) out.http3 = true;
  if (kind === "http" && s.verbatim === true) out.verbatim = true;
  if (kind === "http" && s.crlfBody === true) out.crlfBody = true;
  if (kind === "http" && s.autoEncode === false) out.autoEncode = false;
  if (typeof s.sni === "string" && validServerName(s.sni)) out.sni = s.sni;
  if (typeof s.timeout === "number" && s.timeout > 0 && s.timeout <= MAX_TIMEOUT) out.timeout = String(s.timeout);
  if (s.verifyTls === true) out.verifyTls = true;
  if (kind === "http" && typeof s.environment === "string" && s.environment) out.environment = s.environment;
  if (typeof s.auth === "string" && s.auth.trim() && s.auth.trim().length <= 128 && !/[\u0000-\u001f\u007f]/.test(s.auth)) {
    out.auth = s.auth.trim();
  }
  if (s.hostHeaderTest === true) out.hostHeaderTest = true;
  if (Array.isArray(s.removeHeaders)) {
    const valid = s.removeHeaders.filter((h): h is string => typeof h === "string" && validHeaderName(h));
    if (valid.length) out.removeHeaders = valid.join(", ");
  }
  if (kind === "http" && s.noUpdateLength === true) out.noUpdateLength = true;
  if (kind === "http" && s.stripConnection === true) out.stripConnection = true;
  if (kind === "http" && (s.followRedirects === "onsite" || s.followRedirects === "inscope" || s.followRedirects === "always")) {
    out.followRedirects = s.followRedirects;
  }
  if (kind === "http" && s.redirectCookies === true) out.redirectCookies = true;
  if (kind === "http" && s.rawEncoding === true) out.rawEncoding = true;
  if (kind === "http" && typeof s.streamWait === "number" && s.streamWait >= 0 && s.streamWait <= MAX_TIMEOUT) {
    out.streamWait = String(s.streamWait);
  }
  if (kind === "http" && typeof s.maxEvents === "number" && Number.isInteger(s.maxEvents) && s.maxEvents >= 1) {
    out.maxEvents = String(s.maxEvents);
  }
  return Object.keys(out).length ? out : undefined;
}

/** The flags for the options that aren't the default, as `--flag` or `--flag=value`. */
export function optionArgs(o: Partial<ReplayOptions> | undefined, kind: TabKind): string[] {
  const f = withDefaults(o);
  const args: string[] = [];
  const typed = sendsAsTyped(f);
  if (kind === "http" && f.http2) args.push("--http2");
  if (kind === "http" && f.http3) args.push("--http3");
  if (kind === "http" && typed) args.push("--verbatim");
  if (kind === "http" && !typed && f.noUpdateLength) args.push("--no-update-length");
  if (kind === "http" && !typed && f.stripConnection) args.push("--strip-connection");
  if (kind === "http" && f.followRedirects !== "never") args.push(`--follow-redirects=${f.followRedirects}`);
  if (kind === "http" && f.followRedirects !== "never" && f.redirectCookies) args.push("--redirect-cookies");
  if (kind === "http" && f.rawEncoding) args.push("--raw-encoding");
  const sw = streamWaitSeconds(f);
  if (kind === "http" && typeof sw === "number") args.push(`--stream-wait=${sw}`);
  const me = maxEventsCount(f);
  if (kind === "http" && typeof me === "number") args.push(`--max-events=${me}`);
  if (f.hostHeaderTest) args.push("--host-header-test");
  for (const h of parseRemoveHeaders(f.removeHeaders)) {
    if (validHeaderName(h)) args.push(`--remove-header=${h}`);
  }
  if (f.auth.trim()) args.push(`--auth=${f.auth.trim()}`);
  if (f.sni.trim()) args.push(`--sni=${f.sni.trim()}`);
  const t = timeoutSeconds(f);
  if (typeof t === "number") args.push(`--timeout=${t}`);
  if (f.verifyTls) args.push("--verify-tls");
  if (f.noStore) args.push("--no-store");
  if (kind === "http" && chosenEnvironment(f)) args.push(`--environment=${chosenEnvironment(f)}`);
  return args;
}

/** `send` arguments for a Replay tab; the request goes on stdin. */
export function sendArgs(target: string, o: Partial<ReplayOptions> | undefined): string[] {
  return ["send", `--target=${target}`, ...optionArgs(o, "http"), "-"];
}

/**
 * How Copy as cURL follows the tab's options (`toCurl`'s `send`): HTTP/2, `-k` unless Verify
 * TLS is on (Send doesn't check certificates either), the timeout as `--max-time`, and a
 * warning for "send as typed" and SNI, which curl can't reproduce. The CRLF body is already in
 * the text requestToSend gives; Don't record has nothing to do with curl.
 */
export function curlOptions(o: Partial<ReplayOptions> | undefined): { http2: boolean; http3: boolean; insecure: boolean; asTyped: boolean; sni: string; timeout?: number } {
  const f = withDefaults(o);
  const t = timeoutSeconds(f);
  return { http2: f.http2, http3: f.http3, insecure: !f.verifyTls, asTyped: sendsAsTyped(f), sni: f.sni.trim(), ...(typeof t === "number" ? { timeout: t } : {}) };
}

/** What a send used that isn't the default: its options, and the environment it was sent with. */
export function activeLabels(o: Partial<ReplayOptions> | undefined, kind: TabKind): string[] {
  const environment = kind === "http" && chosenEnvironment(o);
  return [...optionLabels(o, kind), ...(environment ? [`environment ${environment}`] : [])];
}

/** Short labels for the options that aren't the default, shown on the tab beside its environment. */
export function optionLabels(o: Partial<ReplayOptions> | undefined, kind: TabKind): string[] {
  const f = withDefaults(o);
  const out: string[] = [];
  const typed = sendsAsTyped(f);
  if (kind === "http" && f.http2) out.push("HTTP/2");
  if (kind === "http" && f.http3) out.push("HTTP/3");
  if (kind === "http" && typed) out.push("as typed");
  if (kind === "http" && !typed && f.noUpdateLength) out.push("keep Content-Length");
  if (kind === "http" && !typed && f.stripConnection) out.push("strip Connection");
  if (kind === "http" && f.followRedirects !== "never") out.push(`redirects ${f.followRedirects}`);
  if (kind === "http" && f.followRedirects !== "never" && f.redirectCookies) out.push("redirect cookies");
  if (kind === "http" && f.rawEncoding) out.push("raw encoding");
  const sw = streamWaitSeconds(f);
  if (kind === "http" && sw === "invalid") out.push("SSE wait invalid");
  else if (kind === "http" && sw != null) out.push(`SSE wait ${sw} s`);
  const me = maxEventsCount(f);
  if (kind === "http" && me === "invalid") out.push("max events invalid");
  else if (kind === "http" && me != null) out.push(`max ${me} events`);
  if (f.hostHeaderTest) out.push("foreign Host");
  const rem = parseRemoveHeaders(f.removeHeaders).filter(validHeaderName);
  if (rem.length) out.push(`strip ${rem.join(", ")}`);
  if (f.auth.trim()) out.push(`auth ${f.auth.trim()}`);
  if (kind === "http" && f.crlfBody) out.push("CRLF body");
  if (kind === "http" && !typed && !f.autoEncode) out.push("no auto-encode");
  if (f.sni.trim()) out.push(`SNI ${f.sni.trim()}`);
  const t = timeoutSeconds(f);
  if (t === "invalid") out.push("timeout invalid");
  else if (t != null) out.push(`timeout ${t} s`);
  if (f.verifyTls) out.push("verify TLS");
  if (f.noStore) out.push("not recorded");
  return out;
}

const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** The head's line breaks and the header end as CRLF; the body keeps its bytes. */
export function crlfHead(raw: string): string {
  const { head, sep, body } = splitRaw(raw);
  return crlf(head) + (sep ? "\r\n\r\n" : "") + body;
}

/** A text body's line breaks as CRLF; the head is left alone. */
export function crlfBody(raw: string): string {
  const { head, sep, body } = splitRaw(raw);
  return sep ? head + sep + crlf(body) : raw;
}

/**
 * The request text a send writes on stdin and how many characters auto URL-encode changed.
 * Sent as typed (`--verbatim`, HTTP/1 only), the CLI changes nothing, so the head's line
 * breaks are written as CRLF here (the editor holds only \n there) and auto URL-encode is
 * skipped. Otherwise the CLI turns the head's line breaks into CRLF and fixes Content-Length.
 * Either way the body is as the editor holds it (an unedited one keeps its bytes), unless
 * "CRLF body" is on. With an environment chosen, names in double braces aren't encoded:
 * the CLI wouldn't find them.
 */
export function requestToSend(
  raw: string,
  o: { binary?: boolean; autoEncode?: boolean; options?: Partial<ReplayOptions> },
): { text: string; encoded: number } {
  const f = withDefaults(o.options);
  const autoEncode = o.autoEncode ?? f.autoEncode;
  const split = chosenEnvironment(f) ? splitVariables : undefined;
  const out = sendsAsTyped(f) ? { text: crlfHead(raw), encoded: 0 } : autoEncode ? autoEncodeRequest(raw, split) : { text: raw, encoded: 0 };
  if (f.crlfBody && !o.binary) out.text = crlfBody(out.text);
  return out;
}

/** What the send of a step in a tab's history used, when that isn't what the tab now has. */
export function sentWithNote(sentLabels: string[] | undefined, current: string[]): string | null {
  if (!sentLabels || sentLabels.join("\n") === current.join("\n")) return null;
  return sentLabels.length ? `sent with: ${sentLabels.join(", ")}` : "sent with the default options";
}
