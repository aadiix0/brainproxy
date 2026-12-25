import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { deflateSync, gunzipSync, gzipSync, inflateSync } from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve, join, dirname } from "node:path";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, renameSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { requestFileArg, withRequestFile } from "./src/requestFiles.ts";
import { handleBridgeJsCli } from "./src/jsBridgeStore.ts";
import { DEFAULT_MCP_PROMPT_DRAFT, buildInboxListPayload, matchesInboxSourceProject } from "./src/views/mcpHelpers.ts";

// Dev-only bridge so the UI also runs in a plain browser (`npm run dev`): POST /api/cli runs
// the brainproxy CLI the same way the Tauri `cli` command does. It answers only requests
// to a localhost Host whose X-Brainproxy header is this run's random token, which blocks DNS
// rebinding and cross-site posts, and anything else on this machine that can send HTTP: an
// agent's `send` through MCP would otherwise run any command, with none of the MCP limits.
// The token is printed with the URL to open (#bridge=<token>; the fragment never reaches
// a server) and is in no page or file the dev server serves. Requests with brainproxy's
// own User-Agent are refused too. Never part of a build. POST /api/cli-cancel {call} stops
// a call started with that `call` id (SIGTERM, then SIGKILL), as the Tauri `cli_cancel`
// command does.
function cliBridge(): Plugin {
  const running = new Map<string, ChildProcess>();
  const cancelled = new Set<ChildProcess>();
  const token = randomBytes(32).toString("hex");
  const allowed = (req: IncomingMessage) => {
    const fromBrainproxy = String(req.headers["user-agent"] ?? "").toLowerCase().startsWith("brainproxy/");
    return req.method === "POST" && !fromBrainproxy;
  };
  const refuse = (res: ServerResponse) => {
    res.statusCode = 403;
    res.setHeader("content-type", "application/json");
    const message = "The dev bridge needs this run's token: open the URL `npm run dev` printed (it ends in #bridge=...).";
    res.end(JSON.stringify({ ok: false, error: { kind: "gui", message } }));
  };
  const bin = process.env.BRAINPROXY_BIN ?? resolve(import.meta.dirname, `../target/debug/brainproxy${process.platform === "win32" ? ".exe" : ""}`);
  return {
    name: "brainproxy-cli-bridge",
    apply: "serve",
    configureServer(server) {
      const printUrls = server.printUrls;
      server.printUrls = () => {
        printUrls.call(server);
        const local = server.resolvedUrls?.local[0] ?? "http://127.0.0.1:5173/";
        server.config.logger.info(`  brainproxy dev bridge: open ${local}#bridge=${token}`);
      };
      const mcpTokenFile = (() => {
        const base =
          process.env.BRAINPROXY_HOME ||
          (process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, "brainproxy") : "") ||
          (process.platform === "win32" && process.env.APPDATA ? join(process.env.APPDATA, "brainproxy") : "") ||
          join(homedir(), ".local", "share", "brainproxy");
        return join(base, "mcp-http-token");
      })();
      const isValidMcpToken = (t: string) => /^[0-9a-fA-F]{32,256}$/.test(t);
      const writeMcpToken = (filePath: string, value: string) => {
        try {
          if (existsSync(filePath) && lstatSync(filePath).isSymbolicLink()) return false;
          mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
          const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
          writeFileSync(tmp, value, { mode: 0o600 });
          try { chmodSync(tmp, 0o600); } catch {}
          renameSync(tmp, filePath);
          return true;
        } catch {
          return false;
        }
      };
      const loadOrCreateMcpToken = (filePath: string) => {
        try {
          if (existsSync(filePath)) {
            const st = lstatSync(filePath);
            if (!st.isSymbolicLink() && st.isFile()) {
              const raw = readFileSync(filePath, "utf8").trim();
              if (isValidMcpToken(raw)) return raw;
            }
          }
        } catch {}
        const created = randomBytes(32).toString("hex");
        writeMcpToken(filePath, created);
        return created;
      };
      const mcpHttpState = {
        running: false,
        port: 9876,
        token: loadOrCreateMcpToken(mcpTokenFile),
        token_file: mcpTokenFile,
        active_project: "",
        inbox_project: "",
        nextSeq: 1,
        calls: [] as Array<Record<string, unknown>>,
      };
      server.middlewares.use("/api/mcp-http/", (req, res) => {
        if (!allowed(req)) {
          refuse(res);
          return;
        }
        const action = (req.url ?? "").replace(/^\/+/, "").split("?")[0];
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          let payload: Record<string, unknown> = {};
          try { payload = body ? JSON.parse(body) : {}; } catch {}
          res.setHeader("content-type", "application/json");
          const url = `http://127.0.0.1:${mcpHttpState.port}/mcp`;
          if (action === "status") {
            res.end(JSON.stringify({ running: mcpHttpState.running, port: mcpHttpState.port, url, token: mcpHttpState.token, token_file: mcpHttpState.token_file, active_project: mcpHttpState.active_project, inbox_project: mcpHttpState.inbox_project, call_count: mcpHttpState.calls.length }));
            return;
          }
          if (action === "start") {
            const pNum = typeof payload.port === "number" ? payload.port : mcpHttpState.port;
            if (!Number.isInteger(pNum) || pNum < 1024 || pNum > 65535) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "port must be between 1024 and 65535" }));
              return;
            }
            mcpHttpState.port = pNum;
            if (typeof payload.active_project === "string") mcpHttpState.active_project = payload.active_project;
            if (typeof payload.inbox_project === "string") mcpHttpState.inbox_project = payload.inbox_project;
            mcpHttpState.running = true;
            res.end(JSON.stringify({ running: true, port: pNum, url: `http://127.0.0.1:${pNum}/mcp`, token: mcpHttpState.token, token_file: mcpHttpState.token_file, active_project: mcpHttpState.active_project, inbox_project: mcpHttpState.inbox_project }));
            return;
          }
          if (action === "stop") {
            mcpHttpState.running = false;
            res.end(JSON.stringify({ running: false, port: mcpHttpState.port, url }));
            return;
          }
          if (action === "set-project") {
            if (typeof payload.project === "string") mcpHttpState.active_project = payload.project;
            if (typeof payload.inbox_project === "string") mcpHttpState.inbox_project = payload.inbox_project;
            res.end(JSON.stringify({ active_project: mcpHttpState.active_project, inbox_project: mcpHttpState.inbox_project }));
            return;
          }
          if (action === "rotate-token") {
            mcpHttpState.token = randomBytes(32).toString("hex");
            const persisted = writeMcpToken(mcpHttpState.token_file, mcpHttpState.token);
            res.end(JSON.stringify({ token: mcpHttpState.token, token_file: mcpHttpState.token_file, persisted }));
            return;
          }
          if (action === "calls") {
            const since = typeof payload.since_seq === "number" ? payload.since_seq : 0;
            const calls = mcpHttpState.calls.filter((e) => Number(e.seq ?? 0) > since);
            res.end(JSON.stringify({ seq: mcpHttpState.nextSeq - 1, calls }));
            return;
          }
          res.statusCode = 404;
          res.end(JSON.stringify({ error: "not found" }));
        });
      });
      server.middlewares.use("/api/cli-cancel", (req, res) => {
        if (!allowed(req)) {
          refuse(res);
          return;
        }
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const { call } = JSON.parse(body) as { call: string };
          const child = running.get(call);
          if (child) {
            cancelled.add(child);
            // SIGTERM first, so a request already sent is recorded as cancelled; SIGKILL if it is
            // still running after 3 s. (On Windows both end the process at once.)
            child.kill("SIGTERM");
            const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
            child.once("close", () => clearTimeout(timer));
          }
          res.end("{}");
        });
      });
      server.middlewares.use("/api/cli", (req, res) => {
        if (!allowed(req)) {
          refuse(res);
          return;
        }
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const { project, args, stdin, env, call, requestFiles } = JSON.parse(body) as {
            project: string;
            args: string[];
            stdin?: number[] | null;
            requestFiles?: number[][] | null;
            env?: Record<string, string> | null;
            call?: string | null;
          };
          // Same rule as the Tauri command: only BRAINPROXY_SECRET_* variables may be set.
          const extra = Object.fromEntries(Object.entries(env ?? {}).filter(([k]) => k.startsWith("BRAINPROXY_SECRET_")));
          let requestDir: string | null = null;
          const cleanup = () => { if (requestDir) rmSync(requestDir, { recursive: true, force: true }); };
          try {
            if (requestFiles?.length) {
              requestDir = mkdtempSync(join(tmpdir(), "brainproxy-race-"));
              requestFiles.forEach((bytes, i) => {
                const at = requestFileArg(args, i);
                if (at < 0) throw new Error("missing request file argument");
                const path = join(requestDir!, `${i}.http`);
                writeFileSync(path, Buffer.from(bytes), { flag: "wx", mode: 0o600 });
                args[at] = withRequestFile(args[at], i, path);
              });
            }
          } catch (e) {
            cleanup();
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: false, error: { kind: "gui", message: String(e) } }));
            return;
          }
          const child = spawn(bin, ["--format", "json", "--project", project, ...args], {
            stdio: [stdin == null ? "ignore" : "pipe", "pipe", "pipe"],
            // What the CLI records is marked as the app's (origin `gui`), as with the Tauri command.
            env: { ...process.env, ...extra, BRAINPROXY_CLIENT: "gui" },
          });
          if (call) running.set(call, child);
          if (stdin != null) {
            // The CLI may exit without reading stdin (EPIPE); unhandled, that would kill the dev server.
            child.stdin!.on("error", () => {});
            child.stdin!.end(Buffer.from(stdin));
          }
          let out = "";
          let err = "";
          child.stdout!.on("data", (c) => (out += c));
          child.stderr!.on("data", (c) => (err += c));
          child.on("error", (e: NodeJS.ErrnoException) => {
            cleanup();
            if (e.code === "ENOENT") {
              res.setHeader("content-type", "application/json");
              const stdinText = stdin != null ? Buffer.from(stdin).toString("utf8") : "";
              res.end(JSON.stringify(handleMockCli(args, project, stdinText, requestFiles ?? undefined)));
              return;
            }
            const fix = process.env.BRAINPROXY_BIN ? "check BRAINPROXY_BIN" : "run `cargo build` in the repository root, or set BRAINPROXY_BIN";
            const message = e.code === "ENOENT" ? `No brainproxy CLI at ${bin}: ${fix}.` : String(e);
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: false, error: { kind: "gui", message } }));
          });
          // Also emitted after a failed spawn, once "error" has already answered.
          child.on("close", () => {
            cleanup();
            if (call) running.delete(call);
            const stopped = cancelled.delete(child);
            if (res.writableEnded) return;
            res.setHeader("content-type", "application/json");
            if (stopped) {
              // A CLI that exited in time answers itself (as the Tauri command does): marked cancelled.
              let v: any = null;
              try {
                v = JSON.parse(out);
              } catch {}
              if (v && typeof v === "object") {
                v.cancelled = true;
                if (v.ok === false && v.error) v.error = { ...v.error, cli_kind: v.error.kind, kind: "cancelled" };
                return res.end(JSON.stringify(v));
              }
              return res.end(JSON.stringify({ ok: false, command: "gui", error: { kind: "cancelled", message: "cancelled" } }));
            }
            res.end(out.trim() || JSON.stringify({ ok: false, error: { kind: "gui", message: err.trim() || "no output" } }));
          });
        });
      });
    },
  };
}

const mockReplayTabs = new Map<string, { rev: number; tabs: any[]; active?: number }>();
const mockOrganiser = new Map<string, any>();
const mockProjectState = new Map<string, Map<string, any>>();
const mockHistoryFilters = new Map<string, { rev: number; filters: any[] }>();
const mockHistory = new Map<string, { nextId: number; entries: any[] }>();
const mockEnvironments = new Map<string, { in_use: string | null; envs: Map<string, { name: string; origin: string; updated: string; variables: any[] }> }>();
const mockIntercept = new Map<
  string,
  {
    enabled: boolean;
    requests: boolean;
    responses: boolean;
    ws_to_server: boolean;
    ws_to_client: boolean;
    host: string;
    path: string;
    method: string;
    filter: string;
    timeout_secs: number;
    timeout_action: string;
  }
>();

function getMockInterceptState(project: string) {
  let state = mockIntercept.get(project);
  if (!state) {
    state = {
      enabled: false,
      requests: true,
      responses: false,
      ws_to_server: false,
      ws_to_client: false,
      host: "",
      path: "",
      method: "",
      filter: "",
      timeout_secs: 60,
      timeout_action: "forward",
    };
    mockIntercept.set(project, state);
  }
  return state;
}

function getMockEnvState(project: string) {
  let state = mockEnvironments.get(project);
  if (!state) {
    state = { in_use: null, envs: new Map() };
    mockEnvironments.set(project, state);
  }
  return state;
}

function expandMockEnv(project: string, envName: string | null, text: string): string {
  if (!envName) return text;
  const env = getMockEnvState(project).envs.get(envName);
  if (!env) return text;
  const byName = new Map<string, any>();
  for (const v of env.variables) byName.set(v.name, v);
  return text.replace(/\{\{\{\{([A-Za-z_][A-Za-z0-9_.-]{0,63})\}\}\}\}|\{\{([A-Za-z_][A-Za-z0-9_.-]{0,63})\}\}/g, (full, esc, name) => {
    if (esc) return `{{${esc}}}`;
    const v = byName.get(name);
    if (!v || v.secret) return full;
    return String(v.value ?? "");
  });
}

function flagValue(args: string[], name: string): string | null {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length && !args[idx + 1].startsWith("--")) return args[idx + 1];
  return null;
}

function ifRevisionArg(args: string[]): number | null {
  const v = flagValue(args, "--if-revision");
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mockCodecTransform(op: "encode" | "decode" | "hash", kind: string, input: Buffer): { output: Buffer; steps?: string[] } {
  let buf = input;
  const steps: string[] = [];
  for (const rawKind of kind.split(",").map((s) => s.trim()).filter(Boolean)) {
    const k = rawKind.toLowerCase();
    if (op === "hash") {
      const alg = k === "sha-1" ? "sha1" : k === "sha-256" ? "sha256" : k === "sha-512" ? "sha512" : k;
      buf = Buffer.from(createHash(alg).update(buf).digest("hex"), "utf8");
      steps.push(alg);
      continue;
    }
    const text = buf.toString("utf8");
    if (op === "encode") {
      if (k === "url" || k === "percent") buf = Buffer.from(encodeURIComponent(text), "utf8");
      else if (k === "url-all") buf = Buffer.from(Array.from(buf, (b) => `%${b.toString(16).padStart(2, "0")}`).join(""), "utf8");
      else if (k === "base64") buf = Buffer.from(buf.toString("base64"), "utf8");
      else if (k === "base64url") buf = Buffer.from(buf.toString("base64url"), "utf8");
      else if (k === "hex") buf = Buffer.from(buf.toString("hex"), "utf8");
      else if (k === "html") buf = Buffer.from(text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"), "utf8");
      else if (k === "gzip") buf = gzipSync(buf);
      else if (k === "deflate") buf = deflateSync(buf);
      steps.push(k);
    } else {
      if (k === "auto") {
        let cur = text.trim();
        if (/^%[0-9a-fA-F]{2}|%[0-9a-fA-F]{2}/.test(cur)) {
          try { cur = decodeURIComponent(cur.replace(/\+/g, " ")); steps.push("url"); } catch {}
        } else if (/^[A-Za-z0-9+/]{8,}={0,2}$/.test(cur) && cur.length % 4 === 0) {
          try { cur = Buffer.from(cur, "base64").toString("utf8"); steps.push("base64"); } catch {}
        } else if (/^[0-9a-fA-F]{4,}$/.test(cur) && cur.length % 2 === 0) {
          try { cur = Buffer.from(cur, "hex").toString("utf8"); steps.push("hex"); } catch {}
        }
        buf = Buffer.from(cur, "utf8");
      } else if (k === "url" || k === "percent") {
        buf = Buffer.from(decodeURIComponent(text.replace(/\+/g, " ")), "utf8");
        steps.push(k);
      } else if (k === "base64") {
        buf = Buffer.from(text.replace(/\s+/g, ""), "base64");
        steps.push(k);
      } else if (k === "base64url") {
        buf = Buffer.from(text.replace(/\s+/g, ""), "base64url");
        steps.push(k);
      } else if (k === "hex") {
        buf = Buffer.from(text.replace(/\s+/g, ""), "hex");
        steps.push(k);
      } else if (k === "html") {
        buf = Buffer.from(text.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), "utf8");
        steps.push(k);
      } else if (k === "gzip") {
        buf = gunzipSync(buf);
        steps.push(k);
      } else if (k === "deflate") {
        buf = inflateSync(buf);
        steps.push(k);
      }
    }
  }
  return { output: buf, steps };
}

function mockSendExchange(args: string[], project: string, stdinText: string, cmd: string, requestFiles?: number[][]): any {
  const store = mockHistory.get(project) ?? { nextId: 1, entries: [] };
  mockHistory.set(project, store);
  const noStore = args.includes("--no-store");
  const envName = flagValue(args, "--environment");
  const effectiveStdin = expandMockEnv(project, envName, stdinText);
  const targetArg = expandMockEnv(project, envName, flagValue(args, "--target") || "");

  const parseReq = (rawText: string) => {
    const lines = rawText.replace(/\r\n/g, "\n").split("\n");
    const blankAt = lines.indexOf("");
    const headLines = blankAt >= 0 ? lines.slice(0, blankAt) : lines;
    const reqBody = blankAt >= 0 ? lines.slice(blankAt + 1).join("\n") : "";
    const firstParts = (headLines[0] || "GET / HTTP/1.1").trim().split(/\s+/);
    const method = (firstParts[0] || "GET").toUpperCase();
    const reqTarget = firstParts[1] || "/";
    const reqHeaders: Record<string, string> = {};
    for (const l of headLines.slice(1)) {
      const colon = l.indexOf(":");
      if (colon > 0) reqHeaders[l.slice(0, colon).trim().toLowerCase()] = l.slice(colon + 1).trim();
    }
    const baseOrigin = targetArg || (reqHeaders["host"] ? `https://${reqHeaders["host"]}` : "https://example.test");
    const url = reqTarget.includes("://") ? reqTarget : `${baseOrigin.replace(/\/$/, "")}${reqTarget.startsWith("/") ? reqTarget : `/${reqTarget}`}`;
    return { requestLine: headLines[0] || "GET / HTTP/1.1", method, reqTarget, reqHeaders, reqBody, baseOrigin, url, rawText };
  };

  const primary = parseReq(effectiveStdin);
  const alsoCount = args.filter((a) => a.startsWith("--also=")).length;
  const groupInputs: string[] = [effectiveStdin];
  for (let i = 0; i < alsoCount; i++) {
    const buf = requestFiles?.[i];
    const memberRaw = buf ? Buffer.from(buf).toString("utf8") : `GET /group-${i + 1} HTTP/1.1\nHost: ${primary.reqHeaders["host"] || "example.test"}\n\n`;
    groupInputs.push(expandMockEnv(project, envName, memberRaw));
  }
  const parsedGroup = groupInputs.map(parseReq);

  const recordMockEntry = (parsed: ReturnType<typeof parseReq>, status: number, reason: string, respHeaders: string[], bodyContent: string) => {
    if (noStore) return null;
    const id = store.nextId++;
    store.entries.unshift({
      id,
      time: new Date().toISOString(),
      source: raceCount != null ? "race" : "send",
      host: parsed.baseOrigin.replace(/^https?:\/\//, "").split(":")[0],
      method: parsed.method,
      url: parsed.url,
      status,
      resp_content_type: "application/json",
      resp_body_length: Buffer.byteLength(bodyContent, "utf8"),
      title: null,
      duration_ms: 11,
      error: null,
      note: null,
      tags: [],
      origin: "gui",
      requestRaw: parsed.rawText,
      responseRaw: `HTTP/1.1 ${status} ${reason}\r\n${respHeaders.join("\r\n")}\r\n\r\n${bodyContent}`,
    });
    if (store.entries.length > 200) store.entries.length = 200;
    return id;
  };

  const raceCount = flagValue(args, "--race");
  if (raceCount != null) {
    const n = Math.max(1, Number(raceCount) || 1);
    const raceId = `r${Date.now().toString(36)}`;
    const total = n * parsedGroup.length;
    const results: any[] = [];
    const distinct: Record<string, number> = {};
    parsedGroup.forEach((member, gi) => {
      for (let copy = 0; copy < n; copy++) {
        const bodyObj = { ok: true, race_id: raceId, request: gi, copy, path: member.reqTarget };
        const bodyStr = JSON.stringify(bodyObj, null, 2);
        const len = Buffer.byteLength(bodyStr, "utf8");
        const hdrs = ["Content-Type: application/json; charset=utf-8", `Content-Length: ${len}`];
        const id = recordMockEntry(member, 200, "OK", hdrs, bodyStr);
        const shapeKey = `200 ${len}B`;
        distinct[shapeKey] = (distinct[shapeKey] ?? 0) + 1;
        results.push({
          request: gi,
          request_line: member.requestLine,
          id,
          status: 200,
          length: len,
          duration_ms: 8 + copy + gi,
        });
      }
    });
    return {
      ok: true,
      command: cmd,
      data: {
        race: n,
        total,
        race_id: raceId,
        sync: args.includes("--http2") ? "single-packet" : "last-byte",
        synced: total,
        target: primary.baseOrigin,
        distinct_responses: distinct,
        results,
        requests: parsedGroup.map((m, i) => ({ index: i, request_line: m.requestLine })),
      },
    };
  }

  const seqConn = flagValue(args, "--sequence");
  if (seqConn != null) {
    const seqId = `s${Date.now().toString(36)}`;
    const connMode = seqConn === "separate" ? "separate" : "single";
    const results = parsedGroup.map((member, gi) => {
      const bodyObj = { ok: true, sequence_id: seqId, step: gi + 1, connections: connMode, path: member.reqTarget };
      const bodyStr = JSON.stringify(bodyObj, null, 2);
      const len = Buffer.byteLength(bodyStr, "utf8");
      const hdrs = ["Content-Type: application/json; charset=utf-8", `Content-Length: ${len}`];
      const id = recordMockEntry(member, 200, "OK", hdrs, bodyStr);
      return {
        request: gi,
        request_line: member.requestLine,
        outcome: "answered",
        id,
        url: member.url,
        duration_ms: 10 + gi * 3,
        response: {
          status: 200,
          reason: "OK",
          headers: hdrs,
          body: { encoding: "utf8", content: bodyStr },
          raw_length: Buffer.byteLength(bodyStr, "utf8") + hdrs.join("\r\n").length + 19,
        },
      };
    });
    return {
      ok: true,
      command: cmd,
      data: {
        sequence: connMode,
        sequence_id: seqId,
        target: primary.baseOrigin,
        http2: args.includes("--http2"),
        connections: connMode === "separate" ? parsedGroup.length : 1,
        total: parsedGroup.length,
        answered: parsedGroup.length,
        complete: true,
        stopped: null,
        results,
      },
    };
  }

  const policy = flagValue(args, "--follow-redirects") || "never";
  const rawEncoding = args.includes("--raw-encoding");
  const keepCookies = args.includes("--redirect-cookies");
  let status = 200;
  let reason = "OK";
  const respHeaders = [
    "Content-Type: application/json; charset=utf-8",
    "Server: brainproxy-preview/1.0",
    "Cache-Control: no-store",
  ];
  let payload: Record<string, any> = {
    ok: true,
    echo: { method: primary.method, path: primary.reqTarget, url: primary.url, headers: primary.reqHeaders, body_bytes: Buffer.byteLength(primary.reqBody, "utf8") },
    note: args.includes("--no-update-length") ? "Content-Length kept untouched" : "Content-Length synchronized",
  };
  let redirects: any[] | undefined;

  if (primary.reqTarget.startsWith("/redirect")) {
    if (policy === "never") {
      status = 302;
      reason = "Found";
      respHeaders.push("Location: /final", "Set-Cookie: redir_session=demo123; Path=/; HttpOnly");
      payload = { redirect: "/final", policy: "never" };
    } else {
      const hop1Id = recordMockEntry(primary, 302, "Found", [...respHeaders, "Location: /final"], "");
      redirects = [{ id: hop1Id, status: 302, url: primary.url, location: `${primary.baseOrigin}/final`, duration_ms: 4 }];
      payload = {
        followed: true,
        policy,
        cookies_forwarded: keepCookies,
        redirects: 1,
        echo: { method: "GET", path: "/final" },
      };
      const finalBody = JSON.stringify(payload, null, 2);
      const finalHdrs = [...respHeaders, `Content-Length: ${Buffer.byteLength(finalBody, "utf8")}`];
      const finalParsed = parseReq(`GET /final HTTP/1.1\nHost: ${primary.reqHeaders["host"] || "example.test"}\n\n`);
      const hopId = recordMockEntry(finalParsed, 200, "OK", finalHdrs, finalBody);
      return {
        ok: true,
        command: cmd,
        data: {
          id: hopId,
          url: `${primary.baseOrigin}/final`,
          duration_ms: 14,
          redirects,
          response: {
            status: 200,
            reason: "OK",
            headers: finalHdrs,
            body: { encoding: "utf8", content: finalBody },
            raw_length: Buffer.byteLength(finalBody, "utf8") + 128,
          },
          stream: null,
          http3_notes: [],
        },
      };
    }
  }

  const bodyText = JSON.stringify(payload, null, 2);
  let bodyContent = bodyText;
  let bodyEncoding: "utf8" | "base64" = "utf8";
  if (rawEncoding && (primary.reqHeaders["accept-encoding"] || "").includes("gzip")) {
    respHeaders.push("Content-Encoding: gzip");
    const gz = gzipSync(Buffer.from(bodyText, "utf8"));
    bodyContent = gz.toString("base64");
    bodyEncoding = "base64";
  }
  respHeaders.push(`Content-Length: ${Buffer.byteLength(bodyText, "utf8")}`);
  const id = recordMockEntry(primary, status, reason, respHeaders, bodyText);

  return {
    ok: true,
    command: cmd,
    data: {
      id,
      url: primary.url,
      duration_ms: 11,
      ...(redirects ? { redirects } : {}),
      response: {
        status,
        reason,
        headers: respHeaders,
        body: { encoding: bodyEncoding, content: bodyContent },
        raw_length: Buffer.byteLength(bodyText, "utf8") + 140,
      },
      stream: null,
      http3_notes: [],
    },
  };
}

function handleMockCli(args: string[], project = "", stdinText = "", requestFiles?: number[][]): any {
  const cmd = args.join(" ");
  const pos = args.filter((a) => !a.startsWith("-"));
  const sub = pos[0] || "";
  const sub2 = pos[1] || "";
  const sub3 = pos[2] || "";

  if (sub === "project" && sub2 === "info") return { ok: true, command: cmd, data: { path: "", history_count: 0 } };
  if (sub === "project" && sub2 === "state") {
    const key = sub3;
    let map = mockProjectState.get(project);
    if (!map) {
      map = new Map();
      mockProjectState.set(project, map);
    }
    if (args.includes("--set")) {
      try {
        const parsed = stdinText ? JSON.parse(stdinText) : null;
        map.set(key, parsed);
        return { ok: true, command: cmd, data: { saved: true, key, bytes: Buffer.byteLength(stdinText, "utf8") } };
      } catch (e) {
        return { ok: false, command: cmd, error: { kind: "invalid_input", message: String(e) } };
      }
    }
    const val = map.has(key) ? map.get(key) : null;
    return { ok: true, command: cmd, data: { present: val !== null, key, data: val } };
  }
  if (sub === "project") return { ok: true, command: cmd, data: {} };

  if (sub === "engagement" && sub2 === "check") return { ok: true, command: cmd, data: { results: [] } };
  if (sub === "engagement") {
    return {
      ok: true,
      command: cmd,
      data: { engagement: { name: "Default Engagement", include: ["*"], exclude: [] }, system: null, system_file: null, enforced: true, rule: "" },
    };
  }

  if (sub === "scope" && sub2 === "check") return { ok: true, command: cmd, data: { in_scope: true } };
  if (sub === "scope") {
    return {
      ok: true,
      command: cmd,
      data: { include: [], exclude: [], record_out_of_scope: false, recording_changes: [], narrowed_by_agent: [], routing_changed_by_agent: [] },
    };
  }

  if (sub === "connection") {
    return { ok: true, command: cmd, data: { upstream: [], hosts: [], client_certs: [], passthrough: [], warnings: [], routing_changed_by_agent: [] } };
  }

  if (sub === "proxy" && sub2 === "status") {
    return {
      ok: true,
      command: cmd,
      data: {
        running: true,
        proxy: { listen: "127.0.0.1:8080", pid: 1234 },
        pending_intercepts: 0,
        intercept_enabled: getMockInterceptState(project).enabled,
      },
    };
  }
  if (sub === "proxy" && (sub2 === "start" || sub2 === "restart")) return { ok: true, command: cmd, data: { listen: "127.0.0.1:8080", pid: 1234 } };
  if (sub === "proxy" && sub2 === "setup") return { ok: true, command: cmd, data: { all_interfaces: false, invisible: false, redirect: null } };
  if (sub === "proxy") return { ok: true, command: cmd, data: {} };

  if (sub === "ca" && sub2 === "export") return { ok: true, command: cmd, data: { cert_path: "~/.brainproxy/ca.pem", pem: "", sha256: "" } };

  if (sub === "browser" && sub2 === "list") {
    return { ok: true, command: cmd, data: { browsers: [{ id: "chrome", name: "Google Chrome", kind: "chrome" }, { id: "firefox", name: "Mozilla Firefox", kind: "firefox" }] } };
  }
  if (sub === "browser" && sub2 === "open") return { ok: true, command: cmd, data: { browser: { name: "Google Chrome" }, note: "Mock browser opened successfully." } };

  if (sub === "checks" && sub2 === "status") return { ok: true, command: cmd, data: { nuclei: null, brainproxy: null, nuclei_dir: "", local_dir: "", local_files: 0 } };
  if (sub === "checks" && sub2 === "list") return { ok: true, command: cmd, data: { checks: [] } };
  if (sub === "checks" && sub2 === "update") return { ok: true, command: cmd, data: { stored: 0, job: 1, changes: { added: [], changed: [], removed: [] } } };

  if (sub === "scan" && sub2 === "data") return { ok: true, command: cmd, data: { dir: "", embedded_commit: "embedded", manifest: null, files: [] } };
  if (sub === "scan" && sub2 === "rules") {
    return { ok: true, command: cmd, data: { rules: [], sources: ["proxy", "send", "crawl", "crawl-browser", "fuzz", "scan", "import", "auth", "race"] } };
  }
  if (sub === "scan" && sub2 === "policy") return { ok: true, command: cmd, data: { policies: [] } };
  if (sub === "scan" && sub2 === "script") return { ok: true, command: cmd, data: { scripts: [] } };
  if (sub === "scan" && sub2 === "prune") return { ok: true, command: cmd, data: { prune: args.includes("on") } };
  if (sub === "scan" && sub2 === "passive") return { ok: true, command: cmd, data: { scanned: 0, new_findings: 0, script_errors: [] } };

  if (sub === "job" && sub2 === "list") return { ok: true, command: cmd, data: { jobs: [] } };
  if (sub === "job" && sub2 === "status") return { ok: false, command: cmd, error: { kind: "not_found", message: "No such job" } };

  if (sub === "findings" && sub2 === "posture") {
    return {
      ok: true,
      command: cmd,
      data: {
        open: { issues: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, instances: { critical: 0, high: 0, medium: 0, low: 0, info: 0 } },
        by_state: {},
        hosts: [],
        scans: [],
        retests: {},
        regressed: 0,
      },
    };
  }
  if (sub === "findings" && sub2 === "list") return { ok: true, command: cmd, data: { items: [], total: 0, truncated: false } };
  if (sub === "findings" && sub2 === "show") {
    return {
      ok: true,
      command: cmd,
      data: {
        id: Number(sub3) || 0,
        alert_ref: "",
        name: "",
        risk: "info",
        confidence: "low",
        host: "",
        method: "GET",
        url: "",
        param: "",
        evidence: "",
        hits: 0,
        history_id: null,
        state: "open",
        source: "manual",
        rule_id: 0,
        cwe: null,
        wasc: null,
        other_info: "",
        attack: "",
        description: "",
        refs: [],
        tags: [],
        note: null,
        history_ids: [],
      },
    };
  }
  if (sub === "findings" && sub2 === "issues") return { ok: true, command: cmd, data: { issues: [] } };
  if (sub === "findings" && sub2 === "issue" && sub3 === "show") return { ok: true, command: cmd, data: { narrative: null, rating: null, findings: [] } };
  if (sub === "findings" && sub2 === "issue") return { ok: true, command: cmd, data: { issues: [] } };
  if (sub === "findings" && sub2 === "suppress") return { ok: true, command: cmd, data: { count: 0, suppressions: [] } };
  if (sub === "findings" && sub2 === "filter") return { ok: true, command: cmd, data: { count: 0, filters: [] } };
  if (sub === "findings" && sub2 === "timeline") return { ok: true, command: cmd, data: { events: [] } };
  if (sub === "findings" && sub2 === "trail") return { ok: true, command: cmd, data: { agent_involved: false, requests_total: 0, reviewed_by: null, reviewed_at: null } };

  if (sub === "mcp") {
    if (sub2 === "inbox-list" || sub2 === "inbox-clear") {
      let map = mockProjectState.get(project);
      if (!map) {
        map = new Map();
        mockProjectState.set(project, map);
      }
      const cur = (map.get("mcp_inbox") as { items?: any[]; draft?: Record<string, unknown>; batches?: any[] } | undefined) ?? { items: [], draft: {}, batches: [] };
      const spIdx = args.indexOf("--source-project");
      const sourceProjectFilter = spIdx >= 0 ? args[spIdx + 1] : undefined;
      if (sub2 === "inbox-clear") {
        const allItems = Array.isArray(cur.items) ? cur.items : [];
        const kept = sourceProjectFilter ? allItems.filter((it: any) => !matchesInboxSourceProject(it, sourceProjectFilter)) : [];
        const cleared = allItems.length - kept.length;
        map.set("mcp_inbox", { ...cur, items: kept });
        return { ok: true, command: cmd, data: { cleared, source_project: sourceProjectFilter ?? null } };
      }
      const items = Array.isArray(cur.items) ? cur.items : [];
      const draft = { ...DEFAULT_MCP_PROMPT_DRAFT, ...(cur.draft ?? {}) };
      return { ok: true, command: cmd, data: buildInboxListPayload({ items, draft, project, sourceProjectFilter }) };
    }
    const running = sub2 !== "stop";
    return {
      ok: true,
      command: cmd,
      data: {
        running,
        action: sub2 || "status",
        protocol_versions: ["2025-11-25", "2026-07-28"],
        transports: ["stdio", "http"],
      },
    };
  }
  if (sub === "schema") {
    return {
      ok: true,
      command: cmd,
      data: {
        tables: ["history", "findings", "issues", "ws_messages", "sse_events", "oob_interactions", "jobs", "scope_log"],
        note: "Read-only SQLite schema exposed via brainproxy://schema",
      },
    };
  }
  if (sub === "capabilities") {
    return {
      ok: true,
      command: cmd,
      data: {
        version: "0.11.0",
        mcp: true,
        transports: ["stdio", "http"],
        exit_codes: { ok: 0, usage: 2, out_of_scope: 3, connect: 4 },
      },
    };
  }
  if (sub === "wordlists" && sub2 === "list") {
    return {
      ok: true,
      command: cmd,
      data: { wordlists: ["xss", "sqli", "nosqli", "ssti", "path-traversal", "command-injection", "parameters", "headers", "content-discovery"] },
    };
  }
  if (sub === "codec" && (sub2 === "encode" || sub2 === "decode")) {
    const codecIdx = args.indexOf("--codec");
    const codec = codecIdx >= 0 ? String(args[codecIdx + 1] ?? "base64") : "base64";
    const input = String(args[args.length - 1] ?? "");
    let output = input;
    if (codec === "base64") {
      output = sub2 === "encode" ? Buffer.from(input, "utf8").toString("base64") : Buffer.from(input, "base64").toString("utf8");
    } else if (codec === "hex") {
      output = sub2 === "encode" ? Buffer.from(input, "utf8").toString("hex") : Buffer.from(input, "hex").toString("utf8");
    } else if (codec === "url") {
      output = sub2 === "encode" ? encodeURIComponent(input) : decodeURIComponent(input);
    }
    return { ok: true, command: cmd, data: { codec, operation: sub2, input, output } };
  }
  if (sub === "sequence" && sub2 === "analyze") {
    const tokIdx = args.indexOf("--tokens");
    const raw = tokIdx >= 0 ? String(args[tokIdx + 1] ?? "") : "";
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    const chars = new Set(tokens.join("")).size;
    return { ok: true, command: cmd, data: { count: tokens.length, unique_chars: chars, estimated_bits_per_token: tokens.length ? Math.round(Math.log2(Math.max(2, chars)) * (tokens[0]?.length ?? 1)) : 0 } };
  }
  if (sub === "compare") {
    const left = String(args[1] ?? "");
    const right = String(args[2] ?? "");
    return { ok: true, command: cmd, data: { left, right, identical: left === right, diff_summary: left === right ? "no differences" : "inputs differ" } };
  }
  if (sub === "auth" && sub2 === "list") return { ok: true, command: cmd, data: { profiles: [] } };
  if (sub === "auth" && sub2 === "show") {
    return {
      ok: true,
      command: cmd,
      data: {
        profile: { name: "", login_method: "POST", login_headers: [], headers: [], relogin_interval_secs: 5, max_relogins: 20 },
        session: { logged_in: false, cookies: [], token: false, last_login: null, last_error: null },
        macros: [],
        rules: [],
        signers: [],
        passkeys: [],
      },
    };
  }
  if (sub === "auth" && sub2 === "sign") return { ok: true, command: cmd, data: { signers: [] } };
  if (sub === "auth" && sub2 === "rule") return { ok: true, command: cmd, data: { rules: [] } };
  if (sub === "auth" && sub2 === "macro" && sub3 === "show") return { ok: true, command: cmd, data: { macro: { name: "", steps: [], extract: [] }, revision: "0" } };
  if (sub === "auth" && sub2 === "macro") return { ok: true, command: cmd, data: { macros: [] } };

  if (sub === "authz" && sub2 === "list") return { ok: true, command: cmd, data: { runs: [] } };
  if (sub === "authz" && sub2 === "matrix") return { ok: true, command: cmd, data: { run_id: Number(sub3) || 0, identities: [], requests: [], truncated: false } };
  if (sub === "authz" && sub2 === "results") return { ok: true, command: cmd, data: { results: [] } };
  if (sub === "authz" && sub2 === "skip") return { ok: true, command: cmd, data: { paths: [], defaults: true, syntax: "glob or regex" } };

  if (sub === "environment") {
    const envState = getMockEnvState(project);
    const serializeEnv = (e: { name: string; origin: string; updated: string; variables: any[] }) => ({
      name: e.name,
      in_use: envState.in_use === e.name,
      origin: e.origin,
      updated: e.updated,
      variables: e.variables,
    });
    if (sub2 === "list") {
      return {
        ok: true,
        command: cmd,
        data: {
          environments: [...envState.envs.values()].map(serializeEnv),
          in_use: envState.in_use,
        },
      };
    }
    if (sub2 === "create") {
      const name = (pos[2] || "").trim();
      if (!name) return { ok: false, command: cmd, error: { kind: "invalid_input", message: "Give an environment name." } };
      if (envState.envs.has(name)) return { ok: false, command: cmd, error: { kind: "invalid_input", message: `Environment ${name} already exists.` } };
      const created = { name, origin: "gui", updated: new Date().toISOString(), variables: [] };
      envState.envs.set(name, created);
      return { ok: true, command: cmd, data: { environment: serializeEnv(created) } };
    }
    if (sub2 === "rename") {
      const oldName = pos[2] || "";
      const newName = pos[3] || "";
      const found = envState.envs.get(oldName);
      if (!found) return { ok: false, command: cmd, error: { kind: "not_found", message: `No environment named ${oldName}.` } };
      if (!newName || envState.envs.has(newName)) return { ok: false, command: cmd, error: { kind: "invalid_input", message: `Invalid or duplicate environment name ${newName}.` } };
      envState.envs.delete(oldName);
      found.name = newName;
      found.updated = new Date().toISOString();
      envState.envs.set(newName, found);
      if (envState.in_use === oldName) envState.in_use = newName;
      return { ok: true, command: cmd, data: { environment: serializeEnv(found) } };
    }
    if (sub2 === "remove") {
      const name = pos[2] || "";
      envState.envs.delete(name);
      if (envState.in_use === name) envState.in_use = null;
      return { ok: true, command: cmd, data: {} };
    }
    if (sub2 === "show") {
      const found = envState.envs.get(pos[2] || "");
      if (!found) return { ok: false, command: cmd, error: { kind: "not_found", message: `No environment named ${pos[2]}.` } };
      return { ok: true, command: cmd, data: { environment: serializeEnv(found) } };
    }
    if (sub2 === "use") {
      if (args.includes("--none")) {
        envState.in_use = null;
      } else {
        const name = pos[2] || "";
        if (!envState.envs.has(name)) return { ok: false, command: cmd, error: { kind: "not_found", message: `No environment named ${name}.` } };
        envState.in_use = name;
      }
      return { ok: true, command: cmd, data: { in_use: envState.in_use } };
    }
    if (sub2 === "set") {
      const dd = args.indexOf("--");
      const tail = dd >= 0 ? args.slice(dd + 1) : pos.slice(2);
      const envName = tail[0] || "";
      const varName = tail[1] || "";
      const env = envState.envs.get(envName);
      if (!env) return { ok: false, command: cmd, error: { kind: "not_found", message: `No environment named ${envName}.` } };
      if (!varName) return { ok: false, command: cmd, error: { kind: "invalid_input", message: "Missing variable name." } };
      const secretEnv = flagValue(args, "--secret-env");
      const storeSecret = args.includes("--store-secret");
      const header = flagValue(args, "--header");
      const origins = args.filter((a) => a.startsWith("--origin=")).map((a) => a.slice("--origin=".length));
      const existingIdx = env.variables.findIndex((v) => v.name === varName);
      const entry = secretEnv || origins.length
        ? { name: varName, secret: true, origin: "gui", stored: storeSecret || (existingIdx >= 0 ? env.variables[existingIdx].stored : false), ...(secretEnv && !storeSecret ? { env: secretEnv } : {}), origins, ...(header ? { header } : {}) }
        : { name: varName, secret: false, origin: "gui", value: tail[2] ?? "" };
      if (existingIdx >= 0) env.variables[existingIdx] = entry;
      else env.variables.push(entry);
      env.updated = new Date().toISOString();
      return { ok: true, command: cmd, data: { environment: serializeEnv(env) } };
    }
    if (sub2 === "unset") {
      const env = envState.envs.get(pos[2] || "");
      if (env) {
        env.variables = env.variables.filter((v) => v.name !== (pos[3] || ""));
        env.updated = new Date().toISOString();
      }
      return { ok: true, command: cmd, data: { environment: env ? serializeEnv(env) : null } };
    }
    return { ok: true, command: cmd, data: { environments: [...envState.envs.values()].map(serializeEnv), in_use: envState.in_use } };
  }

  if (sub === "rules" && sub2 === "presets" && sub3 === "list") return { ok: true, command: cmd, data: { presets: [] } };
  if (sub === "rules") return { ok: true, command: cmd, data: { rules: [], skipped: [], failures: [], revisions: {} } };

  if (sub === "history" && sub2 === "filters" && sub3 === "save") {
    const cur = mockHistoryFilters.get(project) ?? { rev: 0, filters: [] };
    const expected = ifRevisionArg(args);
    if (expected != null && expected !== cur.rev) {
      return { ok: false, command: cmd, error: { kind: "conflict", message: `history filters changed (at rev ${cur.rev}, expected ${expected})` } };
    }
    let parsed: { filters?: any[] } = {};
    try {
      if (stdinText) parsed = JSON.parse(stdinText);
    } catch {}
    const next = { rev: cur.rev + 1, filters: Array.isArray(parsed.filters) ? parsed.filters : cur.filters };
    mockHistoryFilters.set(project, next);
    return { ok: true, command: cmd, data: { rev: next.rev } };
  }
  if (sub === "history" && sub2 === "filters") {
    const cur = mockHistoryFilters.get(project) ?? { rev: 0, filters: [] };
    return { ok: true, command: cmd, data: { rev: cur.rev, filters: cur.filters } };
  }
  if (sub === "history" && sub2 === "list") {
    const store = mockHistory.get(project);
    const afterRaw = flagValue(args, "--after");
    const limitRaw = flagValue(args, "--limit");
    const after = afterRaw != null ? Number(afterRaw) : null;
    const limit = limitRaw != null && Number(limitRaw) > 0 ? Number(limitRaw) : 500;
    let items = store ? store.entries.map(({ requestRaw: _r, responseRaw: _s, ...meta }) => meta) : [];
    if (after != null && Number.isFinite(after)) {
      items = items.filter((m) => m.id > after).sort((a, b) => a.id - b.id);
    }
    return { ok: true, command: cmd, data: { items: items.slice(0, limit) } };
  }
  if (sub === "history" && sub2 === "show") {
    const id = Number(sub3) || 0;
    const found = mockHistory.get(project)?.entries.find((e) => e.id === id);
    if (found) {
      return {
        ok: true,
        command: cmd,
        data: {
          id,
          url: found.url,
          duration_ms: found.duration_ms,
          request: { encoding: "utf8", content: found.requestRaw },
          response: {
            status: found.status,
            reason: "OK",
            headers: ["Content-Type: application/json"],
            body: { encoding: "utf8", content: found.responseRaw.split("\r\n\r\n")[1] ?? "" },
            raw_length: found.responseRaw.length,
          },
          entry: { ...found, requestRaw: undefined, responseRaw: undefined },
          response_edits: [],
        },
      };
    }
    return {
      ok: true,
      command: cmd,
      data: {
        id,
        url: "",
        duration_ms: null,
        request: { encoding: "utf8", content: "" },
        response: null,
        entry: { id, time: "", host: "", method: "GET", url: "", status: null, resp_content_type: null, resp_body_length: null, title: null, duration_ms: null, error: null, note: null, tags: [] },
        response_edits: [],
      },
    };
  }

  if (sub === "intercept" && sub2 === "status") {
    const state = getMockInterceptState(project);
    return {
      ok: true,
      command: cmd,
      data: {
        settings: { ...state },
        pending: 0,
      },
    };
  }
  if (sub === "intercept" && (sub2 === "enable" || sub2 === "set")) {
    const state = getMockInterceptState(project);
    const reqFlag = args.includes("--requests");
    const respFlag = args.includes("--responses");
    const wsSFlag = args.includes("--ws-to-server");
    const wsCFlag = args.includes("--ws-to-client");
    const hasDir = reqFlag || respFlag || wsSFlag || wsCFlag;
    const timeoutRaw = flagValue(args, "--timeout");
    const timeout = timeoutRaw != null && Number.isFinite(Number(timeoutRaw)) ? Number(timeoutRaw) : state.timeout_secs;
    const next = {
      enabled: sub2 === "enable" ? true : state.enabled,
      requests: hasDir ? reqFlag : true,
      responses: hasDir ? respFlag : false,
      ws_to_server: hasDir ? wsSFlag : false,
      ws_to_client: hasDir ? wsCFlag : false,
      host: flagValue(args, "--host") ?? "",
      path: flagValue(args, "--path") ?? "",
      method: flagValue(args, "--method") ?? "",
      filter: flagValue(args, "--filter") ?? "",
      timeout_secs: timeout,
      timeout_action: flagValue(args, "--timeout-action") ?? state.timeout_action,
    };
    mockIntercept.set(project, next);
    return { ok: true, command: cmd, data: { settings: { ...next }, warning: null } };
  }
  if (sub === "intercept" && sub2 === "disable") {
    const state = getMockInterceptState(project);
    const next = { ...state, enabled: false };
    mockIntercept.set(project, next);
    return { ok: true, command: cmd, data: { settings: { ...next }, auto_forwarded: 0 } };
  }
  if (sub === "intercept") return { ok: true, command: cmd, data: { items: [] } };

  if (sub === "ws" && sub2 === "messages") return { ok: true, command: cmd, data: { id: Number(sub3) || 1, messages: [] } };
  if (sub === "ws" && sub2 === "send") {
    const url = sub3 || "wss://example.test/socket";
    const msg = flagValue(args, "--message") ?? "";
    return { ok: true, command: cmd, data: { url, sent: msg, replies: [{ direction: "in", payload: JSON.stringify({ echo: msg, ok: true }) }] } };
  }
  if (sub === "ws") return { ok: true, command: cmd, data: { items: [] } };
  if (sub === "poc" && sub2 === "csrf") {
    const hid = Number(sub3) || 1;
    const html = `<!doctype html><html><body><h3>CSRF PoC (history #${hid})</h3><form action="https://example.test/action" method="POST"><input type="submit" value="Submit" /></form></body></html>`;
    return { ok: true, command: cmd, data: { kind: "csrf", history_id: hid, html } };
  }
  if (sub === "poc" && sub2 === "clickjacking") {
    const url = sub3 || "https://example.test/";
    const html = `<!doctype html><html><body><iframe src="${url.replace(/"/g, "&quot;")}" width="800" height="600" style="opacity:0.5"></iframe></body></html>`;
    return { ok: true, command: cmd, data: { kind: "clickjacking", url, html } };
  }
  if (sub === "sse") return { ok: true, command: cmd, data: { items: [] } };

  if (sub === "fuzz" && sub2 === "status") return { ok: true, command: cmd, data: { run: { id: Number(sub3) || 0, state: "stopped", done: 0, total: 0, matched: 0, errors: 0 }, summary: null } };
  if (sub === "fuzz" && sub2 === "list") {
    return { ok: true, command: cmd, data: { columns: ["id", "time", "state", "mode", "target", "done", "total", "matched", "errors"], rows: [], truncated: false } };
  }
  if (sub === "fuzz" && sub2 === "results") {
    return {
      ok: true,
      command: cmd,
      data: { columns: ["idx", "position", "payloads", "status", "length", "words", "lines", "duration_ms", "matched", "grep", "extract", "error", "history_id"], rows: [], truncated: false },
    };
  }
  if (sub === "wordlists" && (sub2 === "list" || sub2 === "show")) {
    const manifestPath = resolve(import.meta.dirname, "../crates/core/src/wordlists/data/MANIFEST.json");
    let manifest: { sources?: Record<string, { repo?: string; commit?: string | null; license?: string }>; lists?: Record<string, any> } = {};
    try {
      if (existsSync(manifestPath)) manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {}
    const describe = (name: string) => {
      const l = manifest.lists?.[name] ?? {};
      const sources = (Array.isArray(l.sources) ? l.sources : []).map((s: any) => {
        const src = manifest.sources?.[s?.source ?? ""] ?? {};
        return { repo: src.repo ?? "", path: s?.path ?? "", commit: src.commit ?? null, license: src.license ?? "" };
      });
      return {
        name,
        payload: `wordlist:${name}`,
        description: l.description ?? "",
        caution: l.caution ?? null,
        count: typeof l.count === "number" ? l.count : 0,
        sources,
      };
    };
    if (sub2 === "list") {
      const names = Object.keys(manifest.lists ?? {});
      const lists = (names.length ? names : ["parameters", "headers", "content-discovery", "command-injection", "xss"]).map(describe);
      return { ok: true, command: cmd, data: { lists, hint: "Use as a payload source: fuzz run -p wordlist:NAME" } };
    }
    const name = sub3 || pos[2] || "";
    const p = resolve(import.meta.dirname, `../crates/core/src/wordlists/data/${name}.txt`);
    const entries = existsSync(p) ? readFileSync(p, "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
    return { ok: true, command: cmd, data: { ...describe(name), entries, count: entries.length || describe(name).count, truncated: false } };
  }

  if (sub === "replay" && sub2 === "tabs" && sub3 === "list") {
    const cur = mockReplayTabs.get(project) ?? { rev: 0, tabs: [] };
    if (args.includes("--summary")) {
      return {
        ok: true,
        command: cmd,
        data: {
          count: cur.tabs.length,
          rev: cur.rev,
          v: 3,
          tabs: cur.tabs.map((t, i) => ({ index: i, id: t.id ?? `i${i}`, kind: t.kind ?? "http", title: t.title ?? "", target: t.target ?? "" })),
        },
      };
    }
    return {
      ok: true,
      command: cmd,
      data: { count: cur.tabs.length, rev: cur.rev, tabs: cur.tabs, ...(cur.active !== undefined ? { active: cur.active } : {}), v: 3 },
    };
  }
  if (sub === "replay" && sub2 === "tabs" && sub3 === "summary") {
    const cur = mockReplayTabs.get(project) ?? { rev: 0, tabs: [] };
    return { ok: true, command: cmd, data: { count: cur.tabs.length, rev: cur.rev, v: 3 } };
  }
  if (sub === "replay" && sub2 === "tabs" && sub3 === "save") {
    const cur = mockReplayTabs.get(project) ?? { rev: 0, tabs: [] };
    const expected = ifRevisionArg(args);
    if (expected != null && expected !== cur.rev) {
      return { ok: false, command: cmd, error: { kind: "conflict", message: `replay tabs changed (at rev ${cur.rev}, expected ${expected})` } };
    }
    let parsed: { tabs?: any[]; active?: number } = {};
    try {
      if (stdinText) parsed = JSON.parse(stdinText);
    } catch {}
    const append = args.includes("--append");
    const added = Array.isArray(parsed.tabs) ? parsed.tabs : [];
    const tabs = append ? [...cur.tabs, ...added] : (Array.isArray(parsed.tabs) ? added : cur.tabs);
    const active = typeof parsed.active === "number"
      ? (append ? cur.tabs.length + parsed.active : parsed.active)
      : cur.active;
    const next: { rev: number; tabs: any[]; active?: number } = {
      rev: cur.rev + 1,
      tabs,
      ...(typeof active === "number" && active < tabs.length ? { active } : {}),
    };
    mockReplayTabs.set(project, next);
    return { ok: true, command: cmd, data: { count: next.tabs.length, rev: next.rev } };
  }
  if (sub === "send") return mockSendExchange(args, project, stdinText, cmd, requestFiles);

  if (sub === "encode" || sub === "decode" || sub === "hash") {
    const op = sub as "encode" | "decode" | "hash";
    const kind = sub2 || "auto";
    const rawInput = sub3 || stdinText;
    try {
      const res = mockCodecTransform(op, kind, Buffer.from(rawInput, "utf8"));
      return {
        ok: true,
        command: cmd,
        data: {
          chain: kind,
          ...(op === "decode" ? { steps: res.steps ?? [] } : {}),
          output: { encoding: "utf8", content: res.output.toString("utf8") },
        },
      };
    } catch (e) {
      return { ok: false, command: cmd, error: { kind: "invalid_input", message: String(e) } };
    }
  }

  if (sub === "report-profile") return { ok: true, command: cmd, data: { profiles: [] } };
  if (sub === "report-summary") {
    let map = mockProjectState.get(project);
    if (!map) {
      map = new Map();
      mockProjectState.set(project, map);
    }
    if (sub2 === "review") {
      return { ok: false, command: cmd, error: { kind: "invalid_input", message: "report-summary review requires a human operator" } };
    }
    if (sub2 === "set") {
      const text = flagValue(args, "--text") ?? stdinText ?? "";
      const summary = { text, status: "draft", updated_at: new Date().toISOString() };
      map.set("report_summary", summary);
      return { ok: true, command: cmd, data: { saved: true, summary } };
    }
    return { ok: true, command: cmd, data: { summary: map.get("report_summary") ?? null } };
  }
  if (sub === "report" && sub2 === "json") return { ok: true, command: cmd, data: { summary: { left_out: [] } } };
  if (sub === "report") return { ok: true, command: cmd, data: { content: "", total: 0, included: 0, truncated: false, redacted: 0 } };

  if (sub === "oob" && sub2 === "poll") return { ok: true, command: cmd, data: { interactions: [], next_since: 0 } };
  if (sub === "oob" && sub2 === "payload") return { ok: true, command: cmd, data: { payloads: [] } };
  if (sub === "oob") return { ok: true, command: cmd, data: { running: false, listener: null, domain: null, payloads: 0, interactions: 0 } };

  if (sub === "import" && sub2 === "api") {
    return {
      ok: true,
      command: cmd,
      data: {
        format: "openapi",
        title: "Mock API",
        built: 0,
        document_sha256: "",
        base_url_required: false,
        servers: [],
        hosts: [],
        requests: [],
        requests_truncated: false,
        skipped: [],
        warnings: [],
        credentials: [],
        oauth: [],
        variables: [],
        unresolved_variables: [],
        scripts: [],
      },
    };
  }

  if (sub === "update") {
    return { ok: true, command: cmd, data: { current: "0.0.0", latest: "0.0.0", update_available: false, release: { url: "", published_at: "" }, asset: null } };
  }

  if (sub === "diff") return { ok: true, command: cmd, data: { similarity: 1 } };

  if (sub === "organiser") {
    if (sub2 === "show") {
      const saved = mockOrganiser.get(project) ?? null;
      return { ok: true, command: cmd, data: { present: saved !== null, data: saved } };
    }
    if (sub2 === "save") {
      try {
        const parsed = stdinText ? JSON.parse(stdinText) : {};
        mockOrganiser.set(project, parsed);
        return { ok: true, command: cmd, data: { saved: true, bytes: Buffer.byteLength(stdinText, "utf8") } };
      } catch (e) {
        return { ok: false, command: cmd, error: { kind: "invalid_input", message: String(e) } };
      }
    }
    const ensureOrg = () => {
      let state = mockOrganiser.get(project) as { v?: number; nextId?: number; activeCollectionId?: string; collections?: any[]; items?: any[] } | undefined;
      if (!state || typeof state !== "object") {
        state = { v: 1, nextId: 1, activeCollectionId: "inbox", collections: [{ id: "inbox", name: "Inbox" }], items: [] };
        mockOrganiser.set(project, state);
      }
      if (!Array.isArray(state.collections)) state.collections = [{ id: "inbox", name: "Inbox" }];
      if (!Array.isArray(state.items)) state.items = [];
      if (typeof state.nextId !== "number") state.nextId = 1;
      return state;
    };
    const ensureFolder = (state: ReturnType<typeof ensureOrg>, rawName: string) => {
      const name = rawName.trim() || "AI Findings";
      const found = state.collections!.find((c) => String(c.name || "").toLowerCase() === name.toLowerCase());
      if (found) return { id: String(found.id), name: String(found.name), created: false };
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "folder";
      const id = `mcp-${slug}`;
      state.collections!.push({ id, name });
      return { id, name, created: true };
    };
    if (sub2 === "folder-list") {
      const state = ensureOrg();
      const folders = state.collections!.map((c) => ({
        id: c.id,
        name: c.name,
        count: state.items!.filter((i) => i.collectionId === c.id).length,
      }));
      return { ok: true, command: cmd, data: { folders } };
    }
    if (sub2 === "folder-create") {
      const state = ensureOrg();
      const name = flagValue(args, "--name") ?? "AI Findings";
      const made = ensureFolder(state, name);
      return { ok: true, command: cmd, data: { folder_id: made.id, name: made.name, created: made.created } };
    }
    if (sub2 === "add") {
      const state = ensureOrg();
      const folder = flagValue(args, "--folder") ?? "AI Findings";
      const made = ensureFolder(state, folder);
      const itemId = state.nextId!++;
      state.items!.push({
        id: itemId,
        collectionId: made.id,
        url: flagValue(args, "--url") ?? "https://example.test/",
        method: (flagValue(args, "--method") ?? "GET").toUpperCase(),
        rawRequest: flagValue(args, "--raw-request") ?? "",
        rawResponse: flagValue(args, "--raw-response") ?? "",
        color: (flagValue(args, "--color") ?? "none").toLowerCase(),
        status: (flagValue(args, "--status") ?? "new").toLowerCase().replace(/\s+/g, "_"),
        notes: flagValue(args, "--notes") ?? "",
        tool: "MCP (cli)",
      });
      return { ok: true, command: cmd, data: { item_id: itemId, folder_id: made.id, folder: made.name, created_folder: made.created } };
    }
    if (sub2 === "update") {
      const state = ensureOrg();
      const itemId = Number(flagValue(args, "--item-id"));
      const item = state.items!.find((i) => i.id === itemId);
      if (!item) return { ok: false, command: cmd, error: { kind: "not_found", message: `Organiser item #${itemId} not found` } };
      const c = flagValue(args, "--color");
      const s = flagValue(args, "--status");
      const n = flagValue(args, "--notes");
      if (c != null) item.color = c.toLowerCase();
      if (s != null) item.status = s.toLowerCase().replace(/\s+/g, "_");
      if (n != null) item.notes = n;
      return { ok: true, command: cmd, data: { item_id: itemId, updated: true } };
    }
  }

  if (sub === "js") {
    const store = mockHistory.get(project) ?? { nextId: 1, entries: [] };
    mockHistory.set(project, store);
    const recordManual = (url: string, referer: string | null, body: string) => {
      const id = store.nextId++;
      let host = "example.test";
      let path = "/";
      try {
        const u = new URL(url);
        host = u.hostname;
        path = `${u.pathname}${u.search}` || "/";
      } catch {}
      const reqHeaders = [`GET ${path} HTTP/1.1`, `Host: ${host}`, ...(referer ? [`Referer: ${referer}`] : [])];
      store.entries.unshift({
        id,
        time: new Date().toISOString(),
        host,
        method: "GET",
        url,
        status: 200,
        resp_content_type: "application/javascript; charset=utf-8",
        resp_body_length: Buffer.byteLength(body, "utf8"),
        title: null,
        duration_ms: 0,
        error: null,
        note: null,
        tags: [],
        requestRaw: `${reqHeaders.join("\r\n")}\r\n\r\n`,
        responseRaw: `HTTP/1.1 200 OK\r\nContent-Type: application/javascript; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`,
      });
      return id;
    };
    return handleBridgeJsCli(args, project, stdinText, store.entries, recordManual);
  }

  if (sub === "auth" && sub2 === "list") return { ok: true, command: cmd, data: { profiles: [] } };
  if (sub === "query") return { ok: true, command: cmd, data: { rows: [] } };
  return { ok: true, command: cmd, data: {} };
}

export default defineConfig({
  plugins: [react(), cliBridge()],
  clearScreen: false,
  server: {
    port: 3000,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    hmr: false,
    fs: {
      allow: ["..", "."],
    },
  },
  build: { target: "es2022", outDir: "dist" },
});
