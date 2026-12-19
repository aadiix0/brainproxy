import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FindingItem } from "../api";
import {
  appendFeedEvent,
  computeFeedBadge,
  filterFeedEvents,
  filterFeedIssues,
  inferEventSource,
  isIntentionalNoStoreNotice,
  mapHistoryErrorToFeedEvent,
  normalizeConfidence,
  type FeedEvent,
} from "./feedEvents.ts";

function sampleFinding(overrides: Partial<FindingItem> = {}): FindingItem {
  return {
    id: 1,
    alert_ref: "xss-reflected",
    name: "XSS (vulnerable)",
    risk: "high",
    confidence: "high",
    host: "app.example.com",
    method: "POST",
    url: "https://app.example.com/search",
    param: "workspaceId",
    evidence: "reflected payload",
    hits: 1,
    history_id: 12,
    state: "open",
    source: "active",
    ...overrides,
  };
}

describe("feedEvents", () => {
  it("computes unread issue + error counts and highest severity", () => {
    const findings: FindingItem[] = [
      sampleFinding({ id: 1, risk: "low" }),
      sampleFinding({ id: 2, risk: "medium" }),
      sampleFinding({ id: 3, risk: "high", state: "false_positive" }),
    ];
    const events: FeedEvent[] = [
      { id: "e1", time: "2026-12-12T10:00:00.000Z", level: "info", source: "System", title: "Saved", detail: "" },
      { id: "e2", time: "2026-12-12T10:05:00.000Z", level: "error", source: "Proxy", title: "Port busy", detail: "8080 in use" },
    ];

    const summary = computeFeedBadge(findings, events, { seenFindingId: 1, seenEventTime: "2026-12-12T10:01:00.000Z" });
    assert.equal(summary.unreadIssues, 1);
    assert.equal(summary.unreadErrors, 1);
    assert.equal(summary.unreadCount, 2);
    assert.equal(summary.highestSeverity, "high");

    const mediumOnly = computeFeedBadge(findings, [], { seenFindingId: 1, seenEventTime: "" });
    assert.equal(mediumOnly.unreadCount, 1);
    assert.equal(mediumOnly.highestSeverity, "medium");
  });

  it("filters issues by severity, confidence, scope, source, and search text", () => {
    const items = [
      sampleFinding({ id: 1, risk: "high", confidence: "high", host: "api.target.dev", source: "active" }),
      sampleFinding({ id: 2, risk: "low", confidence: "low", host: "cdn.other.com", source: "passive" }),
    ];
    const filtered = filterFeedIssues(items, {
      risks: new Set(["high"]),
      confidences: new Set(["certain"]),
      sources: new Set(["active"]),
      inScopeOnly: true,
      hideClosed: true,
      query: "workspaceId",
      scopePatterns: ["*.target.dev"],
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 1);
  });

  it("deduplicates rapid identical events and filters event log", () => {
    const first: FeedEvent = { id: "a", time: "2026-12-12T10:00:00.000Z", level: "error", source: "Proxy", title: "TLS failed", detail: "bad cert" };
    const dup: FeedEvent = { id: "b", time: "2026-12-12T10:00:01.000Z", level: "error", source: "Proxy", title: "TLS failed", detail: "bad cert" };
    const later: FeedEvent = { id: "c", time: "2026-12-12T10:01:00.000Z", level: "warning", source: "Scanner", title: "Slow target", detail: "timeout" };

    let list = appendFeedEvent([], first);
    list = appendFeedEvent(list, dup);
    assert.equal(list.length, 1);
    list = appendFeedEvent(list, later);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, "c");

    const onlyErrors = filterFeedEvents(list, {
      levels: new Set(["error"]),
      sources: new Set(["Proxy"]),
      query: "tls",
    });
    assert.equal(onlyErrors.length, 1);
    assert.equal(onlyErrors[0].id, "a");
  });

  it("infers event source and normalizes confidence buckets", () => {
    assert.equal(inferEventSource("The proxy didn't start: port 8080 busy"), "Proxy");
    assert.equal(inferEventSource("Active scan failed"), "Scanner");
    assert.equal(normalizeConfidence("high"), "certain");
    assert.equal(normalizeConfidence("low"), "tentative");
    assert.equal(normalizeConfidence("medium"), "firm");
  });

  it("excludes intentional --no-store notices from Event Log traffic errors", () => {
    assert.equal(
      isIntentionalNoStoreNotice("not stored (--no-store): content omitted; query string omitted; response status 200"),
      true,
    );
    assert.equal(
      mapHistoryErrorToFeedEvent({
        id: 17495,
        time: "2026-12-19T00:00:00.000Z",
        method: "GET",
        url: "https://api.example.test/search",
        error: "not stored (--no-store): content omitted; query string omitted; response status 200",
      }),
      null,
    );
    const realErr = mapHistoryErrorToFeedEvent({
      id: 17496,
      time: "2026-12-19T00:00:01.000Z",
      method: "GET",
      url: "https://api.example.test/fail",
      error: "tls handshake failed",
    });
    assert.equal(realErr?.level, "error");
    const scopeWarn = mapHistoryErrorToFeedEvent({
      id: 17497,
      time: "2026-12-19T00:00:02.000Z",
      method: "GET",
      url: "https://other.test/",
      error: "connection refused (out of scope)",
    });
    assert.equal(scopeWarn?.level, "warning");
  });
});
