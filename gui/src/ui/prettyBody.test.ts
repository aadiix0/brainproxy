import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractMessageParts, formatPrettyBody, replaceMessageBody } from "./prettyBody.ts";

describe("prettyBody", () => {
  it("extracts head and body from HTTP requests and responses", () => {
    const req = 'POST /api/login HTTP/1.1\nHost: example.com\nContent-Type: application/json\n\n{"user":"alice","ok":true}';
    const parts = extractMessageParts(req);
    assert.equal(parts.isHttpMessage, true);
    assert.equal(parts.hasSeparator, true);
    assert.equal(parts.head, "POST /api/login HTTP/1.1\nHost: example.com\nContent-Type: application/json");
    assert.equal(parts.body, '{"user":"alice","ok":true}');
  });

  it("handles HTTP requests without a body or separator", () => {
    const req = "GET /health HTTP/1.1\nHost: example.com";
    const parts = extractMessageParts(req);
    assert.equal(parts.isHttpMessage, true);
    assert.equal(parts.body, "");
    assert.equal(replaceMessageBody(req, '{"a":1}'), 'GET /health HTTP/1.1\nHost: example.com\n\n{"a":1}');
    assert.equal(replaceMessageBody(req, ""), req);
  });

  it("preserves headers verbatim when editing body only", () => {
    const req = "POST /items HTTP/1.1\nHost: api.local\nX-Token: secret\n\nold=1";
    const updated = replaceMessageBody(req, "new=2&ok=true");
    assert.equal(updated, "POST /items HTTP/1.1\nHost: api.local\nX-Token: secret\n\nnew=2&ok=true");
  });

  it("formats JSON bodies without leaking headers", () => {
    const resp = 'HTTP/1.1 200 OK\nContent-Type: application/json\n\n{"id":42,"nested":{"ok":true}}';
    const pretty = formatPrettyBody(resp);
    assert.ok(!pretty.includes("HTTP/1.1"));
    assert.ok(!pretty.includes("Content-Type"));
    assert.ok(pretty.includes('  "id": 42,'));
    assert.ok(pretty.includes('  "nested": {'));
  });

  it("handles non-HTTP standalone payloads as pure body", () => {
    const ws = '{"event":"ping","n":1}';
    const parts = extractMessageParts(ws);
    assert.equal(parts.isHttpMessage, false);
    assert.equal(parts.body, ws);
    assert.ok(formatPrettyBody(ws).includes('  "event": "ping"'));
    assert.equal(replaceMessageBody(ws, '{"event":"pong"}'), '{"event":"pong"}');
  });
});
