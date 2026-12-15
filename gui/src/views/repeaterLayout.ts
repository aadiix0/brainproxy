// Pure helpers for Replay tab management (colors, collapsible groups, drag-and-drop reorder,
// search/quick-switch), history snapshot formatting, and persistent pane/sidebar layout state.

export type PaneLayout = "side" | "stack" | "single";
export type DrawerPanel = "inspector" | "notes" | "actions";
export type DrawerDock = "closed" | "tabs" | "stacked";

export interface TabColorDef {
  id: string;
  label: string;
  css: string;
}

export const TAB_COLORS: TabColorDef[] = [
  { id: "", label: "Default", css: "" },
  { id: "red", label: "Red", css: "oklch(0.66 0.20 25)" },
  { id: "orange", label: "Orange", css: "oklch(0.72 0.18 55)" },
  { id: "yellow", label: "Yellow", css: "oklch(0.80 0.16 95)" },
  { id: "green", label: "Green", css: "oklch(0.70 0.16 155)" },
  { id: "blue", label: "Blue", css: "oklch(0.68 0.16 245)" },
  { id: "purple", label: "Purple", css: "oklch(0.68 0.17 300)" },
  { id: "gray", label: "Gray", css: "oklch(0.65 0.02 260)" },
];

export function tabColorCss(color?: string): string {
  if (!color) return "";
  const hit = TAB_COLORS.find((c) => c.id === color);
  return hit ? hit.css : "";
}

export function reorderTabs<T extends { key: number }>(tabs: T[], fromKey: number, toKey: number): T[] {
  if (fromKey === toKey) return tabs;
  const fromIdx = tabs.findIndex((t) => t.key === fromKey);
  const toIdx = tabs.findIndex((t) => t.key === toKey);
  if (fromIdx < 0 || toIdx < 0) return tabs;
  const next = [...tabs];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export const REPLAY_INBOX_ID = "inbox";

export function tabFolderId(t: { folder?: string }): string {
  const f = t.folder?.trim();
  return f || REPLAY_INBOX_ID;
}

export function tabsInFolder<T extends { folder?: string }>(tabs: T[], folderId: string): T[] {
  const want = folderId?.trim() || REPLAY_INBOX_ID;
  return tabs.filter((t) => tabFolderId(t) === want);
}

/** Reorders `tabs` consistently with visual group clustering in the strip, with optional explicit before/after side. */
export function reorderTabsInStrip<T extends { key: number; group?: string; color?: string; folder?: string }>(
  tabs: T[],
  fromKey: number,
  toKey: number,
  side?: "before" | "after",
): T[] {
  if (fromKey === toKey) return tabs;
  const fromTab = tabs.find((t) => t.key === fromKey);
  const toTab = tabs.find((t) => t.key === toKey);
  if (!fromTab || !toTab) return tabs;

  const targetFolder = tabFolderId(toTab);
  // Normalize underlying list to the visual group-clustered order within each folder so splicing lands accurately.
  const visual = flattenStripOrder(tabs);
  const fromIdx = visual.findIndex((t) => t.key === fromKey);
  const toIdx = visual.findIndex((t) => t.key === toKey);
  if (fromIdx < 0 || toIdx < 0) return tabs;

  const targetGroup = toTab.group?.trim() || undefined;
  const updatedMoved: T = {
    ...fromTab,
    group: targetGroup,
    folder: targetFolder === REPLAY_INBOX_ID ? undefined : targetFolder,
  };

  const next = [...visual];
  next.splice(fromIdx, 1);
  const insertIdx = next.findIndex((t) => t.key === toKey);
  const targetPos = side ? (side === "after" ? insertIdx + 1 : insertIdx) : fromIdx < toIdx ? insertIdx + 1 : insertIdx;
  next.splice(Math.max(0, targetPos), 0, updatedMoved);
  return next;
}

/** Moves a tab to the end of its folder (or another folder), optionally ungrouping it (e.g., dragging out of a group). */
export function moveTabToEndOfFolder<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  tabKey: number,
  folderId: string,
  ungroup = true,
): T[] {
  const target = tabs.find((t) => t.key === tabKey);
  if (!target) return tabs;
  const cleanFolder = folderId.trim() || REPLAY_INBOX_ID;
  const updated: T = {
    ...target,
    folder: cleanFolder === REPLAY_INBOX_ID ? undefined : cleanFolder,
    ...(ungroup ? { group: undefined } : {}),
  };
  const without = flattenStripOrder(tabs).filter((t) => t.key !== tabKey);
  return [...without, updated];
}

export function moveTabToGroup<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  tabKey: number,
  groupName: string | undefined,
  folderId?: string,
): T[] {
  const cleanGroup = groupName?.trim() || undefined;
  const target = tabs.find((t) => t.key === tabKey);
  if (!target) return tabs;
  const effectiveFolder = folderId ? (folderId.trim() || REPLAY_INBOX_ID) : tabFolderId(target);
  const updated: T = {
    ...target,
    group: cleanGroup,
    folder: effectiveFolder === REPLAY_INBOX_ID ? undefined : effectiveFolder,
  };
  const without = tabs.filter((t) => t.key !== tabKey);
  if (!cleanGroup) return [...without, updated];
  let lastIdx = -1;
  without.forEach((t, i) => {
    if (t.group?.trim() === cleanGroup && tabFolderId(t) === effectiveFolder) lastIdx = i;
  });
  if (lastIdx >= 0) {
    const next = [...without];
    next.splice(lastIdx + 1, 0, updated);
    return next;
  }
  return [...without, updated];
}

/** Moves a single tab into a folder (and optionally a group inside it). */
export function moveTabToFolder<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  tabKey: number,
  folderId: string,
  groupName?: string | null,
): T[] {
  const target = tabs.find((t) => t.key === tabKey);
  if (!target) return tabs;
  const nextGroup = groupName === undefined ? target.group : groupName?.trim() || undefined;
  return moveTabToGroup(tabs, tabKey, nextGroup, folderId);
}

/** Moves every tab of `groupName` inside `fromFolderId` into `toFolderId` (appended after existing tabs). */
export function moveGroupToFolder<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  groupName: string,
  fromFolderId: string,
  toFolderId: string,
): T[] {
  const cleanGroup = groupName.trim();
  const fromF = fromFolderId.trim() || REPLAY_INBOX_ID;
  const toF = toFolderId.trim() || REPLAY_INBOX_ID;
  if (!cleanGroup || fromF === toF) return tabs;
  const normTo = toF === REPLAY_INBOX_ID ? undefined : toF;
  const moving: T[] = [];
  const rest: T[] = [];
  for (const t of tabs) {
    if (t.group?.trim() === cleanGroup && tabFolderId(t) === fromF) {
      moving.push({ ...t, folder: normTo });
    } else {
      rest.push(t);
    }
  }
  if (moving.length === 0) return tabs;
  return [...rest, ...moving];
}

/** Reorders a whole group cluster in `folderId` before or after `targetKey` or `targetGroup`. */
export function reorderGroupInStrip<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  folderId: string,
  fromGroupName: string,
  target: { tabKey?: number; groupName?: string; toEnd?: boolean },
  side: "before" | "after" = "before",
): T[] {
  const cleanFrom = fromGroupName.trim();
  const fId = folderId.trim() || REPLAY_INBOX_ID;
  if (!cleanFrom) return tabs;
  if (target.groupName && target.groupName.trim() === cleanFrom) return tabs;

  const visual = flattenStripOrder(tabs);
  const moving = visual.filter((t) => tabFolderId(t) === fId && t.group?.trim() === cleanFrom);
  if (moving.length === 0) return tabs;
  const movingKeys = new Set(moving.map((t) => t.key));
  const rest = visual.filter((t) => !movingKeys.has(t.key));

  if (target.toEnd) {
    return [...rest, ...moving];
  }
  let idx = -1;
  if (target.groupName) {
    const tg = target.groupName.trim();
    if (side === "after") {
      rest.forEach((t, i) => {
        if (tabFolderId(t) === fId && t.group?.trim() === tg) idx = i;
      });
      if (idx >= 0) idx += 1;
    } else {
      idx = rest.findIndex((t) => tabFolderId(t) === fId && t.group?.trim() === tg);
    }
  } else if (target.tabKey != null) {
    const targetTab = rest.find((t) => t.key === target.tabKey);
    const targetGroup = targetTab?.group?.trim();
    if (targetGroup) {
      if (side === "after") {
        rest.forEach((t, i) => {
          if (tabFolderId(t) === fId && t.group?.trim() === targetGroup) idx = i;
        });
        if (idx >= 0) idx += 1;
      } else {
        idx = rest.findIndex((t) => tabFolderId(t) === fId && t.group?.trim() === targetGroup);
      }
    } else {
      idx = rest.findIndex((t) => t.key === target.tabKey);
      if (idx >= 0 && side === "after") idx += 1;
    }
  }
  if (idx < 0) return [...rest, ...moving];
  const next = [...rest];
  next.splice(idx, 0, ...moving);
  return next;
}

/** Pulls a tab out of its group and places it as an ungrouped tab directly before (or after) `groupName` in `folderId`. */
export function pullTabOutOfGroup<T extends { key: number; group?: string; folder?: string }>(
  tabs: T[],
  tabKey: number,
  folderId: string,
  groupName: string,
  side: "before" | "after" = "before",
): T[] {
  const target = tabs.find((t) => t.key === tabKey);
  if (!target) return tabs;
  const fId = folderId.trim() || REPLAY_INBOX_ID;
  const gName = groupName.trim();
  const updated: T = {
    ...target,
    group: undefined,
    folder: fId === REPLAY_INBOX_ID ? undefined : fId,
  };
  const rest = flattenStripOrder(tabs).filter((t) => t.key !== tabKey);
  let idx = -1;
  if (side === "after") {
    rest.forEach((t, i) => {
      if (tabFolderId(t) === fId && t.group?.trim() === gName) idx = i;
    });
    if (idx >= 0) idx += 1;
  } else {
    idx = rest.findIndex((t) => tabFolderId(t) === fId && t.group?.trim() === gName);
  }
  if (idx < 0) return [...rest, updated];
  const next = [...rest];
  next.splice(idx, 0, updated);
  return next;
}

export interface FolderTreeGroup<T> {
  name: string;
  colorCss: string;
  bgCss: string;
  tabs: T[];
}

export interface FolderTreeView<T> {
  groups: FolderTreeGroup<T>[];
  ungrouped: T[];
  totalCount: number;
}

/** Builds a tree of groups (with their member tabs) and standalone tabs inside a single folder. */
export function buildFolderTree<T extends { key: number; group?: string; color?: string; folder?: string }>(
  tabs: T[],
  folderId: string,
  emptyGroups: string[] = [],
): FolderTreeView<T> {
  const scoped = tabsInFolder(tabs, folderId);
  const groups: FolderTreeGroup<T>[] = [];
  const emitted = new Set<string>();
  const ungrouped: T[] = [];

  for (const t of scoped) {
    const g = t.group?.trim();
    if (!g) {
      ungrouped.push(t);
      continue;
    }
    if (emitted.has(g)) continue;
    emitted.add(g);
    const members = scoped.filter((x) => x.group?.trim() === g);
    const explicit = members.map((m) => m.color).find(Boolean);
    const pal = groupColorPalette(g, explicit);
    groups.push({ name: g, colorCss: pal.css, bgCss: pal.bg, tabs: members });
  }
  for (const raw of emptyGroups) {
    const g = raw.trim();
    if (!g || emitted.has(g)) continue;
    emitted.add(g);
    const pal = groupColorPalette(g);
    groups.push({ name: g, colorCss: pal.css, bgCss: pal.bg, tabs: [] });
  }
  return { groups, ungrouped, totalCount: scoped.length };
}

function flattenStripOrder<T extends { key: number; group?: string; folder?: string }>(tabs: T[]): T[] {
  const out: T[] = [];
  const emitted = new Set<string>();
  for (const t of tabs) {
    const g = t.group?.trim();
    if (!g) {
      out.push(t);
      continue;
    }
    const key = `${tabFolderId(t)}\0${g}`;
    if (emitted.has(key)) continue;
    emitted.add(key);
    for (const m of tabs) {
      if (m.group?.trim() === g && tabFolderId(m) === tabFolderId(t)) out.push(m);
    }
  }
  return out;
}

export function closeOtherKeys<T extends { key: number }>(tabs: T[], keepKey: number): number[] {
  return tabs.filter((t) => t.key !== keepKey).map((t) => t.key);
}

export function closeRightKeys<T extends { key: number }>(tabs: T[], fromKey: number): number[] {
  const idx = tabs.findIndex((t) => t.key === fromKey);
  if (idx < 0 || idx >= tabs.length - 1) return [];
  return tabs.slice(idx + 1).map((t) => t.key);
}

export function duplicateTabTitle(title: string): string {
  const m = /^(.*) \(copy(?: (\d+))?\)$/.exec(title.trim());
  if (!m) return `${title} (copy)`;
  const n = m[2] ? Number(m[2]) + 1 : 2;
  return `${m[1]} (copy ${n})`;
}

export function searchTabs<T extends { key: number; title: string; target: string; raw: string; group?: string; notes?: string }>(
  tabs: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return tabs;
  return tabs.filter(
    (t) =>
      t.title.toLowerCase().includes(q) ||
      t.target.toLowerCase().includes(q) ||
      (t.group ?? "").toLowerCase().includes(q) ||
      (t.notes ?? "").toLowerCase().includes(q) ||
      t.raw.toLowerCase().includes(q),
  );
}

export function distinctGroups<T extends { group?: string }>(tabs: T[], emptyGroups: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tabs) {
    const g = t.group?.trim();
    if (g && !seen.has(g)) {
      seen.add(g);
      out.push(g);
    }
  }
  for (const eg of emptyGroups) {
    const g = eg.trim();
    if (g && !seen.has(g)) {
      seen.add(g);
      out.push(g);
    }
  }
  return out;
}

export const GROUP_PALETTE = [
  { id: "purple", css: "#7c5cff", bg: "color-mix(in srgb, #7c5cff 30%, var(--panel))" },
  { id: "pink",   css: "#d9468f", bg: "color-mix(in srgb, #d9468f 30%, var(--panel))" },
  { id: "red",    css: "#e11d48", bg: "color-mix(in srgb, #e11d48 30%, var(--panel))" },
  { id: "teal",   css: "#0d9488", bg: "color-mix(in srgb, #0d9488 30%, var(--panel))" },
  { id: "amber",  css: "#d97706", bg: "color-mix(in srgb, #d97706 30%, var(--panel))" },
  { id: "blue",   css: "#3b82f6", bg: "color-mix(in srgb, #3b82f6 30%, var(--panel))" },
  { id: "gray",   css: "#64748b", bg: "color-mix(in srgb, #64748b 28%, var(--panel))" },
];

export function groupColorPalette(groupName: string, explicitColor?: string): { css: string; bg: string } {
  if (explicitColor) {
    const css = tabColorCss(explicitColor) || explicitColor;
    return { css, bg: `color-mix(in srgb, ${css} 30%, var(--panel))` };
  }
  let hash = 0;
  for (let i = 0; i < groupName.length; i++) {
    hash = (hash << 5) - hash + groupName.charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % GROUP_PALETTE.length;
  return GROUP_PALETTE[idx];
}

export type StripEntry<T> =
  | { kind: "group"; name: string; colorCss: string; bgCss: string; keys: number[]; collapsed: boolean }
  | { kind: "tab"; tab: T; inGroup: boolean; groupName?: string; groupColorCss?: string; groupBgCss?: string };

/**
 * Organizes tabs so named groups appear together at their first tab's position under a
 * collapsible group chip, while ungrouped tabs remain in place and empty groups appear at the end.
 */
export function buildTabStrip<T extends { key: number; group?: string; color?: string }>(
  tabs: T[],
  collapsedGroups: Record<string, boolean>,
  emptyGroups: string[] = [],
): StripEntry<T>[] {
  const out: StripEntry<T>[] = [];
  const emittedGroups = new Set<string>();

  for (const t of tabs) {
    const g = t.group?.trim();
    if (!g) {
      out.push({ kind: "tab", tab: t, inGroup: false });
      continue;
    }
    if (emittedGroups.has(g)) continue;
    emittedGroups.add(g);
    const members = tabs.filter((x) => x.group?.trim() === g);
    const collapsed = Boolean(collapsedGroups[g]);
    const explicit = members.map((m) => m.color).find(Boolean);
    const pal = groupColorPalette(g, explicit);
    const colorCss = pal.css;
    const bgCss = pal.bg;
    out.push({
      kind: "group",
      name: g,
      colorCss,
      bgCss,
      keys: members.map((m) => m.key),
      collapsed,
    });
    if (!collapsed) {
      for (const m of members) {
        out.push({
          kind: "tab",
          tab: m,
          inGroup: true,
          groupName: g,
          groupColorCss: colorCss,
          groupBgCss: bgCss,
        });
      }
    }
  }

  for (const rawName of emptyGroups) {
    const g = rawName.trim();
    if (!g || emittedGroups.has(g)) continue;
    emittedGroups.add(g);
    const pal = groupColorPalette(g);
    out.push({
      kind: "group",
      name: g,
      colorCss: pal.css,
      bgCss: pal.bg,
      keys: [],
      collapsed: Boolean(collapsedGroups[g]),
    });
  }

  return out;
}

export interface HistorySnapshotSummary {
  index: number;
  timeText: string;
  method: string;
  path: string;
  statusText: string;
  bytes: number;
  durationMs: number | null;
}

const utf8Enc = new TextEncoder();

function bodyByteCount(body?: { encoding?: string; content?: string; length?: number } | null): number {
  if (!body) return 0;
  if (typeof body.length === "number" && Number.isFinite(body.length)) return body.length;
  if (typeof body.content !== "string") return 0;
  if (body.encoding === "base64") {
    const clean = body.content.replace(/\s+/g, "");
    const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  }
  return utf8Enc.encode(body.content).length;
}

export function summarizeSnapshot(
  index: number,
  entry: {
    timestamp?: number;
    raw: string;
    sent?: string;
    result: {
      duration_ms?: number | null;
      response?: {
        status: number;
        raw_length?: number;
        body?: { encoding?: string; content?: string; length?: number };
      } | null;
    } | null;
    error: string | null;
  },
): HistorySnapshotSummary {
  const line = (entry.sent || entry.raw).split(/\r?\n/, 1)[0] ?? "";
  const parts = line.trim().split(/\s+/);
  const method = parts[0] || "REQ";
  const path = parts[1] || "/";
  const ts = entry.timestamp ? new Date(entry.timestamp) : null;
  const timeText = ts && !Number.isNaN(ts.getTime()) ? ts.toTimeString().slice(0, 8) : `#${index + 1}`;
  const resp = entry.result?.response;
  const statusText = resp ? String(resp.status) : entry.error ? "ERR" : "—";
  const bytes = resp ? (bodyByteCount(resp.body) || (typeof resp.raw_length === "number" ? resp.raw_length : 0)) : 0;
  return {
    index,
    timeText,
    method,
    path,
    statusText,
    bytes,
    durationMs: entry.result?.duration_ms ?? null,
  };
}

export function clampDrawerWidth(w: number): number {
  if (!Number.isFinite(w)) return 360;
  return Math.max(240, Math.min(720, Math.round(w)));
}

const LAYOUT_KEY = "brainproxy.repeater.layout.v1";

export interface RepeaterLayoutPrefs {
  paneLayout: PaneLayout;
  drawerDock: DrawerDock;
  drawerPanel: DrawerPanel;
  drawerWidth: number;
  headerCollapsed: boolean;
  tabsExpanded: boolean;
  sidebarOpen: boolean;
  collapsedGroups: Record<string, boolean>;
  emptyGroups: string[];
}

export const DEFAULT_REPEATER_LAYOUT: RepeaterLayoutPrefs = {
  paneLayout: "side",
  drawerDock: "closed",
  drawerPanel: "inspector",
  drawerWidth: 360,
  headerCollapsed: false,
  tabsExpanded: false,
  sidebarOpen: false,
  collapsedGroups: {},
  emptyGroups: [],
};

export function loadRepeaterLayout(): RepeaterLayoutPrefs {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return DEFAULT_REPEATER_LAYOUT;
    const p = JSON.parse(raw);
    const collapsedGroups: Record<string, boolean> = {};
    if (p.collapsedGroups && typeof p.collapsedGroups === "object" && !Array.isArray(p.collapsedGroups)) {
      for (const [k, v] of Object.entries(p.collapsedGroups)) {
        if (typeof k === "string" && k.trim() && v === true) collapsedGroups[k] = true;
      }
    }
    const emptyGroups: string[] = Array.isArray(p.emptyGroups)
      ? Array.from(new Set((p.emptyGroups as unknown[]).filter((g): g is string => typeof g === "string" && g.trim().length > 0).map((g) => g.trim())))
      : [];
    return {
      paneLayout: p.paneLayout === "stack" || p.paneLayout === "single" ? p.paneLayout : "side",
      drawerDock: p.drawerDock === "tabs" || p.drawerDock === "stacked" ? p.drawerDock : "closed",
      drawerPanel: p.drawerPanel === "notes" || p.drawerPanel === "actions" ? p.drawerPanel : "inspector",
      drawerWidth: typeof p.drawerWidth === "number" ? clampDrawerWidth(p.drawerWidth) : 360,
      headerCollapsed: false,
      tabsExpanded: Boolean(p.tabsExpanded),
      sidebarOpen: Boolean(p.sidebarOpen),
      collapsedGroups,
      emptyGroups,
    };
  } catch {
    return DEFAULT_REPEATER_LAYOUT;
  }
}

export function saveRepeaterLayout(prefs: RepeaterLayoutPrefs): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable */
  }
}
