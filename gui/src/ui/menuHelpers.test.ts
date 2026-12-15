import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanMenuEntries,
  countActionableMenuItems,
  filterMenuEntries,
  inferMenuIcon,
  isDangerLabel,
  type MenuEntry,
} from "./menuHelpers.ts";

describe("menuHelpers", () => {
  it("cleans leading/trailing/duplicate separators and empty sections", () => {
    const raw: MenuEntry[] = [
      "-",
      { section: "Empty section" },
      "-",
      { section: "Send to" },
      { label: "Send to Replay", action: () => {} },
      "-",
      "-",
      { section: "Trailing empty" },
      "-",
    ];
    const cleaned = cleanMenuEntries(raw);
    assert.equal(cleaned.length, 2);
    assert.deepEqual(cleaned[0], { section: "Send to" });
    assert.equal((cleaned[1] as { label: string }).label, "Send to Replay");
  });

  it("prunes empty cascading submenu categories recursively", () => {
    const raw: MenuEntry[] = [
      { label: "Empty group", children: ["-", "-"] },
      { label: "Send to", children: ["-", { label: "Send to Replay", action: () => {} }, "-"] },
    ];
    const cleaned = cleanMenuEntries(raw);
    assert.equal(cleaned.length, 1);
    assert.equal((cleaned[0] as { label: string }).label, "Send to");
    assert.equal((cleaned[0] as { children?: MenuEntry[] }).children?.length, 1);
  });

  it("counts actionable items including nested submenu items", () => {
    const entries: MenuEntry[] = [
      { section: "Send to" },
      { label: "Send to Replay", action: () => {} },
      {
        label: "Copy",
        children: [
          { label: "Copy URL", action: () => {} },
          "-",
          { label: "Copy as cURL", action: () => {} },
        ],
      },
    ];
    assert.equal(countActionableMenuItems(entries), 4);
  });

  it("flattens nested submenu items when searching by query", () => {
    const entries: MenuEntry[] = [
      { section: "Testing & PoC" },
      {
        label: "Generate PoC",
        children: [
          { label: "CSRF PoC", tag: "HTML", action: () => {} },
          { label: "CORS PoC", tag: "JS", action: () => {} },
        ],
      },
      { label: "Send to Replay", action: () => {} },
    ];
    const results = filterMenuEntries(entries, "cors");
    assert.equal(results.length, 1);
    assert.equal(results[0].item.label, "CORS PoC");
    assert.equal(results[0].parentPath, "Generate PoC");
  });

  it("infers bespoke icons and danger styling from labels", () => {
    assert.equal(inferMenuIcon("Send to Replay"), "replay");
    assert.equal(inferMenuIcon("Send to Auth Analyzer"), "auth");
    assert.equal(inferMenuIcon("Copy as cURL"), "curl");
    assert.equal(inferMenuIcon("Generate PoC"), "poc");
    assert.equal(inferMenuIcon("Delete selected"), "delete");
    assert.equal(isDangerLabel("Delete item"), true);
    assert.equal(isDangerLabel("Send to Replay"), false);
  });
});
