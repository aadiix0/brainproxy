import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMessageContextMenu,
  cleanMenuSeparators,
  mergeCategoryMenus,
} from "./httpContextMenu.ts";
import { isMenuSection, type MenuEntry, type MenuItem } from "./menuHelpers.ts";

function labelsOf(items: MenuEntry[]): string[] {
  return items
    .filter((item): item is MenuItem => item !== "-" && !isMenuSection(item))
    .map((item) => item.label);
}

function sectionsOf(items: MenuEntry[]): string[] {
  return items.filter(isMenuSection).map((s) => s.section);
}

function findItem(items: MenuEntry[], label: string): MenuItem | undefined {
  return items.find((i): i is MenuItem => i !== "-" && !isMenuSection(i) && i.label === label);
}

test("cleanMenuSeparators removes leading, trailing, and duplicate separators", () => {
  const a: MenuItem = { label: "A", action: () => {} };
  const b: MenuItem = { label: "B", action: () => {} };
  assert.deepEqual(cleanMenuSeparators(["-", "-", a, "-", "-", b, "-"]), [a, "-", b]);
  assert.deepEqual(cleanMenuSeparators(["-", "-"]), []);
});

test("buildMessageContextMenu groups Send to (with divider before Codec/Diff) and Copy snippet with zero grey section headers", () => {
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
    onSendToCodec: noop,
    onSendRequestToDiff: noop,
    onSendResponseToDiff: noop,
    onCreateFinding: noop,
    onScan: noop,
    onPassiveScan: noop,
    onSendToAccess: noop,
    onCsrfPoc: noop,
    onClickjackingPoc: noop,
    onRequestInBrowser: noop,
    onOpenResponseInBrowser: noop,
    onAddHostToScope: noop,
    onExcludeHostFromScope: noop,
    onRevealInSiteMap: noop,
    onCopyUrl: noop,
    onCopyAsCurl: noop,
    onSaveItem: noop,
    onAddNote: noop,
    highlight: {
      current: "turquoise",
      colors: [
        { id: "none", label: "Clear highlight" },
        { id: "turquoise", label: "Turquoise", hex: "#14b8a6" },
      ],
      onSelect: noop,
    },
  });

  // Zero grey section headers.
  assert.deepEqual(sectionsOf(items), []);
  assert.deepEqual(labelsOf(items), [
    "Send to",
    "Active scan selected message…",
    "Passive scan selected message",
    "Test access control…",
    "Create finding…",
    "Generate PoC",
    "Request in browser",
    "Open response in browser",
    "Add host to scope",
    "Exclude host from scope",
    "Reveal in Site Map",
    "Copy snippet",
    "Save item…",
    "Highlight",
    "Add note…",
  ]);

  const sendTo = findItem(items, "Send to");
  assert.ok(sendTo?.children);
  assert.deepEqual(labelsOf(sendTo.children), [
    "Send to Replay",
    "Send to Organiser",
    "Send to Organiser collection",
    "Send to Fuzzer",
    "Send to Auth Analyzer",
    "Analyze in JS Recon",
    "Send message to Codec",
    "Send to Diff",
  ]);
  // Divider separates the top destinations from Codec & Diff
  const dividerIdx = sendTo.children.indexOf("-");
  assert.ok(dividerIdx > 0);
  assert.equal((sendTo.children[dividerIdx + 1] as MenuItem).label, "Send message to Codec");

  assert.equal(findItem(sendTo.children, "Send to Replay")?.shortcut, "Ctrl+R");
  assert.equal(findItem(sendTo.children, "Send to Organiser")?.shortcut, "Ctrl+O");
  assert.equal(findItem(sendTo.children, "Send to Fuzzer")?.shortcut, "Ctrl+I");

  const orgCols = findItem(sendTo.children, "Send to Organiser collection");
  assert.deepEqual(labelsOf(orgCols?.children ?? []), ["Inbox (default)", "IDOR Leads"]);
  const diffSub = findItem(sendTo.children, "Send to Diff");
  assert.deepEqual(labelsOf(diffSub?.children ?? []), ["Send request to Diff", "Send response to Diff"]);

  const copySnippet = findItem(items, "Copy snippet");
  assert.deepEqual(labelsOf(copySnippet?.children ?? []), ["Copy URL", "Copy as cURL"]);

  const poc = findItem(items, "Generate PoC");
  assert.deepEqual(labelsOf(poc?.children ?? []), [
    "CSRF proof of concept…",
    "Clickjacking proof of concept…",
  ]);
  const hl = findItem(items, "Highlight");
  const turq = findItem(hl?.children ?? [], "Turquoise");
  assert.equal(turq?.selected, true);
  assert.notEqual(items[0], "-");
  assert.notEqual(items[items.length - 1], "-");
});

test("buildMessageContextMenu omits request-only actions in Response panes while retaining response and triage actions", () => {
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
    onPassiveScan: noop,
    onSendToAccess: noop,
    onCsrfPoc: noop,
    onClickjackingPoc: noop,
    onOpenResponseInBrowser: noop,
    onCopyUrl: noop,
    onCopyAsCurl: noop,
    onSaveItem: noop,
    onAddNote: noop,
    highlight: {
      current: "none",
      colors: [{ id: "none", label: "Clear highlight" }],
      onSelect: noop,
    },
  });

  assert.deepEqual(sectionsOf(items), []);
  const labels = labelsOf(items);
  assert.deepEqual(labels, [
    "Send to",
    "Passive scan selected message",
    "Test access control…",
    "Create finding…",
    "Open response in browser",
    "Copy snippet",
    "Save item…",
    "Highlight",
    "Add note…",
  ]);
  const sendLabels = labelsOf(findItem(items, "Send to")?.children ?? []);
  assert.deepEqual(sendLabels, ["Send to Replay", "Send to Organiser", "Send to Auth Analyzer"]);
  assert.equal(sendLabels.includes("Send to Fuzzer"), false);
  assert.equal(sendLabels.includes("Analyze in JS Recon"), false);

  const copyLabels = labelsOf(findItem(items, "Copy snippet")?.children ?? []);
  assert.deepEqual(copyLabels, ["Copy URL"]);
  assert.equal(copyLabels.includes("Copy as cURL"), false);

  assert.equal(labels.includes("Active scan selected message…"), false);
  assert.equal(labels.includes("Generate PoC"), false);
});

test("mergeCategoryMenus merges Send to (with divider before Codec/Diff) and Copy snippet (Copy URL & cURL above Copy headers)", () => {
  const noop = () => {};
  const base: MenuEntry[] = [
    {
      label: "Send to",
      children: [
        { label: "Send to Replay", shortcut: "Ctrl+R", action: noop },
        { label: "Send to Organiser", shortcut: "Ctrl+O", action: noop },
        { label: "Send to Fuzzer", shortcut: "Ctrl+I", action: noop },
        { label: "Send to Auth Analyzer", action: noop },
      ],
    },
    "-",
    { label: "Request in browser", action: noop },
    {
      label: "Copy snippet",
      children: [
        { label: "Copy URL", action: noop },
        { label: "Copy as cURL", action: noop },
      ],
    },
    { label: "Save item…", action: noop },
  ];
  const additions: MenuEntry[] = [
    { label: "Request in browser", action: noop },
    { label: "Copy prettified", shortcut: "Ctrl+Alt+C", action: noop },
    {
      label: "Copy snippet",
      children: [
        { label: "Copy URL", action: noop },
        { label: "Copy headers", action: noop },
        { label: "Copy body", action: noop },
        "-",
        { label: "Copy as fetch()", action: noop },
      ],
    },
    { label: "Save item…", action: noop },
    {
      label: "Send to",
      children: [
        { label: "Send message to Codec", action: noop },
        { label: "Send message to Diff", action: noop },
      ],
    },
    "-",
    { label: "Insert OOB Collaborator payload", action: noop },
  ];

  const merged = mergeCategoryMenus(base, additions);
  assert.deepEqual(labelsOf(merged), [
    "Send to",
    "Request in browser",
    "Copy snippet",
    "Save item…",
    "Copy prettified",
    "Insert OOB Collaborator payload",
  ]);

  const sendSub = findItem(merged, "Send to");
  assert.deepEqual(labelsOf(sendSub?.children ?? []), [
    "Send to Replay",
    "Send to Organiser",
    "Send to Fuzzer",
    "Send to Auth Analyzer",
    "Send message to Codec",
    "Send message to Diff",
  ]);
  assert.equal(sendSub?.children?.[4], "-");

  const copySub = findItem(merged, "Copy snippet");
  assert.deepEqual(labelsOf(copySub?.children ?? []), [
    "Copy URL",
    "Copy as cURL",
    "Copy headers",
    "Copy body",
    "Copy as fetch()",
  ]);
});

test("buildMessageContextMenu includes Param Miner cascading submenu with all 16 modes", () => {
  const chosenModes: string[] = [];
  const items = buildMessageContextMenu({
    isResponse: false,
    onSendToReplay: () => {},
    onSendToParamMiner: (mode) => chosenModes.push(mode),
  });

  const sendTo = findItem(items, "Send to");
  assert.ok(sendTo?.children);
  const paramMiner = findItem(sendTo.children, "Param Miner");
  assert.ok(paramMiner?.children);
  assert.equal(paramMiner.children.length, 16);
  assert.equal((paramMiner.children[0] as MenuItem).label, "Guess headers");
  assert.equal((paramMiner.children[1] as MenuItem).label, "Guess query params");

  (paramMiner.children[0] as MenuItem).action?.();
  assert.deepEqual(chosenModes, ["Guess headers"]);
});

test("buildMessageContextMenu exposes Send to MCP / AI with payload options and offline disabled state", () => {
  const sent: string[] = [];
  const onlineItems = buildMessageContextMenu({
    isResponse: false,
    onSendToReplay: () => {},
    mcpConnected: true,
    mcpHasResponse: false,
    mcpCount: 3,
    onSendToMcp: (mode) => sent.push(mode),
  });

  const sendTo = findItem(onlineItems, "Send to");
  assert.ok(sendTo?.children);
  const mcpItem = findItem(sendTo.children, "Send to MCP / AI (3)");
  assert.ok(mcpItem);
  assert.ok(!mcpItem.disabled);
  assert.equal(mcpItem.tag, "MCP");
  assert.deepEqual(labelsOf(mcpItem.children ?? []), [
    "Request only",
    "Response only",
    "Request + Response",
  ]);
  const resOnly = findItem(mcpItem.children ?? [], "Response only");
  assert.equal(resOnly?.disabled, true);
  findItem(mcpItem.children ?? [], "Request only")?.action?.();
  findItem(mcpItem.children ?? [], "Request + Response")?.action?.();
  assert.deepEqual(sent, ["request", "both"]);

  const offlineItems = buildMessageContextMenu({
    isResponse: false,
    onSendToReplay: () => {},
    mcpConnected: false,
    mcpHasResponse: true,
    onSendToMcp: () => {},
  });
  const offlineMcp = findItem(findItem(offlineItems, "Send to")?.children ?? [], "Send to MCP / AI");
  assert.ok(offlineMcp);
  assert.equal(offlineMcp.disabled, true);
  assert.equal(offlineMcp.hint, "MCP server is stopped — start it under Results › MCP");
});

