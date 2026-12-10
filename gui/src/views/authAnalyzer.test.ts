import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyBypassStatus,
  createEmptySession,
  createEmptyToken,
  DEFAULT_FILTERS,
  DEFAULT_SETTINGS,
  DEFAULT_TABLE_FILTER,
  evaluateGlobalFilters,
  exportRowsAsCsv,
  exportRowsAsHtml,
  extractLiveProxySyncFromRequest,
  extractTokenValueFromResponse,
  filterRequestRows,
  hasSameHeaderAsSession,
  isHostMatch,
  isValueFilterMatch,
  modifyRequestForSession,
  normalizeSession,
  parseFromToDisplay,
  parseSetupJson,
  serializeSetupJson,
  sessionScopeMatches,
  type AuthRequestRow,
} from "./authAnalyzer.ts";

test("normalizeSession migrates legacy headers[] without throwing", () => {
  const s = normalizeSession(
    {
      id: "old",
      name: "Legacy",
      enabled: false,
      headers: [{ name: "Cookie", value: "a=1" }],
    },
    0,
  );
  assert.equal(s.headersToReplace, "Cookie: a=1");
  assert.equal(s.running, false);
  assert.deepEqual(s.autoSyncList, []);
  assert.deepEqual(s.tokens, []);
});

test("parseFromToDisplay validates from/to syntax", () => {
  assert.deepEqual(parseFromToDisplay("from [csrf=\"] to [\"]"), { from: 'csrf="', to: '"' });
  assert.equal(parseFromToDisplay("from [] to [x]"), null);
  assert.equal(parseFromToDisplay("invalid"), null);
});

test("evaluateGlobalFilters handles proxy, scope, filetypes, methods, status, paths, queries", () => {
  const scope = ["api.example.com"];
  const base = { id: 1, source: "proxy", method: "GET", url: "https://api.example.com/v1/users?debug=1", status: 200, resp_body_length: 120 };
  assert.equal(evaluateGlobalFilters(base, DEFAULT_FILTERS, scope), null);

  assert.equal(
    evaluateGlobalFilters({ ...base, url: "https://other.example.com/v1" }, DEFAULT_FILTERS, scope),
    "onlyInScope",
  );
  assert.equal(
    evaluateGlobalFilters({ ...base, source: "repeater" }, DEFAULT_FILTERS, scope),
    "onlyProxy",
  );
  assert.equal(
    evaluateGlobalFilters({ ...base, url: "https://api.example.com/app.js" }, DEFAULT_FILTERS, scope),
    "excludeFiletypes",
  );
  assert.equal(
    evaluateGlobalFilters({ ...base, method: "OPTIONS" }, DEFAULT_FILTERS, scope),
    "excludeMethods",
  );
  assert.equal(
    evaluateGlobalFilters({ ...base, status: 304 }, DEFAULT_FILTERS, scope),
    "excludeStatusCodes",
  );
  assert.equal(
    evaluateGlobalFilters(
      base,
      { ...DEFAULT_FILTERS, excludePaths: true, excludePathsList: "/v1/users" },
      scope,
    ),
    "excludePaths",
  );
  assert.equal(
    evaluateGlobalFilters(
      base,
      { ...DEFAULT_FILTERS, excludeQueries: true, excludeQueriesList: "debug=1" },
      scope,
    ),
    "excludeQueries",
  );
});

test("extractLiveProxySyncFromRequest matches trigger, host, valueFilter and extracts cookie or regex", () => {
  const sess = createEmptySession("red", 0);
  sess.autoSyncList = [
    {
      id: "r1",
      triggerHeaderName: "X-PwnFox-Color",
      triggerHeaderValue: "red",
      sourceHeaderName: "Cookie",
      valueFilter: "session=",
      extractionRegex: "session=([^;]+)",
      targetTokenName: "session",
      targetHost: "*.example.com",
      currentValue: "",
      lastSyncedAt: null,
    },
  ];
  const rawReq =
    "GET /me HTTP/1.1\r\nHost: app.example.com\r\nX-PwnFox-Color: red\r\nCookie: theme=dark; session=xyz999\r\n\r\n";
  const res = extractLiveProxySyncFromRequest(rawReq, "https://app.example.com/me", [sess], "12:00:00");
  assert.equal(res.updates.length, 1);
  assert.equal(res.updates[0].value, "xyz999");
  assert.equal(res.sessions[0].autoSyncList[0].currentValue, "xyz999");
});

test("modifyRequestForSession applies Match/Replace, tokens across URL/Cookie/JSON/Path/InsertionPoint, CORS, Remove/Replace headers", () => {
  const sess = createEmptySession("tester", 0);
  sess.matchAndReplaceList = [{ id: "m1", match: "oldTenant", replace: "newTenant" }];
  sess.removeHeaders = true;
  sess.headersToRemove = "X-Debug";
  sess.headersToReplace = "Authorization: Bearer \u00a7jwt\u00a7\nX-Custom: ok";

  const jwtTok = createEmptyToken("jwt");
  jwtTok.mode = "staticValue";
  jwtTok.staticValue = "tok123";
  jwtTok.currentValue = "tok123";
  jwtTok.urlEncoded = false;

  const userTok = createEmptyToken("userId");
  userTok.mode = "staticValue";
  userTok.staticValue = "42";
  userTok.currentValue = "42";
  userTok.urlEncoded = false;

  sess.tokens = [jwtTok, userTok];

  const orig = [
    "POST /api/userId/99/profile?userId=99 HTTP/1.1",
    "Host: app.example.com",
    "X-Debug: 1",
    "Cookie: userId=99; stay=yes",
    "Authorization: Bearer old",
    "Content-Length: 42",
    "",
    '{"tenant":"oldTenant","userId":99}',
  ].join("\r\n");

  const modified = modifyRequestForSession(orig, "https://app.example.com/api/userId/99/profile?userId=99", sess);
  assert.ok(modified.includes("POST /api/userId/42/profile?userId=42 HTTP/1.1"));
  assert.ok(!modified.includes("X-Debug:"));
  assert.ok(modified.includes("Cookie: userId=42; stay=yes"));
  assert.ok(modified.includes("Authorization: Bearer tok123"));
  assert.ok(modified.includes("X-Custom: ok"));
  assert.ok(modified.includes('{"tenant":"newTenant","userId":42}'));

  sess.testCors = true;
  const corsMod = modifyRequestForSession(orig, "https://app.example.com/api", sess);
  assert.ok(corsMod.startsWith("OPTIONS "));
});

test("extractTokenValueFromResponse extracts Set-Cookie, HTML input, JSON field, and From-To string", () => {
  const cookieTok = createEmptyToken("sid");
  assert.equal(
    extractTokenValueFromResponse(["Set-Cookie: sid=abc; HttpOnly"], "", cookieTok),
    "abc",
  );

  const csrfTok = createEmptyToken("_csrf");
  assert.equal(
    extractTokenValueFromResponse([], '<form><input type="hidden" name="_csrf" value="t123"></form>', csrfTok),
    "t123",
  );

  const jsonTok = createEmptyToken("access_token");
  assert.equal(
    extractTokenValueFromResponse([], '{"data":{"access_token":"j999"}}', jsonTok),
    "j999",
  );

  const fromToTok = createEmptyToken("nonce");
  fromToTok.mode = "fromToString";
  fromToTok.grepFromString = 'nonce="';
  fromToTok.grepToString = '"';
  assert.equal(
    extractTokenValueFromResponse([], '<script>nonce="n777"</script>', fromToTok),
    "n777",
  );
});

test("classifyBypassStatus handles SAME, SIMILAR, DIFFERENT, NA", () => {
  assert.equal(classifyBypassStatus(200, "hello", 200, "hello", DEFAULT_SETTINGS), "SAME");
  assert.equal(classifyBypassStatus(200, "A".repeat(100), 200, "A".repeat(104), DEFAULT_SETTINGS), "SIMILAR");
  assert.equal(classifyBypassStatus(200, "A".repeat(100), 403, "Forbidden", DEFAULT_SETTINGS), "DIFFERENT");
  assert.equal(classifyBypassStatus(null, "", 200, "ok", DEFAULT_SETTINGS), "NA");
});

test("session helpers, setup round-trip, table filter, and HTML/CSV export", () => {
  const sess = createEmptySession("viewer", 1);
  sess.restrictToScope = true;
  sess.scopeUrl = "https://app.example.com/admin";
  assert.equal(sessionScopeMatches("https://app.example.com/admin/users", sess), true);
  assert.equal(sessionScopeMatches("https://app.example.com/public", sess), false);

  sess.headersToReplace = "Cookie: role=viewer";
  assert.equal(hasSameHeaderAsSession("GET / HTTP/1.1\r\nCookie: role=viewer\r\n\r\n", sess), true);

  assert.equal(isHostMatch("api.foo.com", "*.foo.com, bar.com"), true);
  assert.equal(isValueFilterMatch("Bearer xyz", "Bearer"), true);

  const json = serializeSetupJson([sess], DEFAULT_FILTERS, DEFAULT_SETTINGS);
  const loaded = parseSetupJson(json);
  assert.equal(loaded.sessions.length, 1);
  assert.equal(loaded.sessions[0].name, "viewer");

  const rows: AuthRequestRow[] = [
    {
      id: 1,
      historyId: 10,
      method: "GET",
      host: "app.example.com",
      path: "/admin",
      url: "https://app.example.com/admin",
      endpoint: "GET https://app.example.com/admin",
      rawRequest: "GET /admin HTTP/1.1",
      rawResponse: "HTTP/1.1 200 OK\r\n\r\nsecret",
      originalBody: "secret",
      originalStatus: 200,
      originalLength: 6,
      marked: true,
      comment: "IDOR check",
      responses: {
        [sess.id]: {
          status: 200,
          length: 6,
          duration_ms: 12,
          rawRequest: "GET /admin HTTP/1.1",
          rawResponse: "HTTP/1.1 200 OK\r\n\r\nsecret",
          body: "secret",
          bypassStatus: "SAME",
        },
      },
    },
  ];
  assert.equal(filterRequestRows(rows, { ...DEFAULT_TABLE_FILTER, onlyMarked: true }, [sess.id]).length, 1);
  assert.equal(filterRequestRows(rows, { ...DEFAULT_TABLE_FILTER, showSame: false }, [sess.id]).length, 0);

  const html = exportRowsAsHtml(rows, [sess]);
  assert.ok(html.includes("SAME") && html.includes("IDOR check"));
  const csv = exportRowsAsCsv(rows, [sess]);
  assert.ok(csv.includes("viewer Status") && csv.includes("SAME"));
});
