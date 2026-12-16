import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  estimateAutoFitWidth,
  normalizeUiPrefs,
  reorderColumnKeys,
  resolveOrderedColumns,
  toggleHiddenKey,
} from "./tablePrefs.ts";

describe("tablePrefs", () => {
  it("reorders columns cleanly before or after target", () => {
    const keys = ["id", "method", "host", "path", "status"];
    assert.deepEqual(reorderColumnKeys(keys, "status", "method", "before"), [
      "id",
      "status",
      "method",
      "host",
      "path",
    ]);
    assert.deepEqual(reorderColumnKeys(keys, "id", "host", "after"), [
      "method",
      "host",
      "id",
      "path",
      "status",
    ]);
  });

  it("resolves saved order, appends newly added columns, and prevents hiding all columns", () => {
    const cols = [{ key: "id" }, { key: "host" }, { key: "path" }, { key: "status" }];
    const r = resolveOrderedColumns(cols, { order: ["path", "id"], hidden: ["host"] });
    assert.deepEqual(
      r.ordered.map((c) => c.key),
      ["path", "id", "host", "status"],
    );
    assert.deepEqual(
      r.visible.map((c) => c.key),
      ["path", "id", "status"],
    );

    const allHidden = resolveOrderedColumns(cols, { hidden: ["id", "host", "path", "status"] });
    assert.equal(allHidden.visible.length, 4);
  });

  it("refuses hiding the last visible column", () => {
    const keys = ["id", "host"];
    assert.deepEqual(toggleHiddenKey(keys, ["host"], "id"), ["host"]);
    assert.deepEqual(toggleHiddenKey(keys, ["host"], "host"), []);
  });

  it("normalizes corrupted JSON safely and estimates auto-fit width within bounds", () => {
    const n = normalizeUiPrefs({
      tables: {
        traffic: {
          order: ["host", 123, "path"],
          widths: { host: 180, bad: -5, huge: 99999 },
          hidden: ["notes"],
          sort: { key: "id", desc: true },
        },
      },
      views: { auth: { viewerBarExpanded: true } },
    });
    assert.deepEqual(n.tables.traffic.order, ["host", "path"]);
    assert.deepEqual(n.tables.traffic.widths, { host: 180 });
    assert.deepEqual(n.tables.traffic.sort, { key: "id", desc: true });
    assert.equal(n.views.auth.viewerBarExpanded, true);

    assert.ok(estimateAutoFitWidth("Host", ["api.lovable.dev"]) > 80);
    assert.equal(estimateAutoFitWidth("Path", ["x".repeat(500)]), 560);
  });
});
