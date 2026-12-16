import assert from "node:assert/strict";
import test from "node:test";
import {
  autoDetectParametersFromRequest,
  capRowsForStorage,
  classifyBypassStatus,
  createEmptySession,
  createEmptyToken,
  DEFAULT_FILTERS,
  DEFAULT_SETTINGS,
  DEFAULT_TABLE_FILTER,
  effectiveConcurrency,
  evaluateGlobalFilters,
  exportRowsAsCsv,
  exportRowsAsHtml,
  extractLiveProxySyncFromRequest,
  extractTokenValueFromResponse,
  filterRequestRows,
  getEndpointKey,
  hasSameHeaderAsSession,
  isHostMatch,
  isValueFilterMatch,
  modifyRequestForSession,
  normalizePersistedConfig,
  normalizePersistedRows,
  normalizeSession,
  normalizeVault,
  normalizeVaultSettings,
  parseFromToDisplay,
  parseSetupJson,
  pwnfoxColorName,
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

  // Whole Cookie header sync (Source Header: Cookie -> Target Token: Cookie, empty regex)
  const wholeCookieSess = createEmptySession("blue", 1);
  wholeCookieSess.autoSyncList = [
    {
      id: "r2",
      triggerHeaderName: "X-PwnFox-Color",
      triggerHeaderValue: "blue",
      sourceHeaderName: "Cookie",
      valueFilter: "ring-session",
      extractionRegex: "",
      targetTokenName: "Cookie",
      targetHost: "",
      currentValue: "",
      lastSyncedAt: null,
    },
  ];
  const cookieReq =
    "GET /dash HTTP/1.1\r\nHost: app.example.com\r\nX-PwnFox-Color: blue\r\nCookie: ring-session=abc; ssid=123; org=corp\r\n\r\n";
  const wholeRes = extractLiveProxySyncFromRequest(cookieReq, "https://app.example.com/dash", [wholeCookieSess], "12:01:00");
  assert.equal(wholeRes.sessions[0].autoSyncList[0].currentValue, "ring-session=abc; ssid=123; org=corp");

  // Outgoing request with a different Cookie still gets replaced even though outgoing lacks valueFilter "ring-session"
  const origOutgoing = "GET /secret HTTP/1.1\r\nHost: app.example.com\r\nCookie: admin=1\r\n\r\n";
  const modCookie = modifyRequestForSession(origOutgoing, "https://app.example.com/secret", wholeRes.sessions[0]);
  assert.ok(modCookie.includes("Cookie: ring-session=abc; ssid=123; org=corp"));

  // Cookie CSRF -> Header insertion point (both §name§ and __name__)
  const xsrfSess = createEmptySession("xsrf", 2);
  xsrfSess.headersToReplace = "X-XSRF-TOKEN: __xsrf_token__";
  xsrfSess.autoSyncList = [
    {
      id: "r3",
      triggerHeaderName: "X-PwnFox-Color",
      triggerHeaderValue: "blue",
      sourceHeaderName: "Cookie",
      valueFilter: "",
      extractionRegex: "",
      targetTokenName: "xsrf_token",
      targetHost: "",
      currentValue: "",
      lastSyncedAt: null,
    },
  ];
  const xsrfIn = "GET /a HTTP/1.1\r\nHost: app.example.com\r\nX-PwnFox-Color: blue\r\nCookie: xsrf_token=tok-99\r\n\r\n";
  const xsrfSynced = extractLiveProxySyncFromRequest(xsrfIn, "https://app.example.com/a", [xsrfSess], "12:02:00").sessions[0];
  const xsrfOut = modifyRequestForSession(
    "POST /save HTTP/1.1\r\nHost: app.example.com\r\nX-XSRF-TOKEN: old\r\n\r\n",
    "https://app.example.com/save",
    xsrfSynced,
  );
  assert.ok(xsrfOut.includes("X-XSRF-TOKEN: tok-99"));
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

test("pwnfoxColorName maps preset PwnFox colors and returns null for custom hex", () => {
  assert.equal(pwnfoxColorName("#e06c75"), "red");
  assert.equal(pwnfoxColorName("#61AFEF"), "blue");
  assert.equal(pwnfoxColorName("#c678dd"), "magenta");
  assert.equal(pwnfoxColorName("#123456"), null);
});

test("effectiveConcurrency respects numberOfThreads and onlyOneThreadIfPrompt", () => {
  const sess = createEmptySession("s1", 0);
  assert.equal(effectiveConcurrency({ ...DEFAULT_SETTINGS, numberOfThreads: 12 }, [sess]), 12);
  const promptTok = createEmptyToken("otp");
  promptTok.mode = "promptForInput";
  sess.tokens = [promptTok];
  assert.equal(effectiveConcurrency({ ...DEFAULT_SETTINGS, numberOfThreads: 12, onlyOneThreadIfPrompt: true }, [sess]), 1);
  assert.equal(effectiveConcurrency({ ...DEFAULT_SETTINGS, numberOfThreads: 12, onlyOneThreadIfPrompt: false }, [sess]), 12);
});

test("autoDetectParametersFromRequest adds static and dynamic tokens from query, cookie, json, and headers", () => {
  const rawReq = [
    "POST /api/update?user=alice HTTP/1.1",
    "Host: app.example.com",
    "Cookie: csrf=abc123; theme=dark",
    "X-API-Key: key-999",
    "",
    '{"__RequestVerificationToken":"dyn-1","token":"stat-2"}',
  ].join("\r\n");
  const res = autoDetectParametersFromRequest(
    rawReq,
    "https://app.example.com/api/update?user=alice",
    [],
    DEFAULT_SETTINGS.autoSetParamStaticPatterns,
    DEFAULT_SETTINGS.autoSetParamDynamicPatterns,
  );
  const byName = new Map(res.added.map((t) => [t.name, t]));
  assert.equal(byName.get("user")?.mode, "staticValue");
  assert.equal(byName.get("user")?.staticValue, "alice");
  assert.equal(byName.get("csrf")?.mode, "staticValue");
  assert.equal(byName.get("X-API-Key")?.mode, "staticValue");
  assert.equal(byName.get("token")?.mode, "staticValue");
  assert.equal(byName.get("__RequestVerificationToken")?.mode, "autoExtract");
});

test("persisted config and rows normalization and capping", () => {
  const cfg = normalizePersistedConfig({
    sessions: [{ id: "s1", name: "custom", color: "#e06c75" }],
    activeSessionId: "s1",
    configOpen: false,
  });
  assert.equal(cfg.sessions[0].name, "custom");
  assert.equal(cfg.sessions[0].color, "#e06c75");
  assert.equal(cfg.configOpen, false);

  const r = normalizePersistedRows({
    nextRowId: 5,
    processedHistoryIds: [10, 11],
    rows: [{ id: 4, url: "https://a.test/x" }],
  });
  assert.equal(r.nextRowId, 5);
  assert.deepEqual(r.processedHistoryIds, [10, 11]);
  assert.equal(r.rows.length, 1);

  const capped = capRowsForStorage(
    [
      {
        id: 1,
        historyId: 10,
        method: "GET",
        host: "a.test",
        path: "/x",
        url: "https://a.test/x",
        endpoint: "GET a.test/x",
        rawRequest: "A".repeat(200),
        rawResponse: "",
        originalBody: "",
        originalStatus: 200,
        originalLength: 0,
        marked: false,
        comment: "",
        responses: {},
      },
    ],
    [10],
    2,
    50,
  );
  assert.equal(capped.rows.length, 0);
  assert.deepEqual(capped.processedHistoryIds, [10]);
});

test("getEndpointKey normalizes method, host and URL path avoiding cross-domain collisions", () => {
  assert.equal(getEndpointKey("get", "https://api.example.com/v1/users/profile?ts=123&foo=bar"), "GET api.example.com/v1/users/profile");
  assert.equal(getEndpointKey("POST", "https://api.example.com/v1/users/"), "POST api.example.com/v1/users");
  assert.equal(getEndpointKey("DELETE", "/api/items/42?confirm=1"), "DELETE /api/items/42");
  assert.equal(getEndpointKey("GET", "https://api.example.com/"), "GET api.example.com/");
  // Endpoints on different hosts must not collide in Vault
  assert.notEqual(
    getEndpointKey("GET", "https://tenant-a.example.com/profile"),
    getEndpointKey("GET", "https://tenant-b.example.com/profile"),
  );
  assert.equal(getEndpointKey("GET", "https://tenant-a.example.com/profile"), "GET tenant-a.example.com/profile");
  assert.equal(getEndpointKey("GET", "https://tenant-b.example.com/profile"), "GET tenant-b.example.com/profile");
});

test("normalizeVault and normalizeVaultSettings handle persistence defaults and round-trip", () => {
  const defSettings = normalizeVaultSettings(undefined);
  assert.equal(defSettings.duplicateHandling, "queue");
  assert.equal(defSettings.autoReplaceOnRun, false);

  const directSettings = normalizeVaultSettings({ duplicateHandling: "direct", autoReplaceOnRun: true });
  assert.equal(directSettings.duplicateHandling, "direct");
  assert.equal(directSettings.autoReplaceOnRun, true);

  const vault = normalizeVault([
    {
      id: "v-1",
      endpointKey: "GET /api/me",
      method: "GET",
      url: "https://api.example.com/api/me",
      host: "api.example.com",
      path: "/api/me",
      originalStatus: 200,
      originalLength: 150,
      rawRequest: "GET /api/me HTTP/1.1",
      rawResponse: "HTTP/1.1 200 OK",
      responses: {},
    },
    { bad: true },
  ]);
  assert.equal(vault.length, 1);
  assert.equal(vault[0].endpointKey, "GET /api/me");
  assert.equal(vault[0].originalStatus, 200);

  const cfg = normalizePersistedConfig({
    vault,
    vaultSettings: { duplicateHandling: "direct", autoReplaceOnRun: true },
  });
  assert.equal(cfg.vault?.length, 1);
  assert.equal(cfg.vaultSettings?.duplicateHandling, "direct");
  assert.equal(cfg.vaultSettings?.autoReplaceOnRun, true);
});

test("Live Proxy Sync matches stripped PwnFox headers via tags, optional blank trigger, trailing colons, multi-Cookie, and change-only updates", () => {
  const sess = createEmptySession("blue-user", 0);
  sess.autoSyncList = [
    {
      id: "sync-pwnfox",
      triggerHeaderName: "X-PwnFox-Color:",
      triggerHeaderValue: "cyan",
      sourceHeaderName: "Authorization:",
      valueFilter: "Bearer",
      extractionRegex: "",
      targetTokenName: "Authorization:",
      targetHost: "*.example.com",
      currentValue: "",
      lastSyncedAt: null,
    },
    {
      id: "sync-blank-trigger",
      triggerHeaderName: "",
      triggerHeaderValue: "",
      sourceHeaderName: "Cookie",
      valueFilter: "",
      extractionRegex: "",
      targetTokenName: "sid",
      targetHost: "api.example.com",
      currentValue: "",
      lastSyncedAt: null,
    },
  ];

  // Proxy stripped X-PwnFox-Color and saved pwnfox:turquoise tag; HTTP/2 lowercase headers + split Cookie lines
  const rawReq1 = [
    "GET /v1/me HTTP/2",
    "host: api.example.com",
    "authorization: Bearer token-v1",
    "cookie: theme=dark",
    "cookie: sid=abc111",
    "",
    "",
  ].join("\r\n");

  const res1 = extractLiveProxySyncFromRequest(
    rawReq1,
    "https://api.example.com/v1/me",
    [sess],
    "10:00:00",
    ["pwnfox:turquoise"],
  );
  assert.equal(res1.updates.length, 2);
  assert.equal(res1.matchedRules.length, 2);
  assert.equal(res1.sessions[0].autoSyncList[0].currentValue, "Bearer token-v1");
  assert.equal(res1.sessions[0].autoSyncList[1].currentValue, "abc111");

  // Same token again -> matchedRules still records match, but updates is empty (change-only) and timestamp unchanged
  const resSame = extractLiveProxySyncFromRequest(
    rawReq1,
    "https://api.example.com/v1/me",
    res1.sessions,
    "10:05:00",
    ["pwnfox:turquoise"],
  );
  assert.equal(resSame.updates.length, 0);
  assert.equal(resSame.matchedRules.length, 2);
  assert.equal(resSame.sessions[0].autoSyncList[0].lastSyncedAt, "10:00:00");

  // New token arrives -> updates cleanly
  const rawReq2 = rawReq1.replace("Bearer token-v1", "Bearer token-v2");
  const res2 = extractLiveProxySyncFromRequest(
    rawReq2,
    "https://api.example.com/v1/me",
    resSame.sessions,
    "10:06:00",
    ["pwnfox:turquoise"],
  );
  assert.equal(res2.updates.length, 1);
  assert.equal(res2.sessions[0].autoSyncList[0].currentValue, "Bearer token-v2");
  assert.equal(res2.sessions[0].autoSyncList[0].lastSyncedAt, "10:06:00");

  // Auto-inject missing Authorization header and missing sid cookie on replay
  const unauthOrig = "GET /v1/secret HTTP/1.1\r\nHost: api.example.com\r\nAccept: */*\r\n\r\n";
  const replayed = modifyRequestForSession(unauthOrig, "https://api.example.com/v1/secret", res2.sessions[0]);
  assert.ok(replayed.includes("Authorization: Bearer token-v2"));
  assert.ok(replayed.includes("Cookie: sid=abc111"));
  assert.ok(!replayed.includes("sid: abc111"));
});

test("Auth Analyzer checkboxes: scope excludes, case-insensitive same-header check, cookie addIfNotExists, and case-insensitive response extraction", () => {
  const scopeInc = ["*.example.com"];
  const scopeExc = ["static.example.com"];
  const item = { id: 1, source: "proxy", method: "GET", url: "https://static.example.com/v1/data", status: 200, resp_body_length: 10 };
  assert.equal(evaluateGlobalFilters(item, DEFAULT_FILTERS, scopeInc, scopeExc), "onlyInScope");
  assert.equal(
    evaluateGlobalFilters({ ...item, url: "https://app.example.com/v1/data" }, DEFAULT_FILTERS, scopeInc, scopeExc),
    null,
  );

  // Case-insensitive header name + insertion point resolution in hasSameHeaderAsSession
  const sess = createEmptySession("s", 0);
  sess.headersToReplace = "Authorization: Bearer __jwt__";
  sess.autoSyncList = [
    {
      id: "r1",
      triggerHeaderName: "",
      triggerHeaderValue: "",
      sourceHeaderName: "Authorization",
      valueFilter: "",
      extractionRegex: "",
      targetTokenName: "jwt",
      targetHost: "",
      currentValue: "tok-42",
      lastSyncedAt: "10:00:00",
    },
  ];
  assert.equal(
    hasSameHeaderAsSession("GET / HTTP/2\r\nhost: app.example.com\r\nauthorization: Bearer tok-42\r\n\r\n", sess),
    true,
  );

  // Case-insensitive JSON and Set-Cookie extraction when caseSensitiveTokenName is false
  const tok = createEmptyToken("csrf_token");
  tok.caseSensitiveTokenName = false;
  assert.equal(extractTokenValueFromResponse(["Set-Cookie: CSRF_TOKEN=val123; Path=/"], "", tok), "val123");
  assert.equal(extractTokenValueFromResponse([], '{"CSRF_TOKEN":"json456"}', tok), "json456");

  // Cookie-only token with addIfNotExists appends to existing Cookie header
  const cookieOnlySess = createEmptySession("cookie-add", 0);
  const cTok = createEmptyToken("role");
  cTok.mode = "staticValue";
  cTok.staticValue = "user";
  cTok.currentValue = "user";
  cTok.addIfNotExists = true;
  cTok.urlEncoded = false;
  cTok.tokenLocationSet = ["COOKIE"];
  cookieOnlySess.tokens = [cTok];
  const mod = modifyRequestForSession(
    "GET /dash HTTP/1.1\r\nHost: app.example.com\r\nCookie: lang=en\r\n\r\n",
    "https://app.example.com/dash",
    cookieOnlySess,
  );
  assert.ok(mod.includes("Cookie: lang=en; role=user"));
});


