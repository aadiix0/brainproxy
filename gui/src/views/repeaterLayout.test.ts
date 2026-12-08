import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTabStrip,
  clampDrawerWidth,
  closeOtherKeys,
  closeRightKeys,
  distinctGroups,
  duplicateTabTitle,
  moveTabToGroup,
  reorderTabs,
  reorderTabsInStrip,
  searchTabs,
  summarizeSnapshot,
} from "./repeaterLayout.ts";

describe("repeaterLayout", () => {
  it("reorders, filters including notes, duplicates, and identifies close-other/close-right keys", () => {
    const tabs = [
      { key: 1, title: "Login", target: "https://a.test", raw: "POST /login HTTP/1.1", group: "Auth", color: "blue", notes: "Check JWT signature" },
      { key: 2, title: "Profile", target: "https://a.test", raw: "GET /me HTTP/1.1", notes: "IDOR candidate on user_id" },
      { key: 3, title: "Admin", target: "https://admin.test", raw: "GET /admin HTTP/1.1", group: "Auth" },
    ];
    assert.deepEqual(reorderTabs(tabs, 3, 1).map((t) => t.key), [3, 1, 2]);
    assert.deepEqual(closeOtherKeys(tabs, 2), [1, 3]);
    assert.deepEqual(closeRightKeys(tabs, 1), [2, 3]);
    assert.equal(duplicateTabTitle("Login"), "Login (copy)");
    assert.equal(duplicateTabTitle("Login (copy)"), "Login (copy 2)");
    assert.deepEqual(searchTabs(tabs, "/admin").map((t) => t.key), [3]);
    assert.deepEqual(searchTabs(tabs, "auth").map((t) => t.key), [1, 3]);
    assert.deepEqual(searchTabs(tabs, "idor").map((t) => t.key), [2]);
    assert.deepEqual(distinctGroups(tabs, ["EmptyGrp"]), ["Auth", "EmptyGrp"]);
  });

  it("groups named tabs under collapsible headers cleanly and supports empty groups & strip-aware dragging", () => {
    const tabs = [
      { key: 1, group: "Auth", color: "red" },
      { key: 2 },
      { key: 3, group: "Auth" },
    ];
    const open = buildTabStrip(tabs, {}, ["Staging"]);
    assert.equal(open.length, 5);
    assert.equal(open[0].kind, "group");
    assert.equal(open[1].kind === "tab" && open[1].tab.key, 1);
    assert.equal(open[2].kind === "tab" && open[2].tab.key, 3);
    assert.equal(open[3].kind === "tab" && open[3].tab.key, 2);
    assert.equal(open[4].kind, "group");
    assert.equal(open[4].kind === "group" && open[4].name, "Staging");
    assert.equal(open[4].kind === "group" && open[4].keys.length, 0);

    const collapsed = buildTabStrip(tabs, { Auth: true });
    assert.equal(collapsed.length, 2);
    assert.equal(collapsed[0].kind, "group");
    assert.equal(collapsed[1].kind === "tab" && collapsed[1].tab.key, 2);

    // Dragging an ungrouped tab (2) from after grouped tab (3) places it right before (3) in group "Auth".
    const draggedIn = reorderTabsInStrip(tabs, 2, 3);
    assert.deepEqual(draggedIn.map((t) => [t.key, t.group]), [[1, "Auth"], [2, "Auth"], [3, "Auth"]]);

    const draggedRight = reorderTabsInStrip(draggedIn, 1, 3);
    assert.deepEqual(draggedRight.map((t) => [t.key, t.group]), [[2, "Auth"], [3, "Auth"], [1, "Auth"]]);

    const movedToNew = moveTabToGroup(tabs, 2, "Auth");
    assert.deepEqual(movedToNew.map((t) => [t.key, t.group]), [[1, "Auth"], [3, "Auth"], [2, "Auth"]]);
  });

  it("summarizes history snapshots accurately for explicit, utf8, base64, and raw_length bodies", () => {
    const sum = summarizeSnapshot(2, {
      timestamp: Date.UTC(2026, 0, 1, 12, 34, 56),
      raw: "POST /api/pay HTTP/1.1\nHost: x\n\n",
      result: { duration_ms: 42, response: { status: 201, body: { length: 128 } } },
      error: null,
    });
    assert.equal(sum.method, "POST");
    assert.equal(sum.path, "/api/pay");
    assert.equal(sum.statusText, "201");
    assert.equal(sum.bytes, 128);
    assert.equal(sum.durationMs, 42);

    const utf8Sum = summarizeSnapshot(0, {
      raw: "GET / HTTP/1.1\n\n",
      result: { duration_ms: 10, response: { status: 200, body: { encoding: "utf8", content: "héllo" } } },
      error: null,
    });
    assert.equal(utf8Sum.bytes, 6);

    const b64Sum = summarizeSnapshot(1, {
      raw: "GET /bin HTTP/1.1\n\n",
      result: { duration_ms: 15, response: { status: 200, body: { encoding: "base64", content: "AQIDBA==" } } },
      error: null,
    });
    assert.equal(b64Sum.bytes, 4);

    assert.equal(clampDrawerWidth(100), 240);
    assert.equal(clampDrawerWidth(999), 720);
  });
});
