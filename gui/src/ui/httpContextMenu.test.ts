import assert from "node:assert/strict";
import test from "node:test";
import { buildMessageContextMenu, cleanMenuSeparators } from "./httpContextMenu.ts";
import type { MenuItem } from "./Menu.tsx";

function labelsOf(items: (MenuItem | "-")[]): string[] {
  return items.filter((item): item is MenuItem => item !== "-").map((item) => item.label);
}

test("cleanMenuSeparators removes leading, trailing, and duplicate separators", () => {
  const a: MenuItem = { label: "A" };
  const b: MenuItem = { label: "B" };
  assert.deepEqual(cleanMenuSeparators(["-", "-", a, "-", "-", b, "-"]), [a, "-", b]);
  assert.deepEqual(cleanMenuSeparators(["-", "-"]), []);
});

test("buildMessageContextMenu exposes full endpoint actions in Request panes", () => {
  const noop = () => {};
  const items = buildMessageContextMenu({
    isResponse: false,
    onSendToReplay: noop,
    onAnalyzeJs: noop,
    onSendToAuthAnalyzer: noop,
    onSendToOrganiser: noop,
    organiserCollections: [
      { id: "inbox", name: "Inbox" },
      { id: "idor", name: "IDOR Leads" },
    ],
    onSendToFuzzer: noop,
    onCreateFinding: noop,
    onScan: noop,
    onSendToAccess: noop,
    onCsrfPoc: noop,
    onClickjackingPoc: noop,
    onCopyUrl: noop,
    onCopyAsCurl: noop,
    onAddNote: noop,
    highlight: {
      current: "cyan",
      colors: [
        { id: "none", label: "Clear highlight" },
        { id: "cyan", label: "Cyan", hex: "#22d3ee" },
      ],
      onSelect: noop,
    },
  });

  const labels = labelsOf(items);
  assert.deepEqual(labels, [
    "Send to Replay",
    "Analyze in JS",
    "Send to Auth Analyzer",
    "Send to Organiser",
    "Send to Organiser collection",
    "Send to Fuzzer",
    "Create finding…",
    "Scan this request…",
    "Test access control…",
    "CSRF proof of concept…",
    "Clickjacking proof of concept…",
    "Copy URL",
    "Copy as cURL",
    "Add note…",
    "Highlight",
  ]);
  assert.notEqual(items[0], "-");
  assert.notEqual(items[items.length - 1], "-");
});

test("buildMessageContextMenu omits request-only actions in Response panes while retaining triage handoffs", () => {
  const noop = () => {};
  const items = buildMessageContextMenu({
    isResponse: true,
    onSendToReplay: noop,
    onAnalyzeJs: noop,
    onSendToAuthAnalyzer: noop,
    onSendToOrganiser: noop,
    onSendToFuzzer: noop,
    onCreateFinding: noop,
    onScan: noop,
    onSendToAccess: noop,
    onCsrfPoc: noop,
    onClickjackingPoc: noop,
    onCopyUrl: noop,
    onCopyAsCurl: noop,
    onAddNote: noop,
    highlight: {
      current: "none",
      colors: [{ id: "none", label: "Clear highlight" }],
      onSelect: noop,
    },
  });

  const labels = labelsOf(items);
  assert.deepEqual(labels, [
    "Send to Replay",
    "Send to Auth Analyzer",
    "Send to Organiser",
    "Create finding…",
    "Test access control…",
    "Copy URL",
    "Add note…",
    "Highlight",
  ]);
  assert.equal(labels.includes("Send to Fuzzer"), false);
  assert.equal(labels.includes("Scan this request…"), false);
  assert.equal(labels.includes("Analyze in JS"), false);
  assert.equal(labels.includes("CSRF proof of concept…"), false);
  assert.equal(labels.includes("Clickjacking proof of concept…"), false);
  assert.equal(labels.includes("Copy as cURL"), false);
});
