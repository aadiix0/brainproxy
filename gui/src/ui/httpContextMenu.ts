// Shared Burp-style context menu builder for Request and Response message panes (`HttpView`).
// Request panes expose full endpoint + engagement actions; Response panes automatically omit
// request-only actions (active scan, fuzzing, PoC generators, cURL) while retaining triage and
// cross-tool handoffs.

import type { MenuItem } from "./Menu";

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
  onSendToAuthAnalyzer?: () => void;
  onSendToFuzzer?: () => void;
  onSendToAccess?: () => void;
  accessDisabled?: boolean;
  accessHint?: string;
  onAnalyzeJs?: () => void;
  onScan?: () => void;
  scanDisabled?: boolean;
  scanHint?: string;
  onCreateFinding?: () => void;
  onCsrfPoc?: () => void;
  onClickjackingPoc?: () => void;
  onCopyUrl?: () => void;
  onCopyAsCurl?: () => void;
  onAddNote?: () => void;
  highlight?: {
    current: string;
    colors: readonly ContextHighlightColor[];
    onSelect: (colorId: string) => void;
  };
  extraTop?: (MenuItem | "-")[];
}

/** Removes leading, trailing, and consecutive separator entries (`"-"`). */
export function cleanMenuSeparators(items: (MenuItem | "-")[]): (MenuItem | "-")[] {
  const out: (MenuItem | "-")[] = [];
  for (const item of items) {
    if (item === "-") {
      if (out.length === 0 || out[out.length - 1] === "-") continue;
      out.push("-");
    } else {
      out.push(item);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "-") out.pop();
  return out;
}

/** Builds endpoint-level actions to prepend to HttpView's right-click context menu. */
export function buildMessageContextMenu(opts: MessageContextMenuOptions): (MenuItem | "-")[] {
  const items: (MenuItem | "-")[] = [];
  const { isResponse } = opts;

  if (opts.extraTop?.length) {
    items.push(...opts.extraTop);
    items.push("-");
  }

  // Cross-tool "Send to…" actions
  if (opts.onSendToReplay) {
    items.push({ label: "Send to Replay", action: opts.onSendToReplay });
  }
  if (!isResponse && opts.onAnalyzeJs) {
    items.push({ label: "Analyze in JS", action: opts.onAnalyzeJs });
  }
  if (opts.onSendToAuthAnalyzer) {
    items.push({ label: "Send to Auth Analyzer", action: opts.onSendToAuthAnalyzer });
  }
  if (opts.onSendToOrganiser) {
    const sendOrg = opts.onSendToOrganiser;
    items.push({ label: "Send to Organiser", action: () => sendOrg() });
    const customCols = (opts.organiserCollections ?? []).filter((c) => c.id !== "inbox");
    if (customCols.length > 0) {
      items.push({
        label: "Send to Organiser collection",
        children: [
          { label: "Inbox (default)", action: () => sendOrg("inbox") },
          ...customCols.map((c) => ({ label: c.name, action: () => sendOrg(c.id) })),
        ],
      });
    }
  }
  if (!isResponse && opts.onSendToFuzzer) {
    items.push({ label: "Send to Fuzzer", action: opts.onSendToFuzzer });
  }
  if (opts.onCreateFinding) {
    items.push({ label: "Create finding…", action: opts.onCreateFinding });
  }

  items.push("-");

  // Active testing (request-only for scan; access control uses the underlying endpoint)
  if (!isResponse && opts.onScan) {
    items.push({
      label: "Scan this request…",
      action: opts.onScan,
      disabled: opts.scanDisabled,
      hint: opts.scanHint,
    });
  }
  if (opts.onSendToAccess) {
    items.push({
      label: "Test access control…",
      action: opts.onSendToAccess,
      disabled: opts.accessDisabled,
      hint: opts.accessHint,
    });
  }

  // Request-only PoC generators
  if (!isResponse && (opts.onCsrfPoc || opts.onClickjackingPoc)) {
    items.push("-");
    if (opts.onCsrfPoc) {
      items.push({ label: "CSRF proof of concept…", action: opts.onCsrfPoc });
    }
    if (opts.onClickjackingPoc) {
      items.push({ label: "Clickjacking proof of concept…", action: opts.onClickjackingPoc });
    }
  }

  // Endpoint copy & metadata actions
  if (opts.onCopyUrl || (!isResponse && opts.onCopyAsCurl) || opts.onAddNote || opts.highlight) {
    items.push("-");
    if (opts.onCopyUrl) {
      items.push({ label: "Copy URL", action: opts.onCopyUrl });
    }
    if (!isResponse && opts.onCopyAsCurl) {
      items.push({ label: "Copy as cURL", action: opts.onCopyAsCurl });
    }
    if (opts.onAddNote) {
      items.push({ label: "Add note…", action: opts.onAddNote });
    }
    if (opts.highlight) {
      const hl = opts.highlight;
      items.push({
        label: "Highlight",
        children: hl.colors.map((c) => ({
          label: `${hl.current === c.id ? "✓ " : ""}${c.label}`,
          swatch: c.hex || "none",
          action: () => hl.onSelect(c.id),
        })),
      });
    }
  }

  return cleanMenuSeparators(items);
}
