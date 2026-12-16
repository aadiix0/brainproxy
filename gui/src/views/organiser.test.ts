import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_ORGANISER_FILTERS,
  INBOX_COLLECTION_ID,
  addOrganiserItem,
  clearOrganiserCollection,
  copyOrganiserItems,
  createOrganiserCollection,
  defaultOrganiserState,
  deleteOrganiserCollection,
  deleteOrganiserItems,
  filterOrganiserItems,
  formatOrganiserTime,
  nextOrganiserSelection,
  normalizeOrganiserState,
  notesPreview,
  parseRequestSummary,
  parseResponseSummary,
  renameOrganiserCollection,
  sortOrganiserItems,
  summarizeFilterSettings,
  updateOrganiserItem,
  updateOrganiserItems,
} from "./organiser.ts";

test("parseRequestSummary extracts host, path, query, method, and paramCount across query/body/cookies", () => {
  const raw = [
    "POST /v1/accounts:signInWithPassword?key=abc&mode=fast HTTP/2",
    "Host: identitytoolkit.googleapis.com",
    "Cookie: session=xyz; csrf=123",
    "Content-Type: application/json",
    "",
    JSON.stringify({ email: "user@example.com", password: "secret", returnSecureToken: true }),
  ].join("\n");

  const summary = parseRequestSummary(raw, "https://identitytoolkit.googleapis.com");
  assert.equal(summary.method, "POST");
  assert.equal(summary.host, "identitytoolkit.googleapis.com");
  assert.equal(summary.path, "/v1/accounts:signInWithPassword");
  assert.equal(summary.query, "key=abc&mode=fast");
  assert.equal(summary.paramCount, 7); // 2 query + 3 json + 2 cookies
  assert.equal(summary.url, "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=abc&mode=fast");
});

test("parseResponseSummary computes statusCode and total byte length", () => {
  const resp = "HTTP/2 404 Not Found\r\nContent-Type: application/json\r\n\r\n{\"error\":\"missing\"}";
  const s = parseResponseSummary(resp);
  assert.equal(s.statusCode, 404);
  assert.equal(s.length, Buffer.byteLength(resp, "utf8"));
});

test("collection lifecycle protects Inbox and manages custom collections", () => {
  let state = defaultOrganiserState("2026-01-01T00:00:00.000Z");
  assert.equal(state.collections.length, 1);
  assert.equal(state.collections[0].id, INBOX_COLLECTION_ID);

  const created = createOrganiserCollection(state, "mics");
  assert.ok(created.collection);
  state = created.state;
  assert.equal(state.collections.length, 2);
  assert.equal(state.activeCollectionId, created.collection.id);

  // Duplicate case-insensitive name rejected
  const dup = createOrganiserCollection(state, "MICS");
  assert.equal(dup.collection, null);

  // Inbox cannot be renamed or deleted
  state = renameOrganiserCollection(state, INBOX_COLLECTION_ID, "Renamed");
  assert.equal(state.collections[0].name, "Inbox");
  state = deleteOrganiserCollection(state, INBOX_COLLECTION_ID);
  assert.equal(state.collections.length, 2);

  // Custom collection can be renamed and deleted
  state = renameOrganiserCollection(state, created.collection.id, "IDOR Findings");
  assert.equal(state.collections[1].name, "IDOR Findings");

  const added = addOrganiserItem(state, {
    collectionId: created.collection.id,
    rawRequest: "GET /test HTTP/1.1\nHost: example.test\n\n",
    target: "https://example.test",
    tool: "Proxy",
  });
  state = added.state;
  assert.equal(state.items.length, 1);

  state = deleteOrganiserCollection(state, created.collection.id);
  assert.equal(state.collections.length, 1);
  assert.equal(state.items.length, 0);
  assert.equal(state.activeCollectionId, INBOX_COLLECTION_ID);
});

test("item mutations, move/copy, notes re-parsing, and filtering behave consistently", () => {
  let state = defaultOrganiserState("2026-01-01T00:00:00.000Z");
  const folder = createOrganiserCollection(state, "Auth");
  state = folder.state;
  const authColId = folder.collection!.id;

  const r1 = addOrganiserItem(state, {
    rawRequest: "GET /workspaces/oz/memberships/search?status=active&limit=1 HTTP/2\nHost: api.lovable.dev\n\n",
    rawResponse: "HTTP/2 200 OK\nContent-Type: application/json\n\n{\"ok\":true}",
    target: "https://api.lovable.dev",
    tool: "Proxy",
    notes: "it says response contains member emails",
    color: "red",
    status: "new",
  });
  state = r1.state;

  const r2 = addOrganiserItem(state, {
    rawRequest: "POST /_next/static/chunks/app.js?dpl=123 HTTP/2\nHost: lovable.dev\n\n",
    rawResponse: "HTTP/2 404 Not Found\n\n",
    target: "https://lovable.dev",
    tool: "Scanner",
    color: "pink",
    status: "in_progress",
  });
  state = r2.state;

  // Edit request recalculates summary fields
  state = updateOrganiserItem(state, r2.item.id, {
    rawRequest: "PUT /api/profile?tab=security HTTP/1.1\nHost: lovable.dev\n\n",
  });
  const edited = state.items.find((i) => i.id === r2.item.id)!;
  assert.equal(edited.method, "PUT");
  assert.equal(edited.path, "/api/profile");
  assert.equal(edited.query, "tab=security");

  // Filter by color + status + search
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, DEFAULT_ORGANISER_FILTERS, "").length,
    2,
  );
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, colors: ["red"] },
      "",
    ).length,
    1,
  );
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, statusCode: "4xx" },
      "",
    ).length,
    1,
  );
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, DEFAULT_ORGANISER_FILTERS, "member emails").length,
    1,
  );

  assert.equal(summarizeFilterSettings(DEFAULT_ORGANISER_FILTERS), "Showing all items");
  assert.equal(
    summarizeFilterSettings({ ...DEFAULT_ORGANISER_FILTERS, statuses: ["done"], onlyWithNotes: true }),
    "Status: Done · Has notes",
  );

  // Copy & move
  state = copyOrganiserItems(state, [r1.item.id], authColId);
  assert.equal(state.items.filter((i) => i.collectionId === authColId).length, 1);
  assert.equal(state.items.filter((i) => i.collectionId === INBOX_COLLECTION_ID).length, 2);

  state = updateOrganiserItems(state, [r2.item.id], { collectionId: authColId, status: "done" });
  assert.equal(state.items.filter((i) => i.collectionId === authColId).length, 2);
  assert.equal(state.items.find((i) => i.id === r2.item.id)!.status, "done");

  state = clearOrganiserCollection(state, authColId);
  assert.equal(state.items.filter((i) => i.collectionId === authColId).length, 0);

  state = deleteOrganiserItems(state, [r1.item.id]);
  assert.equal(state.items.length, 0);
});

test("normalizeOrganiserState restores valid structures and repairs corrupted input", () => {
  const restored = normalizeOrganiserState({
    nextId: 5,
    activeCollectionId: "missing",
    collections: [{ id: "mics", name: "mics" }],
    items: [
      {
        id: 3,
        collectionId: "mics",
        status: "done",
        color: "blue",
        tool: "Replay",
        rawRequest: "GET /admin HTTP/1.1\nHost: target.test\n\n",
        rawResponse: "HTTP/1.1 200 OK\n\n{}",
        target: "https://target.test",
        notes: "checked",
      },
    ],
  });
  assert.equal(restored.collections[0].id, INBOX_COLLECTION_ID);
  assert.equal(restored.collections[1].name, "mics");
  assert.equal(restored.activeCollectionId, INBOX_COLLECTION_ID);
  assert.equal(restored.nextId, 5);
  assert.equal(restored.items[0].host, "target.test");
  assert.equal(restored.items[0].statusCode, 200);

  const turq = normalizeOrganiserState({
    items: [
      {
        id: 1,
        collectionId: INBOX_COLLECTION_ID,
        color: "turquoise",
        rawRequest: "GET / HTTP/1.1\nHost: target.test\n\n",
        target: "https://target.test",
      },
    ],
  });
  assert.equal(turq.items[0].color, "turquoise");
});

test("notesPreview and formatOrganiserTime produce clean table display strings", () => {
  assert.equal(notesPreview("line 1\n\n  line 2 "), "line 1 line 2");
  const formatted = formatOrganiserTime("2026-11-28T02:08:13.000Z");
  assert.match(formatted, /^\d{2}:\d{2}:\d{2} \d{1,2} [A-Z][a-z]{2} \d{4}$/);
});

test("sortOrganiserItems and nextOrganiserSelection handle sorting and Shift/Ctrl multi-select", () => {
  let state = defaultOrganiserState("2026-01-01T00:00:00.000Z");
  state = addOrganiserItem(state, {
    rawRequest: "GET /b HTTP/1.1\nHost: b.test\n\n",
    target: "https://b.test",
    statusCode: 200,
    length: 120,
  }).state;
  state = addOrganiserItem(state, {
    rawRequest: "POST /a HTTP/1.1\nHost: a.test\n\n",
    target: "https://a.test",
    statusCode: 404,
    length: 40,
  }).state;
  state = addOrganiserItem(state, {
    rawRequest: "DELETE /c HTTP/1.1\nHost: c.test\n\n",
    target: "https://c.test",
    statusCode: null,
    length: null,
  }).state;

  const byIdDesc = sortOrganiserItems(state.items, "id", true);
  assert.deepEqual(
    byIdDesc.map((i) => i.id),
    [3, 2, 1],
  );
  const byHostAsc = sortOrganiserItems(state.items, "host", false);
  assert.deepEqual(
    byHostAsc.map((i) => i.host),
    ["a.test", "b.test", "c.test"],
  );
  const byCodeAsc = sortOrganiserItems(state.items, "statusCode", false);
  assert.deepEqual(
    byCodeAsc.map((i) => i.statusCode),
    [200, 404, null],
  );

  const ordered = [3, 2, 1];
  const s1 = nextOrganiserSelection(ordered, [], null, 3, {});
  assert.deepEqual(s1, { selectedIds: [3], activeId: 3, anchorId: 3 });

  const s2 = nextOrganiserSelection(ordered, s1.selectedIds, s1.anchorId, 1, { shift: true });
  assert.deepEqual(s2, { selectedIds: [3, 2, 1], activeId: 1, anchorId: 3 });

  const s3 = nextOrganiserSelection(ordered, s2.selectedIds, s2.anchorId, 2, { ctrl: true });
  assert.deepEqual(s3.selectedIds, [3, 1]);
  assert.equal(s3.activeId, 1);
});

test("Burp-style Organiser filters support MIME, status classes, tools, extensions, regex/negative search, and live scope", () => {
  let state = defaultOrganiserState("2026-01-01T00:00:00.000Z");
  state = addOrganiserItem(state, {
    rawRequest: "GET /app.js?v=1 HTTP/2\nHost: api.target.test\n\n",
    rawResponse: "HTTP/2 200 OK\nContent-Type: application/javascript\n\nconsole.log('SecretToken');",
    target: "https://api.target.test",
    tool: "Proxy",
    color: "red",
  }).state;
  state = addOrganiserItem(state, {
    rawRequest: "POST /login.php HTTP/2\nHost: out.other.test\n\n",
    rawResponse: "HTTP/2 403 Forbidden\nContent-Type: text/html\n\n<h1>Denied</h1>",
    target: "https://out.other.test",
    tool: "Replay",
  }).state;

  // Live isInScope callback
  const inScope = filterOrganiserItems(
    state.items,
    INBOX_COLLECTION_ID,
    { ...DEFAULT_ORGANISER_FILTERS, onlyInScope: true },
    "",
    (url) => url.includes("target.test"),
  );
  assert.equal(inScope.length, 1);
  assert.equal(inScope[0].host, "api.target.test");

  // Parameterized + Highlighted
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, { ...DEFAULT_ORGANISER_FILTERS, onlyParameterized: true }, "").length,
    1,
  );
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, { ...DEFAULT_ORGANISER_FILTERS, onlyHighlighted: true }, "").length,
    1,
  );

  // MIME type
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, { ...DEFAULT_ORGANISER_FILTERS, mimeTypes: ["html"] }, "").length,
    1,
  );

  // Status classes & Tools
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, { ...DEFAULT_ORGANISER_FILTERS, statusClasses: ["4xx"] }, "").length,
    1,
  );
  assert.equal(
    filterOrganiserItems(state.items, INBOX_COLLECTION_ID, { ...DEFAULT_ORGANISER_FILTERS, tools: ["Replay"] }, "").length,
    1,
  );

  // File extension hide/show
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, hideExtensionsEnabled: true, hideExtensions: "js,css" },
      "",
    ).length,
    1,
  );
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, showExtensionsEnabled: true, showExtensions: "php" },
      "",
    ).length,
    1,
  );

  // Regex + Case-sensitive + Negative search
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, searchTerm: "Secret[A-Z]\\w+", searchRegex: true, searchCaseSensitive: true },
      "",
    ).length,
    1,
  );
  assert.equal(
    filterOrganiserItems(
      state.items,
      INBOX_COLLECTION_ID,
      { ...DEFAULT_ORGANISER_FILTERS, searchTerm: "Denied", searchNegative: true },
      "",
    ).length,
    1,
  );
});


