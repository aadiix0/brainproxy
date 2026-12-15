// Pure TypeScript types and helpers for the new-gen rounded floating context menu:
// section/separator cleanup, live search across nested submenus, and automatic icon inference
// so every context menu across the app gets crisp, colorful bespoke icons consistently.

export type MenuIconName =
  | "replay"
  | "organiser"
  | "fuzzer"
  | "auth"
  | "access"
  | "diff"
  | "codec"
  | "js"
  | "scan"
  | "crawl"
  | "finding"
  | "poc"
  | "csrf"
  | "clickjack"
  | "copy"
  | "curl"
  | "url"
  | "code"
  | "note"
  | "highlight"
  | "folder"
  | "edit"
  | "delete"
  | "encode"
  | "decode"
  | "hash"
  | "search"
  | "globe"
  | "send"
  | "sparkles"
  | "swap"
  | "check"
  | "plus"
  | "export";

export interface MenuSection {
  section: string;
}

export interface MenuItem {
  label: string;
  action?: () => void;
  disabled?: boolean;
  /** Shown under the label, such as why the item is disabled. */
  hint?: string;
  /** Optional color swatch (CSS color or "none") rendered before the label. */
  swatch?: string;
  /** Optional colorful mini vector icon key; inferred from label if omitted. */
  icon?: MenuIconName;
  /** Optional italic micro-badge rendered inline next to the label (e.g. "JS", "PoC", "BETA"). */
  tag?: string;
  /** Optional right-aligned keyboard shortcut hint (e.g. "Ctrl+R", "Ctrl+Alt+C"). */
  shortcut?: string;
  /** Highlights the row with a frosted-blue tint and crisp blue right checkmark. */
  selected?: boolean;
  /** Renders an iOS-style pill toggle switch on the right; clicking toggles without closing the menu. */
  toggle?: {
    checked: boolean;
    onToggle: () => void;
  };
  /** Highlights destructive actions (e.g. Delete, Clear) with subtle rose tint on hover. */
  danger?: boolean;
  /** Optional submenu items rendered when hovered or clicked. */
  children?: MenuEntry[];
}

export type MenuEntry = MenuItem | MenuSection | "-";

export function isMenuSection(entry: MenuEntry): entry is MenuSection {
  return typeof entry === "object" && entry !== null && "section" in entry;
}

/** Removes leading, trailing, duplicate separators, empty section headers, and empty submenus. */
export function cleanMenuEntries(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of entries) {
    if (entry === "-") {
      if (out.length === 0) continue;
      const prev = out[out.length - 1];
      if (prev === "-" || isMenuSection(prev)) continue;
      out.push("-");
      continue;
    }
    if (isMenuSection(entry)) {
      if (out.length > 0 && isMenuSection(out[out.length - 1])) {
        out.pop();
      }
      out.push(entry);
      continue;
    }
    if (entry.children !== undefined) {
      const cleanedChildren = cleanMenuEntries(entry.children);
      if (cleanedChildren.length === 0 && !entry.action && !entry.toggle) continue;
      out.push({ ...entry, children: cleanedChildren });
      continue;
    }
    out.push(entry);
  }
  while (out.length > 0) {
    const last = out[out.length - 1];
    if (last === "-" || isMenuSection(last)) out.pop();
    else break;
  }
  return out;
}

/** Counts total actionable items (excluding separators and section headers). */
export function countActionableMenuItems(entries: readonly MenuEntry[]): number {
  let count = 0;
  for (const e of entries) {
    if (e === "-" || isMenuSection(e)) continue;
    count++;
    if (e.children?.length) {
      count += countActionableMenuItems(e.children);
    }
  }
  return count;
}

export interface FilteredMenuHit {
  item: MenuItem;
  parentPath?: string;
}

/**
 * Flattens and filters menu entries (including nested submenus) for the live search input.
 * Leaf actions and toggle rows whose label, hint, tag, or parent path match all whitespace-separated
 * query terms are returned in order.
 */
export function filterMenuEntries(entries: readonly MenuEntry[], rawQuery: string): FilteredMenuHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const hits: FilteredMenuHit[] = [];

  const visit = (list: readonly MenuEntry[], parents: string[]) => {
    for (const entry of list) {
      if (entry === "-" || isMenuSection(entry)) continue;
      if (entry.children && entry.children.length > 0) {
        visit(entry.children, [...parents, entry.label]);
        continue;
      }
      const haystack = [entry.label, entry.hint ?? "", entry.tag ?? "", ...parents]
        .join(" ")
        .toLowerCase();
      if (terms.every((t) => haystack.includes(t))) {
        hits.push({
          item: entry,
          parentPath: parents.length > 0 ? parents.join(" › ") : undefined,
        });
      }
    }
  };

  visit(entries, []);
  return hits;
}

/** Infers a colorful bespoke icon for any menu item that doesn't pass `icon` explicitly. */
export function inferMenuIcon(label: string): MenuIconName | null {
  const s = label.toLowerCase().trim();
  if (!s) return null;

  if (s.includes("replay")) return "replay";
  if (s.includes("organiser") || s.includes("collection")) return "organiser";
  if (s.includes("fuzzer") || s.includes("fuzz")) return "fuzzer";
  if (s.includes("auth analyzer")) return "auth";
  if (s.includes("access control") || s.includes("to access")) return "access";
  if (s.includes("diff") || s.includes("comparer")) return "diff";
  if (s.includes("codec") || s.includes("decoder")) return "codec";
  if (s.includes("analyze in js") || s.includes("js recon") || s === "js") return "js";
  if (s.includes("csrf")) return "csrf";
  if (s.includes("clickjack")) return "clickjack";
  if (s.includes("poc") || s.includes("proof of concept")) return "poc";
  if (s.includes("finding") || s.includes("issue")) return "finding";
  if (s.includes("crawl")) return "crawl";
  if (s.includes("scan")) return "scan";
  if (s.includes("curl")) return "curl";
  if (s.includes("fetch(") || s.includes("python") || s.includes("httpie") || s.includes("snippet")) return "code";
  if (s.includes("copy url") || s.includes("request url") || s.includes("paste url")) return "url";
  if (s.includes("copy")) return "copy";
  if (s.includes("highlight") || s.includes("color")) return "highlight";
  if (s.includes("note") || s.includes("comment")) return "note";
  if (s.includes("encode")) return "encode";
  if (s.includes("decode")) return "decode";
  if (s.includes("hash") || s.includes("md5") || s.includes("sha-")) return "hash";
  if (s.includes("search") || s.includes("find")) return "search";
  if (s.includes("change request method") || s.includes("convert body") || s.includes("content-length") || s.includes("swap")) return "swap";
  if (s.includes("delete") || s.includes("remove") || s.includes("clear") || s.includes("close")) return "delete";
  if (s.includes("rename") || s.includes("edit") || s.includes("switch to pretty")) return "edit";
  if (s.includes("folder") || s.includes("group") || s.includes("inbox")) return "folder";
  if (s.includes("open ") || s.includes("browser") || s.includes("scope")) return "globe";
  if (s.includes("export") || s.includes("download") || s.includes("save")) return "export";
  if (s.includes("new ") || s.includes("add ") || s.includes("create ") || s.includes("duplicate")) return "plus";
  if (s.includes("send")) return "send";
  return null;
}

/** Detects destructive action labels for subtle rose hover feedback when `danger` isn't explicit. */
export function isDangerLabel(label: string): boolean {
  const s = label.toLowerCase().trim();
  return s.startsWith("delete") || s.startsWith("remove") || s.startsWith("clear all");
}
