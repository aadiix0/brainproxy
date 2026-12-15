import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatHttpStatus, httpStatusTone, resolveHttpReason } from "./httpStatus.ts";

describe("httpStatus", () => {
  it("fills missing HTTP/2 reason phrases from standard RFC codes", () => {
    assert.equal(resolveHttpReason(200, ""), "OK");
    assert.equal(resolveHttpReason(401, undefined), "Unauthorized");
    assert.equal(resolveHttpReason(403, "   "), "Forbidden");
    assert.equal(resolveHttpReason(429, null), "Too Many Requests");
    assert.equal(resolveHttpReason(500, ""), "Internal Server Error");
    assert.equal(resolveHttpReason(599, ""), "");
  });

  it("preserves explicit server reason phrases when provided", () => {
    assert.equal(resolveHttpReason(200, "All Good"), "All Good");
    assert.equal(formatHttpStatus(418, "Short and Stout"), "418 Short and Stout");
    assert.equal(formatHttpStatus(200, ""), "200 OK");
    assert.equal(formatHttpStatus(299, ""), "299");
  });

  it("maps status codes to semantic tones", () => {
    assert.equal(httpStatusTone(101), "1xx");
    assert.equal(httpStatusTone(200), "2xx");
    assert.equal(httpStatusTone(204), "2xx");
    assert.equal(httpStatusTone(302), "3xx");
    assert.equal(httpStatusTone(401), "4xx");
    assert.equal(httpStatusTone(404), "4xx");
    assert.equal(httpStatusTone(500), "5xx");
    assert.equal(httpStatusTone(503), "5xx");
    assert.equal(httpStatusTone(0), "other");
  });
});
