import assert from "node:assert/strict";
import test from "node:test";
import {
  applyReplayEdit,
  buildPromptBundle,
  estimateTokens,
  extractStatusCode,
  formatInboxItemPayload,
  parseRawRequestMeta,
  redactSecrets,
  slugFolderId,
  summarizeResponseDiff,
  trimHttpBody,
  type McpInboxItem,
} from "./mcpHelpers.ts";

test("redactSecrets masks Authorization, Bearer, Cookie, Set-Cookie, X-API-Key, and inline JWTs", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.signature_value_xyz";
  const raw = [
    "GET /api/me HTTP/1.1",
    "Host: app.example.test",
    "Authorization: Bearer super_secret_token_12345",
    "Cookie: sid=abc123; theme=dark",
    "Set-Cookie: session=xyz789; HttpOnly",
    "X-API-Key: key-998877",
    "",
    `{"token":"${jwt}","note":"Bearer inline_token_99999"}`,
  ].join("\r\n");

  const redacted = redactSecrets(raw);
  assert.equal(redacted.includes("super_secret_token_12345"), false);
  assert.equal(redacted.includes("abc123"), false);
  assert.equal(redacted.includes("xyz789"), false);
  assert.equal(redacted.includes("key-998877"), false);
  assert.equal(redacted.includes(jwt), false);
  assert.equal(redacted.includes("inline_token_99999"), false);

  assert.ok(redacted.includes("Authorization: Bearer <REDACTED>"));
  assert.ok(redacted.includes("Cookie: sid=<REDACTED>; theme=<REDACTED>"));
  assert.ok(redacted.includes("Set-Cookie: session=<REDACTED>; <REDACTED>"));
  assert.ok(redacted.includes("X-API-Key: <REDACTED>"));
  assert.ok(redacted.includes("<REDACTED_JWT>"));
  assert.ok(redacted.includes("Bearer <REDACTED>"));
});

test("trimHttpBody preserves headers and summarizes oversized bodies", () => {
  const longBody = "a".repeat(500);
  const raw = `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${longBody}`;
  const trimmed = trimHttpBody(raw, 120);
  assert.ok(trimmed.startsWith("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n"));
  assert.ok(trimmed.includes("[body trimmed: 500 chars omitted — headers preserved]"));
  assert.equal(trimHttpBody(raw, 600), raw);
});

test("estimateTokens and buildPromptBundle respect selection, redaction, and trimBody", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("12345678"), 2);

  const items: McpInboxItem[] = [
    {
      id: "i1",
      time: "2026-01-01T00:00:00.000Z",
      sourceView: "Proxy",
      payloadMode: "both",
      method: "GET",
      url: "https://api.example.test/users/1",
      statusCode: 200,
      rawRequest: "GET /users/1 HTTP/1.1\r\nHost: api.example.test\r\nAuthorization: Bearer secret_abc_123\r\n\r\n",
      rawResponse: "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhello world response body",
      selected: true,
      trimBody: true,
      publishedToAgent: false,
    },
    {
      id: "i2",
      time: "2026-01-01T00:00:01.000Z",
      sourceView: "Proxy",
      payloadMode: "request",
      method: "DELETE",
      url: "https://api.example.test/users/2",
      rawRequest: "DELETE /users/2 HTTP/1.1\r\nHost: api.example.test\r\n\r\n",
      selected: false,
      trimBody: false,
      publishedToAgent: false,
    },
  ];

  const bundle = buildPromptBundle({
    prompt: "Check for IDOR",
    items,
    redactSecrets: true,
    projectName: "demo.bp",
  });

  assert.equal(bundle.itemCount, 1);
  assert.ok(bundle.markdown.includes("Project: `demo.bp`"));
  assert.ok(bundle.markdown.includes("Check for IDOR"));
  assert.ok(bundle.markdown.includes("Authorization: Bearer <REDACTED>"));
  assert.equal(bundle.markdown.includes("secret_abc_123"), false);
  assert.ok(bundle.markdown.includes("[body trimmed:"));
  assert.equal(bundle.markdown.includes("/users/2"), false);
  assert.ok(bundle.tokens > 0);

  const reqOnly = formatInboxItemPayload({ ...items[0], payloadMode: "request", trimBody: false }, false);
  assert.ok(reqOnly.includes("### Request"));
  assert.equal(reqOnly.includes("### Response"), false);
  assert.ok(reqOnly.includes("secret_abc_123"));
});

test("extractStatusCode and summarizeResponseDiff detect status and byte deltas", () => {
  const base = "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\ndenied";
  const live = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"id\":1,\"role\":\"admin\"}";
  assert.equal(extractStatusCode(base), 403);
  assert.equal(extractStatusCode("invalid"), null);

  const diff = summarizeResponseDiff(base, live);
  assert.equal(diff.baselineStatus, 403);
  assert.equal(diff.liveStatus, 200);
  assert.equal(diff.statusDelta, "403 -> 200");
  assert.equal(diff.interesting, true);
  assert.ok(diff.changedLines >= 2);
  assert.ok(diff.summary.includes("403 -> 200"));

  const same = summarizeResponseDiff(base, base);
  assert.equal(same.interesting, false);
  assert.equal(same.byteDelta, 0);
  assert.equal(same.changedLines, 0);
});

test("parseRawRequestMeta, applyReplayEdit, and slugFolderId transform requests safely", () => {
  const raw = [
    "GET /api/orders/10 HTTP/1.1",
    "Host: shop.example.test",
    "Authorization: Bearer old_token",
    "X-Remove-Me: 1",
    "Content-Length: 0",
    "",
    "",
  ].join("\r\n");

  const meta = parseRawRequestMeta(raw);
  assert.equal(meta.method, "GET");
  assert.equal(meta.path, "/api/orders/10");
  assert.equal(meta.target, "https://shop.example.test");
  assert.equal(meta.url, "https://shop.example.test/api/orders/10");

  const edited = applyReplayEdit(raw, {
    method: "post",
    path: "api/orders/99",
    setHeaders: { Authorization: "Bearer new_token", "X-Test": "true" },
    removeHeaders: ["x-remove-me"],
    body: "{\"qty\":1}",
  });

  assert.ok(edited.startsWith("POST /api/orders/99 HTTP/1.1\r\n"));
  assert.ok(edited.includes("Authorization: Bearer new_token"));
  assert.ok(edited.includes("X-Test: true"));
  assert.equal(edited.includes("X-Remove-Me"), false);
  assert.ok(edited.includes("Content-Length: 9"));
  assert.ok(edited.endsWith("\r\n\r\n{\"qty\":1}"));

  assert.equal(slugFolderId("mcp", "IDOR / Auth Check!"), "mcp-idor-auth-check");
  assert.equal(slugFolderId("rep", "   "), "rep-folder");
});

import { matchesHistoryFilter, parseSendResponseData } from "./mcpHelpers.ts";

test("parseSendResponseData normalizes CLI send output for Replay tab write-back", () => {
  const parsed = parseSendResponseData({
    id: 42,
    duration_ms: 19,
    response: {
      status: 201,
      reason: "Created",
      headers: ["Content-Type: application/json", "X-Trace: abc"],
      body: { encoding: "utf8", content: "{\"id\":99}" },
    },
  });
  assert.equal(parsed.status, 201);
  assert.equal(parsed.reason, "Created");
  assert.equal(parsed.historyId, 42);
  assert.equal(parsed.durationMs, 19);
  assert.equal(parsed.body, "{\"id\":99}");
  assert.ok(parsed.raw.startsWith("HTTP/1.1 201 Created\r\nContent-Type: application/json"));

  const fallback = parseSendResponseData({ status: 404 });
  assert.equal(fallback.status, 404);
  assert.equal(fallback.reason, "Client Error");
  assert.equal(fallback.historyId, null);
});

test("matchesHistoryFilter filters by method, status/class, search, and origin", () => {
  const entry = { method: "POST", url: "https://app.example.test/api/admin/users", status: 403, origin: "mcp" };
  assert.equal(matchesHistoryFilter(entry, { method: "post", statusClass: "4xx", search: "/admin/", origin: "mcp" }), true);
  assert.equal(matchesHistoryFilter(entry, { statusClass: "403" }), true);
  assert.equal(matchesHistoryFilter(entry, { statusClass: "2xx" }), false);
  assert.equal(matchesHistoryFilter(entry, { method: "GET" }), false);
  assert.equal(matchesHistoryFilter(entry, { search: "/public/" }), false);
  assert.equal(matchesHistoryFilter(entry, { origin: "gui" }), false);
});

import { deriveMcpConnectionState, formatRelativeAge } from "./mcpHelpers.ts";

test("deriveMcpConnectionState distinguishes stopped, waiting, and connected clients without counting seed logs", () => {
  const now = Date.parse("2026-12-24T02:00:00.000Z");
  const stopped = deriveMcpConnectionState({
    running: false,
    logs: [{ id: "live-1", time: new Date(now - 5000).toISOString(), client: "MyBot", method: "initialize", toolOrUri: "mcp/handshake", status: "ok" }],
    nowMs: now,
  });
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.activeClient, null);

  const seedOnly = deriveMcpConnectionState({
    running: true,
    logs: [
      { id: "mcp-log-init-1", time: new Date(now - 10_000).toISOString(), client: "OpenCode", method: "initialize", toolOrUri: "mcp/handshake", status: "ok" },
      { id: "live-tester", time: new Date(now - 5_000).toISOString(), client: "In-App Tester", method: "tools/call", toolOrUri: "proxy_status", status: "ok" },
      { id: "mcp-pub-1", time: new Date(now - 2_000).toISOString(), client: "Operator", method: "notifications/inbox", toolOrUri: "brainproxy://inbox", status: "ok" },
    ],
    nowMs: now,
  });
  assert.equal(seedOnly.status, "waiting");
  assert.equal(seedOnly.clients.length, 0);

  const connected = deriveMcpConnectionState({
    running: true,
    logs: [
      { id: "live-a", time: new Date(now - 60_000).toISOString(), client: "CustomAIBot", method: "initialize", toolOrUri: "mcp/handshake", status: "ok" },
      { id: "live-b", time: new Date(now - 8_000).toISOString(), client: "CustomAIBot", method: "tools/call", toolOrUri: "history_list", status: "ok" },
      { id: "live-stale", time: new Date(now - 10 * 60_000).toISOString(), client: "OldBot", method: "tools/call", toolOrUri: "proxy_status", status: "ok" },
    ],
    nowMs: now,
  });
  assert.equal(connected.status, "connected");
  assert.equal(connected.activeClient?.name, "CustomAIBot");
  assert.equal(connected.activeClient?.calls, 2);
  assert.equal(connected.activeClient?.handshakeSeen, true);
  assert.equal(connected.clients.length, 1);
  assert.equal(formatRelativeAge(now - 8_000, now), "just now");
  assert.equal(formatRelativeAge(now - 125_000, now), "2m ago");
});

import {
  DEFAULT_MCP_PROMPT_DRAFT,
  buildInboxListPayload,
  computeInboxItemFingerprint,
} from "./mcpHelpers.ts";

test("buildInboxListPayload returns stable ids, fingerprints, masked request/response, draft, and project path without clearing", () => {
  const rawReq = "POST /api/orders HTTP/1.1\r\nHost: example.test\r\nAuthorization: Bearer topsecret123\r\nCookie: sid=abc\r\n\r\n{\"id\":9}";
  const rawRes = "HTTP/1.1 200 OK\r\nSet-Cookie: sid=xyz; HttpOnly\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}";
  const items: McpInboxItem[] = [
    {
      id: "mcp-in-explicit",
      time: "2026-12-24T10:00:00.000Z",
      sourceView: "Proxy",
      payloadMode: "both",
      method: "POST",
      url: "https://example.test/api/orders",
      rawRequest: rawReq,
      rawResponse: rawRes,
      selected: true,
      trimBody: false,
      publishedToAgent: true,
    },
    {
      id: "",
      time: "2026-12-24T10:01:00.000Z",
      sourceView: "Replay",
      payloadMode: "both",
      method: "GET",
      url: "https://example.test/api/me",
      rawRequest: "GET /api/me HTTP/1.1\r\nHost: example.test\r\n\r\n",
      rawResponse: "HTTP/1.1 403 Forbidden\r\n\r\ndenied",
      selected: true,
      trimBody: false,
      publishedToAgent: true,
    },
  ];
  const draft = { ...DEFAULT_MCP_PROMPT_DRAFT, text: "Check IDOR", redactSecrets: true };
  const first = buildInboxListPayload({ items, draft, project: "/tmp/demo.bpdb" });
  const second = buildInboxListPayload({ items, draft, project: "/tmp/demo.bpdb" });

  assert.equal(first.count, 2);
  assert.equal(second.count, 2);
  assert.equal(first.project, "/tmp/demo.bpdb");
  assert.equal(first.project_path, "/tmp/demo.bpdb");
  assert.equal(first.prompt_draft.text, "Check IDOR");
  assert.equal(first.items[0].id, "mcp-in-explicit");
  assert.equal(first.items[0].created_at, "2026-12-24T10:00:00.000Z");
  assert.ok(first.items[0].request.raw.includes("Bearer <REDACTED>"));
  assert.equal(first.items[0].request.raw.includes("topsecret123"), false);
  assert.equal(first.items[0].request.body, "{\"id\":9}");
  assert.equal(first.items[0].response.status, 200);
  assert.ok(first.items[0].response.summary.includes("HTTP/1.1 200 OK"));
  assert.ok(first.items[0].response.raw.includes("sid=<REDACTED>"));
  assert.equal(first.items[1].id, second.items[1].id);
  assert.ok(first.items[1].id.startsWith("fp-"));
  assert.equal(
    first.items[0].fingerprint,
    computeInboxItemFingerprint({
      method: "POST",
      url: "https://example.test/api/orders",
      rawRequest: rawReq,
      rawResponse: rawRes,
      note: "",
      time: "2026-12-24T10:00:00.000Z",
    }),
  );
  assert.equal(items.length, 2);
});

import {
  buildEngagementStartCommand,
  buildOriginOpenHint,
  buildSharedServeCommand,
  matchesInboxSourceProject,
  projectBaseName,
  resolveEffectiveMcpProject,
  validateSharedDbPath,
} from "./mcpHelpers.ts";

test("shared MCP DB helpers resolve target paths, origin hints, commands, and program filters", () => {
  assert.equal(projectBaseName("D:\\target\\BrainProxy\\lovable-bbp.bpdb"), "lovable-bbp.bpdb");
  assert.equal(projectBaseName("/home/user/targets/acme.bpdb"), "acme.bpdb");
  assert.equal(validateSharedDbPath("   "), validateSharedDbPath(""));
  assert.equal(validateSharedDbPath("C:\\Users\\AADII\\bb-huntbot\\shared.bpdb"), null);

  assert.equal(
    resolveEffectiveMcpProject("D:\\active.bpdb", { mode: "project", sharedProjectPath: "C:\\shared.bpdb" }),
    "D:\\active.bpdb",
  );
  assert.equal(
    resolveEffectiveMcpProject("D:\\active.bpdb", { mode: "shared", sharedProjectPath: "C:\\shared.bpdb" }),
    "C:\\shared.bpdb",
  );
  assert.equal(
    resolveEffectiveMcpProject("D:\\active.bpdb", { mode: "shared", sharedProjectPath: "   " }),
    "D:\\active.bpdb",
  );

  assert.ok(buildOriginOpenHint("D:\\lovable.bpdb", 42).includes("history show 42"));
  assert.ok(buildOriginOpenHint("D:\\lovable.bpdb", null).includes("mcp serve --project"));
  assert.equal(
    buildSharedServeCommand("C:\\shared.bpdb"),
    'brainproxy mcp serve --project "C:\\shared.bpdb"',
  );
  assert.equal(
    buildEngagementStartCommand("C:\\shared.bpdb", ["api.example.com", "*.example.com"], "acme"),
    'brainproxy --project "C:\\shared.bpdb" engagement start --target api.example.com --target *.example.com --name "acme"',
  );

  const items: McpInboxItem[] = [
    {
      id: "a1",
      time: "2026-12-24T10:00:00.000Z",
      sourceView: "Proxy",
      payloadMode: "request",
      method: "GET",
      url: "https://a.test/",
      selected: true,
      trimBody: false,
      publishedToAgent: true,
      source_project: "D:\\targets\\alpha.bpdb",
      source_project_name: "alpha.bpdb",
      inbox_target_mode: "shared",
    },
    {
      id: "b1",
      time: "2026-12-24T10:01:00.000Z",
      sourceView: "Proxy",
      payloadMode: "request",
      method: "GET",
      url: "https://b.test/",
      selected: true,
      trimBody: false,
      publishedToAgent: true,
      source_project: "D:\\targets\\beta.bpdb",
      source_project_name: "beta.bpdb",
      inbox_target_mode: "shared",
    },
  ];
  assert.equal(matchesInboxSourceProject(items[0], "alpha"), true);
  assert.equal(matchesInboxSourceProject(items[1], "alpha"), false);

  const filtered = buildInboxListPayload({
    items,
    draft: DEFAULT_MCP_PROMPT_DRAFT,
    project: "C:\\shared.bpdb",
    inboxMode: "shared",
    sourceProjectFilter: "beta",
  });
  assert.equal(filtered.inbox_mode, "shared");
  assert.equal(filtered.count, 1);
  assert.equal(filtered.items[0].id, "b1");
  assert.equal(filtered.items[0].source_project_name, "beta.bpdb");
  assert.ok((filtered.items[0].open_hint ?? "").includes("beta.bpdb"));
});
