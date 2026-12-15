import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFolderTree,
  buildTabStrip,
  clampDrawerWidth,
  closeOtherKeys,
  closeRightKeys,
  distinctGroups,
  duplicateTabTitle,
  groupColorPalette,
  loadRepeaterLayout,
  moveGroupToFolder,
  moveTabToEndOfFolder,
  moveTabToFolder,
  moveTabToGroup,
  pullTabOutOfGroup,
  REPLAY_INBOX_ID,
  reorderGroupInStrip,
  reorderTabs,
  reorderTabsInStrip,
  saveRepeaterLayout,
  searchTabs,
  summarizeSnapshot,
  tabFolderId,
  tabsInFolder,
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

  it("supports Inbox + custom folders, folder trees, first-to-last drag, ungrouping, and moving tabs/groups across folders", () => {
    const tabs: { key: number; folder?: string; group?: string; color?: string }[] = [
      { key: 1, group: "Auth" },
      { key: 2, group: "Auth" },
      { key: 3 },
      { key: 4, folder: "f-api", group: "Users" },
      { key: 5, folder: "f-api" },
    ];

    // Defaults to inbox when folder is omitted.
    assert.equal(tabFolderId(tabs[0]), REPLAY_INBOX_ID);
    assert.deepEqual(tabsInFolder(tabs, REPLAY_INBOX_ID).map((t) => t.key), [1, 2, 3]);
    assert.deepEqual(tabsInFolder(tabs, "f-api").map((t) => t.key), [4, 5]);

    // Tree inside a folder shows both groups (with member tabs) and standalone tabs.
    const tree = buildFolderTree(tabs, REPLAY_INBOX_ID);
    assert.equal(tree.totalCount, 3);
    assert.equal(tree.groups.length, 1);
    assert.equal(tree.groups[0].name, "Auth");
    assert.deepEqual(tree.groups[0].tabs.map((t) => t.key), [1, 2]);
    assert.deepEqual(tree.ungrouped.map((t) => t.key), [3]);

    // Drag first tab inside group to the end of its folder (ungroups it and moves it to last position).
    const movedLast = moveTabToEndOfFolder(tabs, 1, REPLAY_INBOX_ID);
    assert.deepEqual(
      tabsInFolder(movedLast, REPLAY_INBOX_ID).map((t) => [t.key, t.group]),
      [[2, "Auth"], [3, undefined], [1, undefined]],
    );

    // Drag standalone tab 3 after tab 1 inside group "Auth" -> moves into group at that exact slot.
    const afterSlot = reorderTabsInStrip(tabs, 3, 1, "after");
    assert.deepEqual(
      tabsInFolder(afterSlot, REPLAY_INBOX_ID).map((t) => [t.key, t.group]),
      [[1, "Auth"], [3, "Auth"], [2, "Auth"]],
    );

    // Drag a tab from a group to an ungrouped tab -> ungroups it and places it next to that tab.
    const draggedOut = reorderTabsInStrip(tabs, 1, 3, "after");
    assert.deepEqual(
      tabsInFolder(draggedOut, REPLAY_INBOX_ID).map((t) => [t.key, t.group]),
      [[2, "Auth"], [3, undefined], [1, undefined]],
    );

    // Reorder a whole group in the strip after an ungrouped tab.
    const reorderedGrp = reorderGroupInStrip(tabs, REPLAY_INBOX_ID, "Auth", { tabKey: 3 }, "after");
    assert.deepEqual(
      tabsInFolder(reorderedGrp, REPLAY_INBOX_ID).map((t) => [t.key, t.group]),
      [[3, undefined], [1, "Auth"], [2, "Auth"]],
    );

    // Move a single tab across folders (clearing its group when groupName is null, or placing into a target group).
    const movedTab = moveTabToFolder(tabs, 1, "f-api", null);
    assert.deepEqual(tabsInFolder(movedTab, REPLAY_INBOX_ID).map((t) => t.key), [2, 3]);
    assert.deepEqual(tabsInFolder(movedTab, "f-api").map((t) => [t.key, t.group]), [[4, "Users"], [5, undefined], [1, undefined]]);
    const movedIntoTargetGrp = moveTabToFolder(tabs, 1, "f-api", "Users");
    assert.deepEqual(tabsInFolder(movedIntoTargetGrp, "f-api").map((t) => [t.key, t.group]), [[4, "Users"], [1, "Users"], [5, undefined]]);

    // Move an entire group across folders, keeping its group membership intact.
    const movedGrp = moveGroupToFolder(tabs, "Auth", REPLAY_INBOX_ID, "f-api");
    assert.deepEqual(tabsInFolder(movedGrp, REPLAY_INBOX_ID).map((t) => t.key), [3]);
    assert.deepEqual(
      tabsInFolder(movedGrp, "f-api").map((t) => [t.key, t.group]),
      [[4, "Users"], [5, undefined], [1, "Auth"], [2, "Auth"]],
    );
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

  it("persists tabsExpanded and assigns deterministic non-empty colors to folder groups", () => {
    const store = new Map<string, string>();
    const prev = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    try {
      const defaults = loadRepeaterLayout();
      assert.equal(defaults.tabsExpanded, false);
      assert.equal(defaults.headerCollapsed, false);
      assert.equal(defaults.sidebarOpen, false);

      saveRepeaterLayout({ ...defaults, tabsExpanded: true, headerCollapsed: true, sidebarOpen: true });
      const reloaded = loadRepeaterLayout();
      assert.equal(reloaded.tabsExpanded, true);
      assert.equal(reloaded.headerCollapsed, false);
      assert.equal(reloaded.sidebarOpen, true);
    } finally {
      (globalThis as { localStorage?: Storage }).localStorage = prev;
    }

    const pal = groupColorPalette("all project");
    assert.ok(pal.css.startsWith("#"));
    assert.ok(pal.bg.startsWith("color-mix("));
    assert.deepEqual(groupColorPalette("all project"), pal);
  });

  it("pulls tabs cleanly out of groups and reorders groups past another group's tabs", () => {
    const tabs = [
      { key: 1, group: "Auth" },
      { key: 2, group: "Auth" },
      { key: 3, group: "Billing" },
      { key: 4, group: "Billing" },
    ];
    // Reorder group Auth after a tab belonging to Billing -> lands cleanly after all of Billing.
    const movedGrp = reorderGroupInStrip(tabs, REPLAY_INBOX_ID, "Auth", { tabKey: 3 }, "after");
    assert.deepEqual(movedGrp.map((t) => t.key), [3, 4, 1, 2]);

    // Pull tab 2 out before Auth -> becomes ungrouped at index 0.
    const pulled = pullTabOutOfGroup(tabs, 2, REPLAY_INBOX_ID, "Auth", "before");
    assert.deepEqual(pulled.map((t) => [t.key, t.group ?? null]), [
      [2, null],
      [1, "Auth"],
      [3, "Billing"],
      [4, "Billing"],
    ]);
  });
});
