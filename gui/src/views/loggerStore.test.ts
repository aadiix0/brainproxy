import test from "node:test";
import assert from "node:assert/strict";
import {
  addCustomColumn,
  addHighlightRule,
  buildAllLoggerColumnsMeta,
  buildElasticsearchBulkNdjson,
  clearLoggerEntries,
  compileLoggerScript,
  computeLoggerAnalytics,
  convertCaptureSettingsToScript,
  convertViewSettingsToScript,
  createDefaultToolsMap,
  DEFAULT_LOGGER_CAPTURE_SETTINGS,
  DEFAULT_LOGGER_VIEW_SETTINGS,
  exportLoggerEntriesCsv,
  exportLoggerEntriesJsonl,
  exportLoggerEntriesMarkdown,
  exportLoggerSessionJson,
  extractCustomColumnValue,
  extractMaxHistoryId,
  filterLoggerEntries,
  formatHexDump,
  getLoggerSnapshot,
  importLoggerSessionJson,
  isSkippableNoStoreHistoryItem,
  parseLoggerRequest,
  parseLoggerResponse,
  reapplyHighlightRulesToAll,
  recordLoggerEntry,
  resetLoggerForTesting,
  runLoggerGrep,
  setLoggerCaptureFilter,
  setLoggerOptions,
  setLoggingEnabled,
  summarizeCaptureFilter,
  summarizeViewFilter,
} from "./loggerStore.ts";

test("recordLoggerEntry captures entries and dedupes by historyId", () => {
  resetLoggerForTesting();
  const e1 = recordLoggerEntry({
    historyId: 101,
    tool: "Param Miner",
    url: "https://api.example.com/v1/users?debug=1&role=admin",
    rawRequest: "GET /v1/users?debug=1&role=admin HTTP/1.1\r\nHost: api.example.com\r\nCookie: sid=abc; theme=dark\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}",
    status: 200,
    length: 11,
    durationMs: 42,
    inScope: true,
  });
  assert.ok(e1);
  assert.equal(e1.tool, "Param Miner");
  assert.equal(e1.paramCount, 4); // 2 query + 2 cookies
  assert.equal(e1.host, "api.example.com");
  assert.equal(e1.path, "/v1/users");
  assert.equal(e1.query, "debug=1&role=admin");

  // Duplicate historyId ignored
  const dup = recordLoggerEntry({
    historyId: 101,
    tool: "Proxy",
    url: "https://api.example.com/v1/users?debug=1&role=admin",
    rawRequest: "GET /v1/users?debug=1&role=admin HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
  });
  assert.equal(dup, null);
  assert.equal(getLoggerSnapshot().entries.length, 1);

  // Disabled logging stops capture
  setLoggingEnabled(false);
  const paused = recordLoggerEntry({
    tool: "Repeater",
    url: "https://api.example.com/test",
    rawRequest: "GET /test HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
  });
  assert.equal(paused, null);
  clearLoggerEntries();
  assert.equal(getLoggerSnapshot().entries.length, 0);

  // Pending historyId entry (no response yet) updates in place when response lands
  setLoggingEnabled(true);
  const pending = recordLoggerEntry({
    historyId: 202,
    tool: "Proxy",
    url: "https://api.example.com/pending",
    rawRequest: "GET /pending HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
    rawResponse: "",
    status: null,
  });
  assert.ok(pending);
  assert.equal(pending.status, 0);
  const updated = recordLoggerEntry({
    historyId: 202,
    tool: "Proxy",
    url: "https://api.example.com/pending",
    rawRequest: "GET /pending HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
    rawResponse: "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\n\r\n{\"created\":true}",
    status: 201,
    length: 16,
    durationMs: 35,
  });
  assert.ok(updated);
  assert.equal(updated.id, pending.id);
  assert.equal(updated.status, 201);
  assert.equal(getLoggerSnapshot().entries.length, 1);
});

test("Capture filter enforces tool, status, size truncation, and memory limit", () => {
  resetLoggerForTesting();
  setLoggerCaptureFilter({
    mode: "settings",
    memoryLimitMb: 50,
    settings: {
      ...DEFAULT_LOGGER_CAPTURE_SETTINGS,
      tools: { ...createDefaultToolsMap(true), Proxy: false },
      maxRequestBytes: 20,
      maxResponseBytes: 15,
    },
    script: "return true;",
  });

  const blocked = recordLoggerEntry({
    tool: "Proxy",
    url: "https://target.test/a",
    rawRequest: "GET /a HTTP/1.1\r\nHost: target.test\r\n\r\n",
  });
  assert.equal(blocked, null);

  const kept = recordLoggerEntry({
    tool: "Param Miner",
    url: "https://target.test/b",
    rawRequest: "GET /b_very_long_request_body HTTP/1.1\r\nHost: target.test\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\n\r\nvery long response body text",
    status: 200,
  });
  assert.ok(kept);
  assert.ok(kept.rawRequest.includes("Truncated by Logger capture limit"));
  assert.ok(kept.rawResponse.includes("Truncated by Logger capture limit"));
});

test("Logger script mode supports both Logger++ expressions and Bambda JS syntax", () => {
  resetLoggerForTesting();
  const e1 = recordLoggerEntry({
    tool: "Param Miner",
    method: "POST",
    url: "https://app.test/api/admin?debug=1",
    rawRequest: "POST /api/admin?debug=1 HTTP/1.1\r\nHost: app.test\r\nAuthorization: Bearer tok\r\n\r\n{\"a\":1}",
    rawResponse: "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\n{\"error\":\"denied\"}",
    status: 403,
    durationMs: 320,
    inScope: true,
    tags: ["authz"],
  })!;
  const e2 = recordLoggerEntry({
    tool: "Proxy",
    method: "GET",
    url: "https://app.test/static/app.js",
    rawRequest: "GET /static/app.js HTTP/1.1\r\nHost: app.test\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\nContent-Type: application/javascript\r\n\r\nconsole.log(1);",
    status: 200,
    durationMs: 12,
    inScope: true,
  })!;

  // Logger++ syntax
  const lpp = compileLoggerScript('Request.Method == "POST" && Response.Status >= 400 && Tool == "Param Miner" && Tags contains "authz"');
  assert.equal(lpp.error, null);
  assert.equal(lpp.fn!(e1), true);
  assert.equal(lpp.fn!(e2), false);

  // Burp Bambda Java/JS syntax
  const bambda = compileLoggerScript(
    'return requestResponse.response().statusCode() == 403 && requestResponse.request().hasHeader("Authorization");',
  );
  assert.equal(bambda.error, null);
  assert.equal(bambda.fn!(e1), true);
  assert.equal(bambda.fn!(e2), false);

  // Convert settings -> script -> compile & run
  const generatedView = convertViewSettingsToScript({
    ...DEFAULT_LOGGER_VIEW_SETTINGS,
    onlyWithNotes: false,
    extHideEnabled: true,
    extHide: "js,css",
  });
  const compiledView = compileLoggerScript(generatedView);
  assert.equal(compiledView.error, null);
  assert.equal(compiledView.fn!(e1), true);
  assert.equal(compiledView.fn!(e2), false);

  const generatedCapture = convertCaptureSettingsToScript(DEFAULT_LOGGER_CAPTURE_SETTINGS);
  const compiledCapture = compileLoggerScript(generatedCapture);
  assert.equal(compiledCapture.error, null);
  assert.equal(compiledCapture.fn!(e1), true);
});

test("View filter, Inspector parsers, Hex dump, summaries, and CSV export work cleanly", () => {
  resetLoggerForTesting();
  const entry = recordLoggerEntry({
    tool: "Repeater",
    url: "https://shop.test/search?q=shoe&sort=asc",
    rawRequest: "GET /search?q=shoe&sort=asc HTTP/1.1\r\nHost: shop.test\r\nCookie: c1=v1; c2=v2\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nX-Frame-Options: DENY\r\n\r\n<html>ok</html>",
    status: 200,
    inScope: false,
    comment: "needs auth check",
    highlightColor: "orange",
  })!;

  const reqParsed = parseLoggerRequest(entry.rawRequest, entry.url);
  assert.equal(reqParsed.queryParams.length, 2);
  assert.equal(reqParsed.cookies.length, 2);
  assert.equal(reqParsed.headers.length, 2);

  const respParsed = parseLoggerResponse(entry.rawResponse);
  assert.equal(respParsed.status, 200);
  assert.equal(respParsed.headers.length, 2);

  const hex = formatHexDump("ABC");
  assert.equal(hex.length, 1);
  assert.ok(hex[0].hex.startsWith("41 42 43"));
  assert.ok(hex[0].ascii.startsWith("ABC"));

  const shown = filterLoggerEntries(
    getLoggerSnapshot().entries,
    {
      mode: "settings",
      settings: { ...DEFAULT_LOGGER_VIEW_SETTINGS, onlyHighlighted: true },
      script: "return true;",
    },
    "shoe",
  );
  assert.equal(shown.length, 1);

  assert.ok(summarizeCaptureFilter({ mode: "settings", memoryLimitMb: 250, settings: DEFAULT_LOGGER_CAPTURE_SETTINGS, script: "" }).includes("250MB"));
  assert.equal(summarizeViewFilter({ mode: "settings", settings: DEFAULT_LOGGER_VIEW_SETTINGS, script: "" }), "Showing all items");

  const csv = exportLoggerEntriesCsv([entry]);
  assert.ok(csv.includes("needs auth check"));
  assert.ok(csv.includes("Repeater"));
});

test("Logger++ Highlight Rules, Custom Columns, Grep, Analytics, Dedupe, Elasticsearch & Session Import/Export", () => {
  resetLoggerForTesting();

  // 1. Highlight & Auto-Tag Rules
  addHighlightRule({
    enabled: true,
    name: "Admin 403",
    expression: 'Request.Path matches "/admin" && Response.Status == 403',
    color: "red",
    tags: ["admin", "authz"],
    stopOnMatch: true,
  });
  addHighlightRule({
    enabled: true,
    name: "Fallback yellow",
    expression: "Response.Status >= 400",
    color: "yellow",
    tags: ["err"],
    stopOnMatch: false,
  });

  // 2. Custom Regex Columns
  const colReqId = addCustomColumn({
    enabled: true,
    name: "Trace ID",
    target: "respHeaders",
    pattern: "^x-request-id:\\s*([^\\r\\n]+)",
    captureGroup: 1,
    caseSensitive: false,
    defaultValue: "-",
  });

  const e1 = recordLoggerEntry({
    tool: "Proxy",
    url: "https://api.example.com/admin/users",
    rawRequest: "GET /admin/users HTTP/1.1\r\nHost: api.example.com\r\nAuthorization: Bearer jwt.abc.123\r\n\r\n",
    rawResponse: "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nX-Request-Id: req-991\r\n\r\n{\"error\":\"forbidden\"}",
    status: 403,
    durationMs: 140,
    inScope: true,
  })!;
  assert.equal(e1.highlightColor, "red");
  assert.deepEqual(e1.tags, ["admin", "authz"]); // stopOnMatch skipped Fallback yellow
  assert.equal(extractCustomColumnValue(e1, colReqId), "req-991");

  const metaCols = buildAllLoggerColumnsMeta(getLoggerSnapshot().customColumns);
  assert.ok(metaCols.some((c) => c.key === `custom:${colReqId.id}` && c.label === "Trace ID"));

  // Retroactive rule evaluation
  addHighlightRule({
    enabled: true,
    name: "200 OK Green",
    expression: "Response.Status == 200",
    color: "green",
    tags: ["ok"],
    stopOnMatch: false,
  });
  const e2 = recordLoggerEntry({
    tool: "Repeater",
    url: "https://api.example.com/health",
    rawRequest: "GET /health HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nok",
    status: 200,
    durationMs: 15,
    inScope: true,
  })!;
  assert.equal(e2.highlightColor, "green");

  // Reapply rules idempotently
  assert.equal(reapplyHighlightRulesToAll(), 0);

  // 3. Deduplication option
  setLoggerOptions({ deduplicateRequests: true });
  const dup = recordLoggerEntry({
    tool: "Proxy",
    url: "https://api.example.com/health",
    rawRequest: "GET /health HTTP/1.1\r\nHost: api.example.com\r\n\r\n",
    rawResponse: "HTTP/1.1 200 OK\r\n\r\nok",
    status: 200,
  });
  assert.equal(dup, null);
  setLoggerOptions({ deduplicateRequests: false });

  // 4. Built-in Grep & Value Extraction
  const grepRes = runLoggerGrep(getLoggerSnapshot().entries, {
    query: "Authorization:\\s*Bearer\\s+([^\\r\\n]+)",
    isRegex: true,
    caseSensitive: false,
    captureGroup: 1,
    parts: ["reqHeaders"],
    uniqueValues: true,
  });
  assert.equal(grepRes.error, null);
  assert.equal(grepRes.matches.length, 1);
  assert.equal(grepRes.aggregated[0].value, "jwt.abc.123");
  assert.equal(grepRes.aggregated[0].count, 1);

  // 5. Analytics / Graphs
  const stats = computeLoggerAnalytics(getLoggerSnapshot().entries);
  assert.equal(stats.totalRequests, 2);
  assert.equal(stats.errorCount, 1);
  assert.equal(stats.topHosts[0].host, "api.example.com");
  assert.equal(stats.slowestEntries[0].id, e1.id);

  // 6. Exports & Elasticsearch _bulk NDJSON + Session Round-trip
  const csv = exportLoggerEntriesCsv(getLoggerSnapshot().entries, getLoggerSnapshot().customColumns);
  assert.ok(csv.includes("Trace ID"));
  assert.ok(csv.includes("req-991"));
  assert.ok(csv.includes("admin; authz"));

  const jsonl = exportLoggerEntriesJsonl(getLoggerSnapshot().entries, getLoggerSnapshot().customColumns, false);
  assert.ok(jsonl.includes("req-991"));
  assert.ok(!jsonl.includes("rawRequest"));

  const md = exportLoggerEntriesMarkdown(getLoggerSnapshot().entries, getLoggerSnapshot().customColumns);
  assert.ok(md.includes("| Trace ID |"));

  const ndjson = buildElasticsearchBulkNdjson(getLoggerSnapshot().entries, "sec-logs", getLoggerSnapshot().customColumns, true);
  const ndLines = ndjson.trim().split("\n");
  assert.equal(ndLines.length, 4); // 2 docs * (action + source)
  assert.ok(ndLines[0].includes('"_index":"sec-logs"'));
  assert.ok(ndjson.endsWith("\n"));

  const sessionJson = exportLoggerSessionJson();
  clearLoggerEntries();
  assert.equal(getLoggerSnapshot().entries.length, 0);
  const imp = importLoggerSessionJson(sessionJson, "replace");
  assert.equal(imp.error, null);
  assert.equal(imp.importedEntries, 2);
  assert.equal(imp.importedRules, 3);
  assert.equal(imp.importedColumns, 1);
  assert.equal(getLoggerSnapshot().entries.length, 2);

  assert.equal(extractMaxHistoryId([{ max_id: 17495 }]), 17495);
  assert.equal(extractMaxHistoryId([{ max_id: null }]), 0);
  assert.equal(extractMaxHistoryId(undefined), 0);
  assert.equal(isSkippableNoStoreHistoryItem({ error: "not stored (--no-store): content omitted" }), true);
  assert.equal(isSkippableNoStoreHistoryItem({ error: "connection refused" }), false);
  assert.equal(isSkippableNoStoreHistoryItem({ error: null }), false);
});
