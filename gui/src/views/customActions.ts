import { md5Hex, encodeCodec, decodeCodec, parseRequestMessage, parseResponseMessage, extractRequestUrl } from "./httpMessage.ts";

export type ActionHook = "manual" | "pre-send" | "post-response";

export interface CustomAction {
  id: string;
  name: string;
  description: string;
  code: string;
  builtIn?: boolean;
  hook?: ActionHook;
}

export interface CustomActionResult {
  ok: boolean;
  rawRequest: string;
  target: string;
  logs: string[];
  changed?: boolean;
  error?: string;
}

export interface ScopedFetchResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface CustomActionContext {
  rawRequest: string;
  rawResponse: string;
  target: string;
  env?: Record<string, string>;
  onSetEnv?: (name: string, value: string) => void | Promise<void>;
  onFetch?: (
    input: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Promise<ScopedFetchResponse>;
  skipLengthUpdate?: boolean;
}

const STORAGE_KEY = "brainproxy.repeater.customActions.v1";

function storageKeyForProject(project?: string): string {
  const clean = project?.trim();
  return clean ? `${STORAGE_KEY}:${clean}` : STORAGE_KEY;
}

export const SCRIPT_API_HELP: { name: string; desc: string }[] = [
  { name: "method, targetPath, url, body, target", desc: "Active request attributes and target URL." },
  { name: "rawRequest, rawResponse", desc: "Raw request and last received response text." },
  { name: "getHeader(n) / setHeader(n, v) / removeHeader(n)", desc: "Inspect or modify request headers cleanly." },
  { name: "setMethod(m) / setPath(p) / setBody(b) / setTarget(t)", desc: "Mutate request line, body, or target." },
  { name: "getResponseHeader(n) / getResponseBody()", desc: "Extract values from the latest response." },
  { name: "getEnv(k) / setEnvVar(k, v)", desc: "Read or update environment variables from scripts." },
  { name: "await fetch(url, { method, headers, body })", desc: "Send a scoped helper HTTP request via brainproxy CLI." },
  { name: "encode.* / decode.*", desc: "url, base64, base64url, hex, html helpers." },
  { name: "md5(s) / sha256Hex(s) / hmacSha256Hex(key, msg)", desc: "Cryptographic signing and hashing helpers." },
  { name: "log(...args)", desc: "Print entries into the action execution log." },
];

export const BUILTIN_CUSTOM_ACTIONS: CustomAction[] = [
  {
    id: "builtin-nonce-timestamp",
    name: "Inject Timestamp & Nonce Headers",
    description: "Adds X-Timestamp (epoch ms) and X-Request-Nonce headers cleanly and recalculates Content-Length.",
    builtIn: true,
    hook: "manual",
    code: [
      "// Add fresh anti-replay timestamp & random nonce headers",
      "const ts = String(Date.now());",
      "const nonce = md5(ts + ':' + Math.random()).slice(0, 16);",
      "setHeader('X-Timestamp', ts);",
      "setHeader('X-Request-Nonce', nonce);",
      "log('Set X-Timestamp=' + ts + ' X-Request-Nonce=' + nonce);",
    ].join("\n"),
  },
  {
    id: "builtin-hmac-sha256",
    name: "Sign Request (HMAC-SHA256)",
    description: "Computes HMAC-SHA256 over METHOD\\nPATH\\nBODY and stores it in X-Signature.",
    builtIn: true,
    hook: "manual",
    code: [
      "// Set SIGNING_SECRET env var or click Edit/Duplicate to customize secret",
      "const secret = getEnv('SIGNING_SECRET') || 'change-me-secret';",
      "const payload = method + '\\n' + targetPath + '\\n' + body;",
      "const sig = await hmacSha256Hex(secret, payload);",
      "setHeader('X-Signature', sig);",
      "log('Signed payload (' + payload.length + ' chars) -> ' + sig);",
    ].join("\n"),
  },
  {
    id: "builtin-decode-bearer",
    name: "Inspect Bearer JWT",
    description: "Decodes any Authorization: Bearer JWT header into the action output log.",
    builtIn: true,
    hook: "manual",
    code: [
      "const auth = getHeader('authorization') || '';",
      "const m = /Bearer\\s+([A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+)/i.exec(auth);",
      "if (!m) { log('No Bearer JWT found in Authorization header.'); return; }",
      "const parts = m[1].split('.');",
      "log('Header: ' + decode.base64url(parts[0]));",
      "log('Payload: ' + decode.base64url(parts[1]));",
    ].join("\n"),
  },
  {
    id: "builtin-extract-csrf",
    name: "Extract CSRF Token from Response",
    description: "Searches the latest response body for a CSRF token field/JSON key and updates X-CSRF-Token & env.",
    builtIn: true,
    hook: "manual",
    code: [
      "const respBody = getResponseBody();",
      "if (!respBody) { log('No response body yet.'); return; }",
      "const m = /(?:name=[\"']csrf[_-]?token[\"'][^>]*value=|\"csrf[_-]?token\"\\s*:\\s*)[\"']([^\"']+)[\"']/i.exec(respBody);",
      "if (!m) { log('No CSRF token pattern matched in response.'); return; }",
      "setHeader('X-CSRF-Token', m[1]);",
      "await setEnvVar('CSRF_TOKEN', m[1]);",
      "log('Updated X-CSRF-Token and env CSRF_TOKEN=' + m[1]);",
    ].join("\n"),
  },
  {
    id: "builtin-bypass-headers",
    name: "Add Cache & Forwarded Bypass Headers",
    description: "Adds Cache-Control: no-cache and X-Forwarded-For: 127.0.0.1 for proxy/ACL testing.",
    builtIn: true,
    hook: "manual",
    code: [
      "setHeader('X-Forwarded-For', '127.0.0.1');",
      "setHeader('X-Original-URL', targetPath);",
      "setHeader('Cache-Control', 'no-cache, no-store');",
      "log('Added forwarding and cache-bypass test headers.');",
    ].join("\n"),
  },
  {
    id: "builtin-format-json",
    name: "Minify / Compact JSON Body",
    description: "Re-serializes a JSON request body cleanly without extra whitespace.",
    builtIn: true,
    hook: "manual",
    code: [
      "if (!body.trim()) { log('Empty body.'); return; }",
      "const parsed = JSON.parse(body);",
      "setBody(JSON.stringify(parsed));",
      "log('Compacted JSON body to ' + getBody().length + ' chars.');",
    ].join("\n"),
  },
];

function safeStorage(): Storage | null {
  try {
    return typeof globalThis !== "undefined" && "localStorage" in globalThis ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function loadCustomActions(project?: string): CustomAction[] {
  const storage = safeStorage();
  if (!storage) return BUILTIN_CUSTOM_ACTIONS.map((a) => ({ ...a }));
  try {
    const raw = storage.getItem(storageKeyForProject(project)) ?? (project ? storage.getItem(STORAGE_KEY) : null);
    if (!raw) return BUILTIN_CUSTOM_ACTIONS.map((a) => ({ ...a }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return BUILTIN_CUSTOM_ACTIONS.map((a) => ({ ...a }));
    const userActions = parsed.filter(
      (a): a is CustomAction => Boolean(a && typeof a.id === "string" && typeof a.name === "string" && typeof a.code === "string"),
    );
    const mergedBuiltins = BUILTIN_CUSTOM_ACTIONS.filter((b) => !userActions.some((u) => u.id === b.id));
    return [...userActions, ...mergedBuiltins];
  } catch {
    return BUILTIN_CUSTOM_ACTIONS.map((a) => ({ ...a }));
  }
}

export function saveCustomActions(actions: CustomAction[], project?: string): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKeyForProject(project), JSON.stringify(actions));
  } catch {}
}

export function duplicateCustomAction(src: CustomAction): CustomAction {
  return {
    id: `action_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${src.name} (copy)`,
    description: src.description,
    code: src.code,
    builtIn: false,
    hook: src.hook ?? "manual",
  };
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(message: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ============================================================================
// Zero-eval JS Expression / Statement Interpreter (CSP-safe without Function())
// ============================================================================

type TokKind =
  | "num"
  | "str"
  | "tpl"
  | "regex"
  | "id"
  | "op"
  | "punc"
  | "eof";

interface Token {
  kind: TokKind;
  val: string;
  flags?: string;
  parts?: { raw: string; expr?: string }[];
  pos: number;
}

const MULTI_OPS = [
  ">>>", "===", "!==", "...", "<<=", ">>=", "**=",
  "==", "!=", "<=", ">=", "=>", "&&", "||", "??",
  "**", "++", "--", "+=", "-=", "*=", "/=", "%=",
  "?.", "<<", ">>",
];

const NO_REGEX_PREV_KW = new Set(["true", "false", "null", "undefined", "this", "super"]);
const REGEX_PREV_KW = new Set(["return", "throw", "case", "typeof", "void", "delete", "await", "in", "instanceof", "else", "do"]);

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;

  const prevAllowsRegex = (): boolean => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === "punc") return ["(", "[", "{", ";", ",", ":"].includes(prev.val);
    if (prev.kind === "op") return prev.val !== "++" && prev.val !== "--";
    if (prev.kind === "id") return REGEX_PREV_KW.has(prev.val) && !NO_REGEX_PREV_KW.has(prev.val);
    return false;
  };

  while (i < n) {
    const ch = src[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }

    const start = i;

    if (ch === "'" || ch === "\"") {
      const q = ch;
      i++;
      let s = "";
      while (i < n && src[i] !== q) {
        if (src[i] === "\\") {
          i++;
          const esc = src[i++] ?? "";
          if (esc === "n") s += "\n";
          else if (esc === "r") s += "\r";
          else if (esc === "t") s += "\t";
          else if (esc === "b") s += "\b";
          else if (esc === "f") s += "\f";
          else if (esc === "0") s += "\0";
          else if (esc === "x" && /^[0-9a-fA-F]{2}/.test(src.slice(i, i + 2))) {
            s += String.fromCharCode(parseInt(src.slice(i, i + 2), 16));
            i += 2;
          } else if (esc === "u" && /^[0-9a-fA-F]{4}/.test(src.slice(i, i + 4))) {
            s += String.fromCharCode(parseInt(src.slice(i, i + 4), 16));
            i += 4;
          } else {
            s += esc;
          }
        } else {
          s += src[i++];
        }
      }
      if (src[i] !== q) throw new SyntaxError("Unterminated string literal");
      i++;
      tokens.push({ kind: "str", val: s, pos: start });
      continue;
    }

    if (ch === "`") {
      i++;
      const parts: { raw: string; expr?: string }[] = [];
      let rawBuf = "";
      while (i < n && src[i] !== "`") {
        if (src[i] === "\\") {
          i++;
          const esc = src[i++] ?? "";
          if (esc === "n") rawBuf += "\n";
          else if (esc === "r") rawBuf += "\r";
          else if (esc === "t") rawBuf += "\t";
          else rawBuf += esc;
        } else if (src[i] === "$" && src[i + 1] === "{") {
          i += 2;
          let depth = 1;
          let exprSrc = "";
          while (i < n && depth > 0) {
            const c = src[i++];
            if (c === "'" || c === "\"") {
              exprSrc += c;
              while (i < n && src[i] !== c) {
                if (src[i] === "\\") exprSrc += src[i++] + (src[i++] ?? "");
                else exprSrc += src[i++];
              }
              exprSrc += src[i++] ?? "";
              continue;
            }
            if (c === "{") depth++;
            else if (c === "}") {
              depth--;
              if (depth === 0) break;
            }
            exprSrc += c;
          }
          parts.push({ raw: rawBuf, expr: exprSrc });
          rawBuf = "";
        } else {
          rawBuf += src[i++];
        }
      }
      if (src[i] !== "`") throw new SyntaxError("Unterminated template literal");
      i++;
      parts.push({ raw: rawBuf });
      tokens.push({ kind: "tpl", val: "", parts, pos: start });
      continue;
    }

    if (ch === "/" && prevAllowsRegex()) {
      i++;
      let pattern = "";
      let inClass = false;
      while (i < n) {
        const c = src[i++];
        if (c === "\\") {
          pattern += c + (src[i++] ?? "");
        } else if (c === "[") {
          inClass = true;
          pattern += c;
        } else if (c === "]" && inClass) {
          inClass = false;
          pattern += c;
        } else if (c === "/" && !inClass) {
          break;
        } else if (c === "\n") {
          throw new SyntaxError("Unterminated regular expression literal");
        } else {
          pattern += c;
        }
      }
      let flags = "";
      while (i < n && /[a-z]/i.test(src[i])) flags += src[i++];
      tokens.push({ kind: "regex", val: pattern, flags, pos: start });
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      let numStr = "";
      if (src.slice(i, i + 2).toLowerCase() === "0x") {
        numStr = src.slice(i, i + 2);
        i += 2;
        while (i < n && /[0-9a-fA-F_]/.test(src[i])) numStr += src[i++];
      } else {
        while (i < n && /[0-9_]/.test(src[i])) numStr += src[i++];
        if (src[i] === "." && /[0-9]/.test(src[i + 1] ?? "")) {
          numStr += src[i++];
          while (i < n && /[0-9_]/.test(src[i])) numStr += src[i++];
        }
        if ((src[i] === "e" || src[i] === "E")) {
          numStr += src[i++];
          if (src[i] === "+" || src[i] === "-") numStr += src[i++];
          while (i < n && /[0-9_]/.test(src[i])) numStr += src[i++];
        }
      }
      tokens.push({ kind: "num", val: numStr.replace(/_/g, ""), pos: start });
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let id = "";
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) id += src[i++];
      tokens.push({ kind: "id", val: id, pos: start });
      continue;
    }

    const multi = MULTI_OPS.find((op) => src.startsWith(op, i));
    if (multi) {
      i += multi.length;
      tokens.push({ kind: multi === "..." ? "punc" : "op", val: multi, pos: start });
      continue;
    }

    if ("(){}[];,.:".includes(ch)) {
      i++;
      tokens.push({ kind: "punc", val: ch, pos: start });
      continue;
    }

    if ("+-*/%<>=!&|^~?".includes(ch)) {
      i++;
      tokens.push({ kind: "op", val: ch, pos: start });
      continue;
    }

    throw new SyntaxError(`Unexpected character '${ch}' at position ${start}`);
  }

  tokens.push({ kind: "eof", val: "", pos: i });
  return tokens;
}

type Pattern =
  | { type: "id"; name: string }
  | { type: "obj"; props: { key: string; target: Pattern; def?: Expr }[] }
  | { type: "arr"; items: (Pattern | null)[] };

type Stmt =
  | { type: "block"; body: Stmt[] }
  | { type: "empty" }
  | { type: "var"; kind: "const" | "let" | "var"; decls: { pattern: Pattern; init?: Expr }[] }
  | { type: "fnDecl"; name: string; params: Pattern[]; body: Stmt; isAsync: boolean }
  | { type: "if"; test: Expr; cons: Stmt; alt?: Stmt }
  | { type: "while"; test: Expr; body: Stmt }
  | { type: "for"; init?: Stmt; test?: Expr; update?: Expr; body: Stmt }
  | { type: "forIter"; mode: "of" | "in"; varKind: "const" | "let" | "var"; pattern: Pattern; iter: Expr; body: Stmt }
  | { type: "switch"; disc: Expr; cases: { test?: Expr; body: Stmt[] }[] }
  | { type: "try"; block: Stmt; handler?: { param?: string; body: Stmt }; finalizer?: Stmt }
  | { type: "return"; arg?: Expr }
  | { type: "throw"; arg: Expr }
  | { type: "break" }
  | { type: "continue" }
  | { type: "expr"; expr: Expr };

type Expr =
  | { type: "lit"; val: unknown }
  | { type: "regex"; pattern: string; flags: string }
  | { type: "tpl"; parts: { raw: string; expr?: Expr }[] }
  | { type: "id"; name: string }
  | { type: "arr"; items: ({ spread?: Expr } | { expr?: Expr })[] }
  | { type: "obj"; props: ({ spread: Expr } | { keyExpr: Expr | string; val: Expr })[] }
  | { type: "fn"; name?: string; params: Pattern[]; body: Stmt | Expr; isAsync: boolean }
  | { type: "unary"; op: string; arg: Expr; prefix: boolean }
  | { type: "await"; arg: Expr }
  | { type: "new"; callee: Expr; args: { expr: Expr; spread?: boolean }[] }
  | { type: "call"; callee: Expr; args: { expr: Expr; spread?: boolean }[]; optional?: boolean }
  | { type: "member"; obj: Expr; prop: Expr | string; computed: boolean; optional?: boolean }
  | { type: "bin"; op: string; left: Expr; right: Expr }
  | { type: "cond"; test: Expr; cons: Expr; alt: Expr }
  | { type: "assign"; op: string; left: Expr; right: Expr };

function parseProgram(tokens: Token[]): Stmt[] {
  let pos = 0;
  const peek = (off = 0): Token => tokens[pos + off] ?? tokens[tokens.length - 1];
  const next = (): Token => tokens[pos++] ?? tokens[tokens.length - 1];
  const match = (kind: TokKind, val?: string): boolean => {
    const t = peek();
    if (t.kind !== kind || (val !== undefined && t.val !== val)) return false;
    pos++;
    return true;
  };
  const expect = (kind: TokKind, val?: string): Token => {
    const t = peek();
    if (t.kind !== kind || (val !== undefined && t.val !== val)) {
      throw new SyntaxError(`Expected ${val ?? kind}, found '${t.val || t.kind}' at ${t.pos}`);
    }
    pos++;
    return t;
  };
  const optSemi = () => {
    while (peek().kind === "punc" && peek().val === ";") next();
  };

  function parsePattern(): Pattern {
    if (match("punc", "{")) {
      const props: { key: string; target: Pattern; def?: Expr }[] = [];
      while (!(peek().kind === "punc" && peek().val === "}")) {
        const keyTok = expect("id");
        let target: Pattern = { type: "id", name: keyTok.val };
        if (match("punc", ":")) target = parsePattern();
        let def: Expr | undefined;
        if (match("op", "=")) def = parseExpr();
        props.push({ key: keyTok.val, target, def });
        if (!match("punc", ",")) break;
      }
      expect("punc", "}");
      return { type: "obj", props };
    }
    if (match("punc", "[")) {
      const items: (Pattern | null)[] = [];
      while (!(peek().kind === "punc" && peek().val === "]")) {
        if (match("punc", ",")) {
          items.push(null);
          continue;
        }
        items.push(parsePattern());
        if (!match("punc", ",")) break;
      }
      expect("punc", "]");
      return { type: "arr", items };
    }
    return { type: "id", name: expect("id").val };
  }

  function parseParamList(): Pattern[] {
    const params: Pattern[] = [];
    expect("punc", "(");
    while (!(peek().kind === "punc" && peek().val === ")")) {
      if (match("punc", "...")) {
        params.push({ type: "id", name: `...${expect("id").val}` });
        break;
      }
      params.push(parsePattern());
      if (match("op", "=")) parseExpr();
      if (!match("punc", ",")) break;
    }
    expect("punc", ")");
    return params;
  }

  function parseStmt(): Stmt {
    const t = peek();
    if (t.kind === "punc" && t.val === ";") {
      next();
      return { type: "empty" };
    }
    if (t.kind === "punc" && t.val === "{") return parseBlock();
    if (t.kind === "id") {
      if (t.val === "const" || t.val === "let" || t.val === "var") {
        const s = parseVarStmt(true);
        optSemi();
        return s;
      }
      if (t.val === "function" || (t.val === "async" && peek(1).kind === "id" && peek(1).val === "function")) {
        const isAsync = t.val === "async";
        if (isAsync) next();
        next();
        const name = expect("id").val;
        const params = parseParamList();
        const body = parseBlock();
        return { type: "fnDecl", name, params, body, isAsync };
      }
      if (t.val === "if") {
        next();
        expect("punc", "(");
        const test = parseExpr();
        expect("punc", ")");
        const cons = parseStmt();
        const alt = peek().kind === "id" && peek().val === "else" ? (next(), parseStmt()) : undefined;
        return { type: "if", test, cons, alt };
      }
      if (t.val === "while") {
        next();
        expect("punc", "(");
        const test = parseExpr();
        expect("punc", ")");
        return { type: "while", test, body: parseStmt() };
      }
      if (t.val === "for") {
        next();
        expect("punc", "(");
        const first = peek();
        if (first.kind === "id" && (first.val === "const" || first.val === "let" || first.val === "var")) {
          const save = pos;
          const varKind = next().val as "const" | "let" | "var";
          const pat = parsePattern();
          if (peek().kind === "id" && (peek().val === "of" || peek().val === "in")) {
            const mode = next().val as "of" | "in";
            const iter = parseExpr();
            expect("punc", ")");
            return { type: "forIter", mode, varKind, pattern: pat, iter, body: parseStmt() };
          }
          pos = save;
        }
        let init: Stmt | undefined;
        if (!(peek().kind === "punc" && peek().val === ";")) {
          if (peek().kind === "id" && ["const", "let", "var"].includes(peek().val)) init = parseVarStmt(false);
          else init = { type: "expr", expr: parseExpr() };
        }
        expect("punc", ";");
        const test = !(peek().kind === "punc" && peek().val === ";") ? parseExpr() : undefined;
        expect("punc", ";");
        const update = !(peek().kind === "punc" && peek().val === ")") ? parseExpr() : undefined;
        expect("punc", ")");
        return { type: "for", init, test, update, body: parseStmt() };
      }
      if (t.val === "switch") {
        next();
        expect("punc", "(");
        const disc = parseExpr();
        expect("punc", ")");
        expect("punc", "{");
        const cases: { test?: Expr; body: Stmt[] }[] = [];
        while (!(peek().kind === "punc" && peek().val === "}")) {
          let test: Expr | undefined;
          if (match("id", "case")) {
            test = parseExpr();
            expect("punc", ":");
          } else if (match("id", "default")) {
            expect("punc", ":");
          } else {
            throw new SyntaxError("Expected case or default inside switch");
          }
          const body: Stmt[] = [];
          while (!(peek().kind === "punc" && peek().val === "}") && !(peek().kind === "id" && (peek().val === "case" || peek().val === "default"))) {
            body.push(parseStmt());
          }
          cases.push({ test, body });
        }
        expect("punc", "}");
        return { type: "switch", disc, cases };
      }
      if (t.val === "try") {
        next();
        const block = parseBlock();
        let handler: { param?: string; body: Stmt } | undefined;
        if (match("id", "catch")) {
          let param: string | undefined;
          if (match("punc", "(")) {
            param = expect("id").val;
            expect("punc", ")");
          }
          handler = { param, body: parseBlock() };
        }
        let finalizer: Stmt | undefined;
        if (match("id", "finally")) finalizer = parseBlock();
        return { type: "try", block, handler, finalizer };
      }
      if (t.val === "return") {
        next();
        if (peek().kind === "punc" && (peek().val === ";" || peek().val === "}")) {
          optSemi();
          return { type: "return" };
        }
        if (peek().kind === "eof") return { type: "return" };
        const arg = parseExpr();
        optSemi();
        return { type: "return", arg };
      }
      if (t.val === "throw") {
        next();
        const arg = parseExpr();
        optSemi();
        return { type: "throw", arg };
      }
      if (t.val === "break") {
        next();
        optSemi();
        return { type: "break" };
      }
      if (t.val === "continue") {
        next();
        optSemi();
        return { type: "continue" };
      }
    }
    const expr = parseExpr();
    optSemi();
    return { type: "expr", expr };
  }

  function parseBlock(): Stmt {
    expect("punc", "{");
    const body: Stmt[] = [];
    while (!(peek().kind === "punc" && peek().val === "}") && peek().kind !== "eof") {
      body.push(parseStmt());
    }
    expect("punc", "}");
    return { type: "block", body };
  }

  function parseVarStmt(allowInitRequired: boolean): Stmt {
    const kind = next().val as "const" | "let" | "var";
    const decls: { pattern: Pattern; init?: Expr }[] = [];
    for (;;) {
      const pattern = parsePattern();
      let init: Expr | undefined;
      if (match("op", "=")) init = parseExpr();
      else if (allowInitRequired && kind === "const") throw new SyntaxError("Missing initializer in const declaration");
      decls.push({ pattern, init });
      if (!match("punc", ",")) break;
    }
    return { type: "var", kind, decls };
  }

  function parseExpr(): Expr {
    return parseAssign();
  }

  const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**="]);
  function parseAssign(): Expr {
    const left = parseCond();
    if (peek().kind === "op" && ASSIGN_OPS.has(peek().val)) {
      const op = next().val;
      const right = parseAssign();
      return { type: "assign", op, left, right };
    }
    return left;
  }

  function parseCond(): Expr {
    const test = parseBin(0);
    if (match("op", "?")) {
      const cons = parseAssign();
      expect("punc", ":");
      const alt = parseAssign();
      return { type: "cond", test, cons, alt };
    }
    return test;
  }

  const PREC: Record<string, number> = {
    "??": 1, "||": 1,
    "&&": 2,
    "|": 3, "^": 4, "&": 5,
    "==": 6, "!=": 6, "===": 6, "!==": 6,
    "<": 7, "<=": 7, ">": 7, ">=": 7, "in": 7, "instanceof": 7,
    "<<": 8, ">>": 8, ">>>": 8,
    "+": 9, "-": 9,
    "*": 10, "/": 10, "%": 10,
    "**": 11,
  };

  function parseBin(minPrec: number): Expr {
    let left = parseUnary();
    for (;;) {
      const t = peek();
      const op = t.kind === "op" ? t.val : t.kind === "id" && (t.val === "in" || t.val === "instanceof") ? t.val : "";
      const p = op ? PREC[op] ?? -1 : -1;
      if (p < minPrec) break;
      next();
      const nextMin = op === "**" ? p : p + 1;
      const right = parseBin(nextMin);
      left = { type: "bin", op, left, right };
    }
    return left;
  }

  function parseUnary(): Expr {
    const t = peek();
    if (t.kind === "id" && t.val === "await") {
      next();
      return { type: "await", arg: parseUnary() };
    }
    if (t.kind === "id" && (t.val === "typeof" || t.val === "void" || t.val === "delete")) {
      const op = next().val;
      return { type: "unary", op, arg: parseUnary(), prefix: true };
    }
    if (t.kind === "op" && (t.val === "!" || t.val === "+" || t.val === "-" || t.val === "~" || t.val === "++" || t.val === "--")) {
      const op = next().val;
      return { type: "unary", op, arg: parseUnary(), prefix: true };
    }
    if (t.kind === "id" && t.val === "new") {
      next();
      const callee = parsePrimaryOrMember(false);
      const args = peek().kind === "punc" && peek().val === "(" ? parseArgs() : [];
      return parsePostfix({ type: "new", callee, args });
    }
    return parsePrimaryOrMember(true);
  }

  function parseArgs(): { expr: Expr; spread?: boolean }[] {
    expect("punc", "(");
    const args: { expr: Expr; spread?: boolean }[] = [];
    while (!(peek().kind === "punc" && peek().val === ")")) {
      const spread = match("punc", "...");
      args.push({ expr: parseAssign(), ...(spread ? { spread: true } : {}) });
      if (!match("punc", ",")) break;
    }
    expect("punc", ")");
    return args;
  }

  function parsePrimaryOrMember(allowCall: boolean): Expr {
    return parsePostfix(parsePrimary(), allowCall);
  }

  function parsePostfix(expr: Expr, allowCall = true): Expr {
    let cur = expr;
    for (;;) {
      if (match("punc", ".")) {
        const prop = expect("id").val;
        cur = { type: "member", obj: cur, prop, computed: false };
      } else if (match("op", "?.")) {
        if (match("punc", "[")) {
          const prop = parseExpr();
          expect("punc", "]");
          cur = { type: "member", obj: cur, prop, computed: true, optional: true };
        } else if (allowCall && peek().kind === "punc" && peek().val === "(") {
          cur = { type: "call", callee: cur, args: parseArgs(), optional: true };
        } else {
          const prop = expect("id").val;
          cur = { type: "member", obj: cur, prop, computed: false, optional: true };
        }
      } else if (match("punc", "[")) {
        const prop = parseExpr();
        expect("punc", "]");
        cur = { type: "member", obj: cur, prop, computed: true };
      } else if (allowCall && peek().kind === "punc" && peek().val === "(") {
        cur = { type: "call", callee: cur, args: parseArgs() };
      } else if (peek().kind === "op" && (peek().val === "++" || peek().val === "--")) {
        const op = next().val;
        cur = { type: "unary", op, arg: cur, prefix: false };
        break;
      } else {
        break;
      }
    }
    return cur;
  }

  function tryArrow(): Expr | null {
    const save = pos;
    let isAsync = false;
    if (peek().kind === "id" && peek().val === "async") {
      isAsync = true;
      next();
    }
    let params: Pattern[] | null = null;
    if (peek().kind === "id") {
      params = [{ type: "id", name: next().val }];
    } else if (peek().kind === "punc" && peek().val === "(") {
      try {
        params = parseParamList();
      } catch {
        pos = save;
        return null;
      }
    }
    if (!params || !(peek().kind === "op" && peek().val === "=>")) {
      pos = save;
      return null;
    }
    next();
    const body = peek().kind === "punc" && peek().val === "{" ? parseBlock() : parseAssign();
    return { type: "fn", params, body, isAsync };
  }

  function parsePrimary(): Expr {
    const arrow = tryArrow();
    if (arrow) return arrow;

    const t = peek();
    if (t.kind === "num") {
      next();
      return { type: "lit", val: Number(t.val) };
    }
    if (t.kind === "str") {
      next();
      return { type: "lit", val: t.val };
    }
    if (t.kind === "regex") {
      next();
      return { type: "regex", pattern: t.val, flags: t.flags ?? "" };
    }
    if (t.kind === "tpl") {
      next();
      return {
        type: "tpl",
        parts: (t.parts ?? []).map((p) => ({
          raw: p.raw,
          expr: p.expr !== undefined ? parseProgram(tokenize(p.expr))[0] ? ((s) => s.type === "expr" ? s.expr : { type: "lit", val: undefined })(parseProgram(tokenize(p.expr))[0]) : undefined : undefined,
        })),
      };
    }
    if (t.kind === "id") {
      if (t.val === "true") { next(); return { type: "lit", val: true }; }
      if (t.val === "false") { next(); return { type: "lit", val: false }; }
      if (t.val === "null") { next(); return { type: "lit", val: null }; }
      if (t.val === "undefined") { next(); return { type: "lit", val: undefined }; }
      if (t.val === "function" || (t.val === "async" && peek(1).kind === "id" && peek(1).val === "function")) {
        const isAsync = t.val === "async";
        if (isAsync) next();
        next();
        const name = peek().kind === "id" ? next().val : undefined;
        const params = parseParamList();
        const body = parseBlock();
        return { type: "fn", name, params, body, isAsync };
      }
      next();
      return { type: "id", name: t.val };
    }
    if (match("punc", "(")) {
      const e = parseExpr();
      expect("punc", ")");
      return e;
    }
    if (match("punc", "[")) {
      const items: ({ spread?: Expr } | { expr?: Expr })[] = [];
      while (!(peek().kind === "punc" && peek().val === "]")) {
        if (match("punc", ",")) {
          items.push({});
          continue;
        }
        if (match("punc", "...")) items.push({ spread: parseAssign() });
        else items.push({ expr: parseAssign() });
        if (!match("punc", ",")) break;
      }
      expect("punc", "]");
      return { type: "arr", items };
    }
    if (match("punc", "{")) {
      const props: ({ spread: Expr } | { keyExpr: Expr | string; val: Expr })[] = [];
      while (!(peek().kind === "punc" && peek().val === "}")) {
        if (match("punc", "...")) {
          props.push({ spread: parseAssign() });
        } else if (match("punc", "[")) {
          const keyExpr = parseExpr();
          expect("punc", "]");
          expect("punc", ":");
          props.push({ keyExpr, val: parseAssign() });
        } else {
          const k = next();
          if (k.kind !== "id" && k.kind !== "str" && k.kind !== "num") {
            throw new SyntaxError(`Invalid object key '${k.val}'`);
          }
          if (match("punc", ":")) {
            props.push({ keyExpr: k.val, val: parseAssign() });
          } else if (k.kind === "id") {
            props.push({ keyExpr: k.val, val: { type: "id", name: k.val } });
          } else {
            throw new SyntaxError("Expected ':' after literal property key");
          }
        }
        if (!match("punc", ",")) break;
      }
      expect("punc", "}");
      return { type: "obj", props };
    }
    throw new SyntaxError(`Unexpected token '${t.val || t.kind}' at position ${t.pos}`);
  }

  const stmts: Stmt[] = [];
  while (peek().kind !== "eof") {
    stmts.push(parseStmt());
  }
  return stmts;
}

class ReturnSignal {
  readonly val: unknown;
  constructor(val: unknown) {
    this.val = val;
  }
}
const BREAK_SIG = Symbol("break");
const CONT_SIG = Symbol("continue");

interface Scope {
  vars: Map<string, { val: unknown; isConst: boolean }>;
  parent: Scope | null;
}

function createScope(parent: Scope | null): Scope {
  return { vars: new Map(), parent };
}

function lookupScope(scope: Scope, name: string): Scope | null {
  let cur: Scope | null = scope;
  while (cur) {
    if (cur.vars.has(name)) return cur;
    cur = cur.parent;
  }
  return null;
}

async function evalScriptZeroEval(code: string, globals: Record<string, unknown>): Promise<unknown> {
  const stmts = parseProgram(tokenize(code));
  const root = createScope(null);
  for (const [k, v] of Object.entries(globals)) {
    root.vars.set(k, { val: v, isConst: false });
  }

  let steps = 0;
  const tick = () => {
    if (++steps > 50_000) throw new Error("Custom action exceeded execution step limit (possible infinite loop)");
  };

  function bindPattern(scope: Scope, pat: Pattern, val: unknown, isConst: boolean) {
    if (pat.type === "id") {
      const clean = pat.name.startsWith("...") ? pat.name.slice(3) : pat.name;
      scope.vars.set(clean, { val, isConst });
      return;
    }
    if (pat.type === "arr") {
      const arr = Array.isArray(val) ? val : [];
      pat.items.forEach((item, i) => {
        if (item) bindPattern(scope, item, arr[i], isConst);
      });
      return;
    }
    const obj = (val && typeof val === "object" ? val : {}) as Record<string, unknown>;
    for (const p of pat.props) {
      bindPattern(scope, p.target, obj[p.key], isConst);
    }
  }

  function makeFunction(node: Extract<Expr, { type: "fn" }>, closure: Scope) {
    return async (...args: unknown[]) => {
      const fnScope = createScope(closure);
      node.params.forEach((p, idx) => {
        if (p.type === "id" && p.name.startsWith("...")) {
          bindPattern(fnScope, p, args.slice(idx), false);
        } else {
          bindPattern(fnScope, p, args[idx], false);
        }
      });
      if ("type" in node.body && (node.body.type === "block" || node.body.type === "if" || node.body.type === "return")) {
        const sig = await execStmt(node.body as Stmt, fnScope);
        if (sig instanceof ReturnSignal) return sig.val;
        return undefined;
      }
      return evalExpr(node.body as Expr, fnScope);
    };
  }

  // Hoist top-level function declarations in a block/program
  function hoist(list: Stmt[], scope: Scope) {
    for (const s of list) {
      if (s.type === "fnDecl") {
        scope.vars.set(s.name, {
          val: makeFunction({ type: "fn", name: s.name, params: s.params, body: s.body, isAsync: s.isAsync }, scope),
          isConst: false,
        });
      }
    }
  }

  async function evalRef(expr: Expr, scope: Scope): Promise<{ obj: any; key: string | number; isVar?: boolean }> {
    if (expr.type === "id") return { obj: null, key: expr.name, isVar: true };
    if (expr.type === "member") {
      const obj = await evalExpr(expr.obj, scope);
      const key = expr.computed ? ((await evalExpr(expr.prop as Expr, scope)) as string | number) : (expr.prop as string);
      return { obj, key };
    }
    throw new ReferenceError("Invalid assignment left-hand side");
  }

  async function resolveCallTarget(expr: Expr, scope: Scope): Promise<{ thisArg: any; fn: any; optional?: boolean }> {
    if (expr.type === "member") {
      const obj = await evalExpr(expr.obj, scope);
      if (obj == null && expr.optional) return { thisArg: undefined, fn: undefined, optional: true };
      const key = expr.computed ? await evalExpr(expr.prop as Expr, scope) : (expr.prop as string);
      return { thisArg: obj, fn: obj?.[key as any] };
    }
    return { thisArg: undefined, fn: await evalExpr(expr, scope) };
  }

  async function evalExpr(expr: Expr, scope: Scope): Promise<any> {
    tick();
    switch (expr.type) {
      case "lit":
        return expr.val;
      case "regex":
        return new RegExp(expr.pattern, expr.flags);
      case "tpl": {
        let out = "";
        for (const p of expr.parts) {
          out += p.raw;
          if (p.expr) out += String(await evalExpr(p.expr, scope));
        }
        return out;
      }
      case "id": {
        const s = lookupScope(scope, expr.name);
        if (!s) throw new ReferenceError(`${expr.name} is not defined`);
        return s.vars.get(expr.name)!.val;
      }
      case "arr": {
        const out: any[] = [];
        for (const item of expr.items) {
          if ("spread" in item && item.spread) out.push(...(await evalExpr(item.spread, scope)));
          else if ("expr" in item && item.expr) out.push(await evalExpr(item.expr, scope));
          else out.push(undefined);
        }
        return out;
      }
      case "obj": {
        const out: Record<string, any> = {};
        for (const p of expr.props) {
          if ("spread" in p) Object.assign(out, await evalExpr(p.spread, scope));
          else {
            const k = typeof p.keyExpr === "string" ? p.keyExpr : String(await evalExpr(p.keyExpr, scope));
            out[k] = await evalExpr(p.val, scope);
          }
        }
        return out;
      }
      case "fn":
        return makeFunction(expr, scope);
      case "await":
        return await evalExpr(expr.arg, scope);
      case "unary": {
        if (expr.op === "delete") {
          const ref = await evalRef(expr.arg, scope);
          return ref.isVar ? false : delete ref.obj[ref.key];
        }
        if (expr.op === "++" || expr.op === "--") {
          const ref = await evalRef(expr.arg, scope);
          const delta = expr.op === "++" ? 1 : -1;
          if (ref.isVar) {
            const s = lookupScope(scope, String(ref.key));
            if (!s) throw new ReferenceError(`${String(ref.key)} is not defined`);
            const slot = s.vars.get(String(ref.key))!;
            if (slot.isConst) throw new TypeError("Assignment to constant variable");
            const prev = Number(slot.val);
            slot.val = prev + delta;
            return expr.prefix ? slot.val : prev;
          }
          const prev = Number(ref.obj[ref.key]);
          ref.obj[ref.key] = prev + delta;
          return expr.prefix ? ref.obj[ref.key] : prev;
        }
        if (expr.op === "typeof" && expr.arg.type === "id" && !lookupScope(scope, expr.arg.name)) {
          return "undefined";
        }
        const v = await evalExpr(expr.arg, scope);
        if (expr.op === "typeof") return typeof v;
        if (expr.op === "void") return undefined;
        if (expr.op === "!") return !v;
        if (expr.op === "~") return ~Number(v);
        if (expr.op === "+") return +Number(v);
        if (expr.op === "-") return -Number(v);
        return v;
      }
      case "member": {
        const obj = await evalExpr(expr.obj, scope);
        if (obj == null) {
          if (expr.optional) return undefined;
          throw new TypeError("Cannot read properties of null/undefined");
        }
        const key = expr.computed ? await evalExpr(expr.prop as Expr, scope) : (expr.prop as string);
        return obj[key as any];
      }
      case "call": {
        const { thisArg, fn, optional } = await resolveCallTarget(expr.callee, scope);
        if (fn == null && (optional || expr.optional)) return undefined;
        if (typeof fn !== "function") throw new TypeError("Target is not a function");
        const args: any[] = [];
        for (const a of expr.args) {
          if (a.spread) args.push(...(await evalExpr(a.expr, scope)));
          else args.push(await evalExpr(a.expr, scope));
        }
        return await fn.apply(thisArg, args);
      }
      case "new": {
        const Ctor = await evalExpr(expr.callee, scope);
        if (typeof Ctor !== "function") throw new TypeError("Constructor is not a function");
        const args: any[] = [];
        for (const a of expr.args) {
          if (a.spread) args.push(...(await evalExpr(a.expr, scope)));
          else args.push(await evalExpr(a.expr, scope));
        }
        return new Ctor(...args);
      }
      case "cond":
        return (await evalExpr(expr.test, scope)) ? evalExpr(expr.cons, scope) : evalExpr(expr.alt, scope);
      case "assign": {
        const ref = await evalRef(expr.left, scope);
        const rval = await evalExpr(expr.right, scope);
        const applyOp = (cur: any) => {
          if (expr.op === "=") return rval;
          if (expr.op === "+=") return cur + rval;
          if (expr.op === "-=") return cur - rval;
          if (expr.op === "*=") return cur * rval;
          if (expr.op === "/=") return cur / rval;
          if (expr.op === "%=") return cur % rval;
          return cur ** rval;
        };
        if (ref.isVar) {
          const name = String(ref.key);
          const s = lookupScope(scope, name);
          if (!s) throw new ReferenceError(`${name} is not defined`);
          const slot = s.vars.get(name)!;
          if (slot.isConst) throw new TypeError(`Assignment to constant variable '${name}'`);
          slot.val = applyOp(slot.val);
          return slot.val;
        }
        ref.obj[ref.key] = applyOp(ref.obj[ref.key]);
        return ref.obj[ref.key];
      }
      case "bin": {
        if (expr.op === "&&") {
          const l = await evalExpr(expr.left, scope);
          return l ? evalExpr(expr.right, scope) : l;
        }
        if (expr.op === "||") {
          const l = await evalExpr(expr.left, scope);
          return l ? l : evalExpr(expr.right, scope);
        }
        if (expr.op === "??") {
          const l = await evalExpr(expr.left, scope);
          return l !== null && l !== undefined ? l : evalExpr(expr.right, scope);
        }
        const l = await evalExpr(expr.left, scope);
        const r = await evalExpr(expr.right, scope);
        switch (expr.op) {
          case "+": return l + r;
          case "-": return l - r;
          case "*": return l * r;
          case "/": return l / r;
          case "%": return l % r;
          case "**": return l ** r;
          case "===": return l === r;
          case "!==": return l !== r;
          case "==": return l == r; // eslint-disable-line eqeqeq
          case "!=": return l != r; // eslint-disable-line eqeqeq
          case "<": return l < r;
          case "<=": return l <= r;
          case ">": return l > r;
          case ">=": return l >= r;
          case "<<": return l << r;
          case ">>": return l >> r;
          case ">>>": return l >>> r;
          case "&": return l & r;
          case "|": return l | r;
          case "^": return l ^ r;
          case "in": return l in r;
          case "instanceof": return l instanceof r;
        }
      }
    }
  }

  async function execStmt(stmt: Stmt, scope: Scope): Promise<unknown> {
    tick();
    switch (stmt.type) {
      case "empty":
      case "fnDecl":
        return undefined;
      case "expr":
        await evalExpr(stmt.expr, scope);
        return undefined;
      case "return":
        return new ReturnSignal(stmt.arg ? await evalExpr(stmt.arg, scope) : undefined);
      case "throw":
        throw await evalExpr(stmt.arg, scope);
      case "break":
        return BREAK_SIG;
      case "continue":
        return CONT_SIG;
      case "var":
        for (const d of stmt.decls) {
          const val = d.init ? await evalExpr(d.init, scope) : undefined;
          bindPattern(scope, d.pattern, val, stmt.kind === "const");
        }
        return undefined;
      case "block": {
        const inner = createScope(scope);
        hoist(stmt.body, inner);
        for (const s of stmt.body) {
          const sig = await execStmt(s, inner);
          if (sig === BREAK_SIG || sig === CONT_SIG || sig instanceof ReturnSignal) return sig;
        }
        return undefined;
      }
      case "if": {
        if (await evalExpr(stmt.test, scope)) return execStmt(stmt.cons, scope);
        if (stmt.alt) return execStmt(stmt.alt, scope);
        return undefined;
      }
      case "while": {
        while (await evalExpr(stmt.test, scope)) {
          const sig = await execStmt(stmt.body, scope);
          if (sig === BREAK_SIG) break;
          if (sig instanceof ReturnSignal) return sig;
        }
        return undefined;
      }
      case "for": {
        const loopScope = createScope(scope);
        if (stmt.init) await execStmt(stmt.init, loopScope);
        while (!stmt.test || (await evalExpr(stmt.test, loopScope))) {
          const sig = await execStmt(stmt.body, loopScope);
          if (sig === BREAK_SIG) break;
          if (sig instanceof ReturnSignal) return sig;
          if (stmt.update) await evalExpr(stmt.update, loopScope);
        }
        return undefined;
      }
      case "forIter": {
        const target = await evalExpr(stmt.iter, scope);
        const keys = stmt.mode === "in" ? Object.keys(target ?? {}) : Array.from(target ?? []);
        for (const item of keys) {
          const iterScope = createScope(scope);
          bindPattern(iterScope, stmt.pattern, item, stmt.varKind === "const");
          const sig = await execStmt(stmt.body, iterScope);
          if (sig === BREAK_SIG) break;
          if (sig instanceof ReturnSignal) return sig;
        }
        return undefined;
      }
      case "switch": {
        const disc = await evalExpr(stmt.disc, scope);
        let matched = false;
        let defaultIdx = -1;
        for (let i = 0; i < stmt.cases.length; i++) {
          const c = stmt.cases[i];
          if (!c.test) { defaultIdx = i; continue; }
          if (!matched && (await evalExpr(c.test, scope)) === disc) matched = true;
          if (matched) {
            for (const s of c.body) {
              const sig = await execStmt(s, scope);
              if (sig === BREAK_SIG) return undefined;
              if (sig === CONT_SIG || sig instanceof ReturnSignal) return sig;
            }
          }
        }
        if (!matched && defaultIdx >= 0) {
          for (const s of stmt.cases[defaultIdx].body) {
            const sig = await execStmt(s, scope);
            if (sig === BREAK_SIG) return undefined;
            if (sig === CONT_SIG || sig instanceof ReturnSignal) return sig;
          }
        }
        return undefined;
      }
      case "try": {
        try {
          const sig = await execStmt(stmt.block, scope);
          if (sig === BREAK_SIG || sig === CONT_SIG || sig instanceof ReturnSignal) return sig;
        } catch (err) {
          if (stmt.handler) {
            const catchScope = createScope(scope);
            if (stmt.handler.param) catchScope.vars.set(stmt.handler.param, { val: err, isConst: false });
            const sig = await execStmt(stmt.handler.body, catchScope);
            if (sig === BREAK_SIG || sig === CONT_SIG || sig instanceof ReturnSignal) return sig;
          } else {
            throw err;
          }
        } finally {
          if (stmt.finalizer) await execStmt(stmt.finalizer, scope);
        }
        return undefined;
      }
    }
  }

  hoist(stmts, root);
  for (const s of stmts) {
    const sig = await execStmt(s, root);
    if (sig instanceof ReturnSignal) return sig.val;
  }
  return undefined;
}

export async function runCustomAction(
  action: CustomAction,
  ctx: CustomActionContext,
): Promise<CustomActionResult> {
  const parsed = parseRequestMessage(ctx.rawRequest);
  const parsedResp = ctx.rawResponse ? parseResponseMessage(ctx.rawResponse) : null;
  let method = parsed.method;
  let targetPath = parsed.target;
  const version = parsed.version || "HTTP/1.1";
  let headers = parsed.headers.map((h) => ({ name: h.name, value: h.value }));
  let body = parsed.body;
  let currentTarget = ctx.target;
  let bodyChanged = false;
  let clExplicitlyRemoved = false;

  const firstNl = ctx.rawRequest.indexOf("\n");
  const firstLine = firstNl >= 0 ? ctx.rawRequest.slice(0, firstNl) : ctx.rawRequest;
  const preferCrlf = firstLine.includes("\r");
  const logs: string[] = [];

  const getHeader = (name: string): string | undefined => {
    const low = name.toLowerCase();
    return headers.find((h) => h.name.toLowerCase() === low)?.value;
  };
  const setHeader = (name: string, value: string): void => {
    const low = name.toLowerCase();
    const existing = headers.findIndex((h) => h.name.toLowerCase() === low);
    if (existing >= 0) headers[existing] = { name: headers[existing].name, value: String(value) };
    else headers.push({ name: String(name), value: String(value) });
    if (low === "content-length") clExplicitlyRemoved = false;
  };
  const removeHeader = (name: string): void => {
    const low = name.toLowerCase();
    headers = headers.filter((h) => h.name.toLowerCase() !== low);
    if (low === "content-length") clExplicitlyRemoved = true;
  };
  const setMethod = (m: string): void => { method = String(m).trim() || method; };
  const setPath = (p: string): void => { targetPath = String(p).trim() || targetPath; };
  const setBody = (b: string): void => {
    body = String(b);
    bodyChanged = true;
  };
  const getBody = (): string => body;
  const setTarget = (t: string): void => { currentTarget = String(t).trim(); };
  const getResponseHeader = (name: string): string | undefined => {
    if (!parsedResp) return undefined;
    const low = name.toLowerCase();
    return parsedResp.headers.find((h) => h.name.toLowerCase() === low)?.value;
  };
  const getResponseBody = (): string => parsedResp?.body ?? "";
  const getEnv = (name: string): string | undefined => ctx.env?.[name];
  const setEnvVar = async (name: string, value: string): Promise<void> => {
    await ctx.onSetEnv?.(String(name), String(value));
  };
  const log = (...args: unknown[]): void => {
    logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const scopedFetch = async (
    input: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<ScopedFetchResponse> => {
    if (!ctx.onFetch) throw new Error("fetch() is unavailable outside a connected Replay session");
    return ctx.onFetch(String(input), init);
  };

  const encode = {
    url: (s: string) => encodeCodec("url", s),
    base64: (s: string) => encodeCodec("base64", s),
    base64url: (s: string) => encodeCodec("base64url", s),
    hex: (s: string) => encodeCodec("hex", s),
    html: (s: string) => encodeCodec("html", s),
  };
  const decode = {
    url: (s: string) => decodeCodec("url", s),
    base64: (s: string) => decodeCodec("base64", s),
    base64url: (s: string) => decodeCodec("base64url", s),
    hex: (s: string) => decodeCodec("hex", s),
    html: (s: string) => decodeCodec("html", s),
  };

  try {
    await evalScriptZeroEval(action.code, {
      method,
      targetPath,
      url: extractRequestUrl(ctx.rawRequest, ctx.target),
      body,
      rawRequest: ctx.rawRequest,
      rawResponse: ctx.rawResponse,
      target: currentTarget,
      getHeader,
      setHeader,
      removeHeader,
      setMethod,
      setPath,
      setBody,
      getBody,
      setTarget,
      getResponseHeader,
      getResponseBody,
      getEnv,
      setEnvVar,
      fetch: scopedFetch,
      encode,
      decode,
      md5: md5Hex,
      sha256Hex,
      hmacSha256Hex,
      log,
      JSON,
      Math,
      Date,
      String,
      Number,
      Boolean,
      Array,
      Object,
      Map,
      Set,
      RegExp,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      Promise,
      encodeURIComponent,
      decodeURIComponent,
      btoa: globalThis.btoa,
      atob: globalThis.atob,
      crypto: globalThis.crypto,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
    });

    const eol = preferCrlf ? "\r\n" : "\n";
    if (!ctx.skipLengthUpdate) {
      const clIndex = headers.findIndex((h) => h.name.toLowerCase() === "content-length");
      const bodyByteLen = new TextEncoder().encode(body).length;
      if (clIndex >= 0 && (bodyChanged || clIndex >= 0)) {
        headers[clIndex] = { name: headers[clIndex].name, value: String(bodyByteLen) };
      } else if (!clExplicitlyRemoved && bodyChanged && bodyByteLen > 0) {
        headers.push({ name: "Content-Length", value: String(bodyByteLen) });
      }
    }

    const headLines = [`${method} ${targetPath} ${version}`, ...headers.map((h) => `${h.name}: ${h.value}`)];
    const rawRequest = `${headLines.join(eol)}${eol}${eol}${body}`;
    return {
      ok: true,
      rawRequest,
      target: currentTarget,
      logs,
      changed: rawRequest !== ctx.rawRequest || currentTarget !== ctx.target,
    };
  } catch (err) {
    return {
      ok: false,
      rawRequest: ctx.rawRequest,
      target: ctx.target,
      logs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runCustomActionHook(
  hook: Exclude<ActionHook, "manual">,
  actions: CustomAction[],
  ctx: CustomActionContext,
): Promise<CustomActionResult> {
  let rawRequest = ctx.rawRequest;
  let target = ctx.target;
  const allLogs: string[] = [];
  let changed = false;

  for (const act of actions) {
    if (act.hook !== hook) continue;
    const res = await runCustomAction(act, { ...ctx, rawRequest, target });
    allLogs.push(...res.logs.map((l) => `[${act.name}] ${l}`));
    if (!res.ok) {
      return { ok: false, rawRequest, target, logs: allLogs, changed, error: `${act.name}: ${res.error}` };
    }
    if (res.rawRequest !== rawRequest || res.target !== target) changed = true;
    rawRequest = res.rawRequest;
    target = res.target;
  }

  return { ok: true, rawRequest, target, logs: allLogs, changed };
}
