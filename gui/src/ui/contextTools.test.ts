import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSaveItemContent,
  defaultItemFilename,
  escapeRegexHost,
  hostFromUrl,
  urlEncodeKeyChar,
} from "./contextTools.ts";

test("hostFromUrl extracts bare hostnames from full URLs and host:port strings", () => {
  assert.equal(hostFromUrl("https://api.example.com:8443/v1/users?id=1"), "api.example.com");
  assert.equal(hostFromUrl("http://shop.test/login"), "shop.test");
  assert.equal(hostFromUrl("sub.domain.test:3000"), "sub.domain.test");
  assert.equal(hostFromUrl("  "), null);
  assert.equal(hostFromUrl(undefined), null);
});

test("escapeRegexHost anchors and escapes dots and regex metacharacters", () => {
  assert.equal(escapeRegexHost("api.example.com"), "^api\\.example\\.com$");
  assert.equal(escapeRegexHost("a+b.test"), "^a\\+b\\.test$");
});

test("urlEncodeKeyChar preserves unreserved characters and percent-encodes special/UTF-8 chars", () => {
  assert.equal(urlEncodeKeyChar("a"), null);
  assert.equal(urlEncodeKeyChar("Z"), null);
  assert.equal(urlEncodeKeyChar("9"), null);
  assert.equal(urlEncodeKeyChar("-"), null);
  assert.equal(urlEncodeKeyChar("_"), null);
  assert.equal(urlEncodeKeyChar("."), null);
  assert.equal(urlEncodeKeyChar("~"), null);
  assert.equal(urlEncodeKeyChar(" "), "%20");
  assert.equal(urlEncodeKeyChar("'"), "%27");
  assert.equal(urlEncodeKeyChar("<"), "%3C");
  assert.equal(urlEncodeKeyChar("&"), "%26");
  assert.equal(urlEncodeKeyChar("%"), "%25");
  assert.equal(urlEncodeKeyChar("é"), "%C3%A9");
});

test("buildSaveItemContent formats request-only and request/response pairs cleanly", () => {
  assert.equal(
    buildSaveItemContent("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n"),
    "GET / HTTP/1.1\nHost: example.com\n\n",
  );
  assert.equal(
    buildSaveItemContent("GET / HTTP/1.1\r\nHost: example.com", "HTTP/1.1 200 OK\r\n\r\nhi"),
    "=== REQUEST ===\nGET / HTTP/1.1\nHost: example.com\n\n=== RESPONSE ===\nHTTP/1.1 200 OK\n\nhi\n",
  );
});

test("defaultItemFilename derives a safe filename from the URL host", () => {
  assert.equal(defaultItemFilename("https://api.example.com/v1"), "api.example.com-item.http");
  assert.equal(defaultItemFilename("https://api.example.com/v1", "selection.txt"), "api.example.com-selection.txt");
  assert.equal(defaultItemFilename(undefined, "selection.txt"), "selection.txt");
});
