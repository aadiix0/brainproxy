// Shared context menu builder for Request/Response message panes and table rows.
// Renders clean flat action groups separated by dividers (no grey section headers),
// keeping natural submenus (Organiser collections, Diff, Generate PoC, Highlight)
// with right-aligned keyboard shortcuts and clean deduplicated merging.

import { cleanMenuEntries, isMenuSection, type MenuEntry, type MenuItem } from "./menuHelpers.ts";
import { PARAM_MINER_MODES, type ParamMinerMode } from "../views/paramMinerEngine.ts";

export interface ContextCollection {
  id: string;
  name: string;
}

export interface ContextHighlightColor {
  id: string;
  label: string;
  hex?: string;
}

export interface MessageContextMenuOptions {
  isResponse: boolean;
  onSendToReplay?: () => void;
  onSendToOrganiser?: (collectionId?: string) => void;
  organiserCollections?: ContextCollection[];
  onSendToMcp?: (mode: "request" | "response" | "both") => void;
  mcpConnected?: boolean;
  mcpHasResponse?: boolean;
  mcpCount?: number;
  onSendToFuzzer?: () => void;
  onSendToAuthAnalyzer?: () => void;
  onSendToParamMiner?: (mode: ParamMinerMode) => void;
  onSendToAccess?: () => void;
  accessDisabled?: boolean;
  accessHint?: string;
  onSendToCodec?: () => void;
  onSendRequestToDiff?: () => void;
  onSendResponseToDiff?: () => void;
  onAnalyzeJs?: () => void;
  onScan?: () => void;
  scanDisabled?: boolean;
  scanHint?: string;
  onPassiveScan?: () => void;
  onCreateFinding?: () => void;
  onCsrfPoc?: () => void;
  onClickjackingPoc?: () => void;
  onRequestInBrowser?: () => void;
  onOpenResponseInBrowser?: () => void;
  onAddHostToScope?: () => void;
  onExcludeHostFromScope?: () => void;
  onRevealInSiteMap?: () => void;
  onCopyUrl?: () => void;
  onCopyAsCurl?: () => void;
  onSaveItem?: () => void;
  onAddNote?: () => void;
  highlight?: {
    current: string;
    colors: readonly ContextHighlightColor[];
    onSelect: (colorId: string) => void;
  };
  extraAnnotate?: MenuEntry[];
  extraTop?: MenuEntry[];
}

/** Removes leading, trailing, duplicate separators, empty section headers, and empty submenus. */
export function cleanMenuSeparators(items: MenuEntry[]): MenuEntry[] {
  return cleanMenuEntries(items);
}

function mergeSubmenuChildren(
  submenuLabel: string,
  baseChildren: MenuEntry[],
  addChildren: MenuEntry[],
): MenuEntry[] {
  const seen = new Set<string>();
  for (const c of baseChildren) {
    if (c !== "-" && !isMenuSection(c)) seen.add(c.label);
  }
  const filteredAdd: MenuEntry[] = [];
  for (const c of addChildren) {
    if (c === "-") {
      filteredAdd.push(c);
      continue;
    }
    if (isMenuSection(c)) continue;
    if (seen.has(c.label)) continue;
    seen.add(c.label);
    filteredAdd.push(c);
  }
  if (filteredAdd.length === 0) return cleanMenuEntries(baseChildren);
  if (baseChildren.length === 0) return cleanMenuEntries(filteredAdd);
  // Inside "Send to", separate the top destinations from Codec/Diff with a divider.
  // Inside "Copy snippet", keep Copy URL / Copy as cURL directly above Copy headers.
  if (submenuLabel === "Send to") {
    return cleanMenuEntries([...baseChildren, "-", ...filteredAdd]);
  }
  return cleanMenuEntries([...baseChildren, ...filteredAdd]);
}

/**
 * Merges base endpoint context items with editor/pane additions without duplicating
 * labels or inserting redundant separators. Matching cascading submenus (such as
 * "Send to" and "Copy snippet") combine their children in place.
 */
export function mergeCategoryMenus(base: MenuEntry[], additions: MenuEntry[]): MenuEntry[] {
  const result: MenuEntry[] = base.map((entry) =>
    entry !== "-" && !isMenuSection(entry) && entry.children
      ? { ...entry, children: [...entry.children] }
      : entry,
  );

  const submenuIndex = new Map<string, number>();
  const seenLabels = new Set<string>();
  result.forEach((entry, idx) => {
    if (entry === "-" || isMenuSection(entry)) return;
    seenLabels.add(entry.label);
    if (entry.children) submenuIndex.set(entry.label, idx);
  });

  const filteredAdditions: MenuEntry[] = [];
  for (const add of additions) {
    if (add === "-") {
      filteredAdditions.push(add);
      continue;
    }
    if (isMenuSection(add)) continue;
    if (add.children && submenuIndex.has(add.label)) {
      const idx = submenuIndex.get(add.label)!;
      const existing = result[idx] as MenuItem;
      result[idx] = {
        ...existing,
        children: mergeSubmenuChildren(add.label, existing.children ?? [], add.children),
      };
      continue;
    }
    if (seenLabels.has(add.label)) continue;
    seenLabels.add(add.label);
    filteredAdditions.push(add);
  }

  if (result.length === 0) return cleanMenuEntries(filteredAdditions);
  if (filteredAdditions.length === 0) return cleanMenuEntries(result);
  return cleanMenuEntries([...result, "-", ...filteredAdditions]);
}

/** Builds clean context menu groups separated by dividers (no grey section headers). */
export function buildMessageContextMenu(opts: MessageContextMenuOptions): MenuEntry[] {
  const groups: MenuEntry[][] = [];
  const { isResponse } = opts;

  if (opts.extraTop?.length) {
    groups.push([...opts.extraTop]);
  }

  // Send to > cascading submenu (top 4 handoffs, then divider, then Codec & Diff)
  const topSendItems: MenuEntry[] = [];
  if (opts.onSendToReplay) {
    topSendItems.push({ label: "Send to Replay", shortcut: "Ctrl+R", action: opts.onSendToReplay });
  }
  if (opts.onSendToOrganiser) {
    const sendOrg = opts.onSendToOrganiser;
    topSendItems.push({ label: "Send to Organiser", shortcut: "Ctrl+O", action: () => sendOrg() });
    const customCols = (opts.organiserCollections ?? []).filter((c) => c.id !== "inbox");
    if (customCols.length > 0) {
      topSendItems.push({
        label: "Send to Organiser collection",
        children: [
          { label: "Inbox (default)", action: () => sendOrg("inbox") },
          ...customCols.map((c) => ({ label: c.name, action: () => sendOrg(c.id) })),
        ],
      });
    }
  }
  if (opts.onSendToMcp) {
    const sendMcp = opts.onSendToMcp;
    const connected = opts.mcpConnected !== false;
    const hasResp = opts.mcpHasResponse !== false;
    const label = opts.mcpCount && opts.mcpCount > 1 ? `Send to MCP / AI (${opts.mcpCount})` : "Send to MCP / AI";
    if (!connected) {
      topSendItems.push({
        label,
        tag: "MCP",
        disabled: true,
        hint: "MCP server is stopped — start it under Results › MCP",
      });
    } else {
      topSendItems.push({
        label,
        tag: "MCP",
        children: [
          { label: "Request only", action: () => sendMcp("request") },
          {
            label: "Response only",
            disabled: !hasResp,
            hint: hasResp ? undefined : "No response recorded yet",
            action: () => sendMcp("response"),
          },
          { label: "Request + Response", action: () => sendMcp("both") },
        ],
      });
    }
  }
  if (!isResponse && opts.onSendToFuzzer) {
    topSendItems.push({ label: "Send to Fuzzer", shortcut: "Ctrl+I", action: opts.onSendToFuzzer });
  }
  if (opts.onSendToAuthAnalyzer) {
    topSendItems.push({ label: "Send to Auth Analyzer", action: opts.onSendToAuthAnalyzer });
  }
  if (!isResponse && opts.onAnalyzeJs) {
    topSendItems.push({ label: "Analyze in JS Recon", tag: "JS", action: opts.onAnalyzeJs });
  }
  if (!isResponse && opts.onSendToParamMiner) {
    const sendPm = opts.onSendToParamMiner;
    topSendItems.push({
      label: "Param Miner",
      children: PARAM_MINER_MODES.map((mode) => ({
        label: mode,
        action: () => sendPm(mode),
      })),
    });
  }

  const bottomSendItems: MenuEntry[] = [];
  if (opts.onSendToCodec) {
    bottomSendItems.push({ label: "Send message to Codec", action: opts.onSendToCodec });
  }
  if (opts.onSendRequestToDiff || opts.onSendResponseToDiff) {
    if (opts.onSendRequestToDiff && opts.onSendResponseToDiff) {
      bottomSendItems.push({
        label: "Send to Diff",
        children: [
          { label: "Send request to Diff", action: opts.onSendRequestToDiff },
          { label: "Send response to Diff", action: opts.onSendResponseToDiff },
        ],
      });
    } else if (opts.onSendRequestToDiff) {
      bottomSendItems.push({ label: "Send request to Diff", action: opts.onSendRequestToDiff });
    } else if (opts.onSendResponseToDiff) {
      bottomSendItems.push({ label: "Send response to Diff", action: opts.onSendResponseToDiff });
    }
  }

  const sendChildren = cleanMenuEntries([
    ...topSendItems,
    ...(topSendItems.length > 0 && bottomSendItems.length > 0 ? ["-" as const] : []),
    ...bottomSendItems,
  ]);
  if (sendChildren.length > 0) {
    groups.push([{ label: "Send to", children: sendChildren }]);
  }

  // Scanning, access control, findings, and PoCs
  const testItems: MenuEntry[] = [];
  if (!isResponse && opts.onScan) {
    testItems.push({
      label: "Active scan selected message…",
      action: opts.onScan,
      disabled: opts.scanDisabled,
      hint: opts.scanHint,
    });
  }
  if (opts.onPassiveScan) {
    testItems.push({
      label: "Passive scan selected message",
      action: opts.onPassiveScan,
    });
  }
  if (opts.onSendToAccess) {
    testItems.push({
      label: "Test access control…",
      action: opts.onSendToAccess,
      disabled: opts.accessDisabled,
      hint: opts.accessHint,
    });
  }
  if (opts.onCreateFinding) {
    testItems.push({ label: "Create finding…", action: opts.onCreateFinding });
  }
  if (!isResponse && (opts.onCsrfPoc || opts.onClickjackingPoc)) {
    const pocChildren: MenuEntry[] = [];
    if (opts.onCsrfPoc) {
      pocChildren.push({ label: "CSRF proof of concept…", action: opts.onCsrfPoc });
    }
    if (opts.onClickjackingPoc) {
      pocChildren.push({ label: "Clickjacking proof of concept…", action: opts.onClickjackingPoc });
    }
    testItems.push({
      label: "Generate PoC",
      tag: "PoC",
      children: pocChildren,
    });
  }
  if (testItems.length > 0) groups.push(testItems);

  // Browser preview, scope & Site Map
  const browserScopeItems: MenuEntry[] = [];
  if (opts.onRequestInBrowser) {
    browserScopeItems.push({ label: "Request in browser", action: opts.onRequestInBrowser });
  }
  if (opts.onOpenResponseInBrowser) {
    browserScopeItems.push({ label: "Open response in browser", action: opts.onOpenResponseInBrowser });
  }
  if (opts.onAddHostToScope) {
    browserScopeItems.push({ label: "Add host to scope", action: opts.onAddHostToScope });
  }
  if (opts.onExcludeHostFromScope) {
    browserScopeItems.push({ label: "Exclude host from scope", action: opts.onExcludeHostFromScope });
  }
  if (opts.onRevealInSiteMap) {
    browserScopeItems.push({ label: "Reveal in Site Map", action: opts.onRevealInSiteMap });
  }
  if (browserScopeItems.length > 0) groups.push(browserScopeItems);

  // Copy snippet > (Copy URL & Copy as cURL at top) + Save item
  const copySaveItems: MenuEntry[] = [];
  const copySnippetChildren: MenuEntry[] = [];
  if (opts.onCopyUrl) {
    copySnippetChildren.push({ label: "Copy URL", action: opts.onCopyUrl });
  }
  if (!isResponse && opts.onCopyAsCurl) {
    copySnippetChildren.push({ label: "Copy as cURL", action: opts.onCopyAsCurl });
  }
  if (copySnippetChildren.length > 0) {
    copySaveItems.push({ label: "Copy snippet", children: copySnippetChildren });
  }
  if (opts.onSaveItem) {
    copySaveItems.push({ label: "Save item…", action: opts.onSaveItem });
  }
  if (copySaveItems.length > 0) groups.push(copySaveItems);

  // Annotate (Highlight & Note)
  const annotateItems: MenuEntry[] = [];
  if (opts.highlight) {
    const hl = opts.highlight;
    annotateItems.push({
      label: "Highlight",
      children: hl.colors.map((c) => ({
        label: c.label,
        swatch: c.hex || "none",
        selected: hl.current === c.id,
        action: () => hl.onSelect(c.id),
      })),
    });
  }
  if (opts.extraAnnotate?.length) {
    annotateItems.push(...opts.extraAnnotate);
  }
  if (opts.onAddNote) {
    annotateItems.push({ label: "Add note…", action: opts.onAddNote });
  }
  if (annotateItems.length > 0) groups.push(annotateItems);

  const flat: MenuEntry[] = [];
  groups.forEach((group, idx) => {
    if (idx > 0) flat.push("-");
    flat.push(...group);
  });

  return cleanMenuEntries(flat);
}
