// Pure helpers for per-project persisted table column layout (order, widths, visibility, sort)
// and view-level UI preferences stored in `.bpdb` via `project state ui_prefs`.

export interface TableSortPref {
  key: string;
  desc: boolean;
}

export interface TablePref {
  order?: string[];
  widths?: Record<string, number>;
  hidden?: string[];
  sort?: TableSortPref;
}

export interface UiPrefs {
  tables: Record<string, TablePref>;
  views: Record<string, Record<string, unknown>>;
}

export const EMPTY_UI_PREFS: UiPrefs = { tables: {}, views: {} };

/** Sanitizes an arbitrary JSON payload read from `.bpdb` into a valid UiPrefs object. */
export function normalizeUiPrefs(raw: unknown): UiPrefs {
  if (!raw || typeof raw !== "object") return { tables: {}, views: {} };
  const obj = raw as { tables?: unknown; views?: unknown };
  const tables: Record<string, TablePref> = {};
  if (obj.tables && typeof obj.tables === "object") {
    for (const [id, entry] of Object.entries(obj.tables as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const pref: TablePref = {};
      if (Array.isArray(e.order)) {
        pref.order = e.order.filter((k): k is string => typeof k === "string" && k.length > 0);
      }
      if (e.widths && typeof e.widths === "object") {
        const w: Record<string, number> = {};
        for (const [k, v] of Object.entries(e.widths as Record<string, unknown>)) {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 24 && n <= 2400) w[k] = Math.round(n);
        }
        if (Object.keys(w).length > 0) pref.widths = w;
      }
      if (Array.isArray(e.hidden)) {
        pref.hidden = e.hidden.filter((k): k is string => typeof k === "string" && k.length > 0);
      }
      if (e.sort && typeof e.sort === "object") {
        const s = e.sort as { key?: unknown; desc?: unknown };
        if (typeof s.key === "string" && s.key.length > 0) {
          pref.sort = { key: s.key, desc: Boolean(s.desc) };
        }
      }
      tables[id] = pref;
    }
  }
  const views: Record<string, Record<string, unknown>> = {};
  if (obj.views && typeof obj.views === "object") {
    for (const [id, entry] of Object.entries(obj.views as Record<string, unknown>)) {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        views[id] = { ...(entry as Record<string, unknown>) };
      }
    }
  }
  return { tables, views };
}

/**
 * Resolves a column list against saved order and hidden keys.
 * New columns not present in `pref.order` are appended at the end; if every column
 * would be hidden, all columns fall back to visible so the table is never blank.
 */
export function resolveOrderedColumns<C extends { key: string }>(
  columns: readonly C[],
  pref?: TablePref,
): { ordered: C[]; visible: C[]; hiddenSet: Set<string> } {
  const byKey = new Map<string, C>();
  for (const c of columns) byKey.set(c.key, c);

  const ordered: C[] = [];
  const seen = new Set<string>();
  if (pref?.order?.length) {
    for (const key of pref.order) {
      const col = byKey.get(key);
      if (col && !seen.has(key)) {
        ordered.push(col);
        seen.add(key);
      }
    }
  }
  for (const c of columns) {
    if (!seen.has(c.key)) {
      ordered.push(c);
      seen.add(c.key);
    }
  }

  const hiddenSet = new Set<string>(pref?.hidden ?? []);
  const visible = ordered.filter((c) => !hiddenSet.has(c.key));
  if (visible.length === 0 && ordered.length > 0) {
    return { ordered, visible: [...ordered], hiddenSet: new Set() };
  }
  return { ordered, visible, hiddenSet };
}

/** Moves `fromKey` before or after `toKey` inside `keys`. */
export function reorderColumnKeys(
  keys: readonly string[],
  fromKey: string,
  toKey: string,
  place: "before" | "after" = "before",
): string[] {
  if (fromKey === toKey) return [...keys];
  const fromIdx = keys.indexOf(fromKey);
  const toIdx = keys.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return [...keys];
  const next = keys.filter((k) => k !== fromKey);
  const targetIdx = next.indexOf(toKey);
  const insertAt = place === "after" ? targetIdx + 1 : targetIdx;
  next.splice(insertAt, 0, fromKey);
  return next;
}

/** Toggles a column's visibility while preventing hiding the very last visible column. */
export function toggleHiddenKey(
  allKeys: readonly string[],
  hidden: readonly string[],
  key: string,
): string[] {
  const set = new Set(hidden);
  if (set.has(key)) {
    set.delete(key);
    return [...set];
  }
  const currentlyVisible = allKeys.filter((k) => !set.has(k));
  if (currentlyVisible.length <= 1) return [...set];
  set.add(key);
  return [...set];
}

/** Estimates an auto-fit pixel width for a column based on header label and sampled row text. */
export function estimateAutoFitWidth(
  label: string,
  values: readonly (string | number | null | undefined)[],
  minWidth = 44,
  maxWidth = 560,
): number {
  let maxChars = label.length + 3;
  const limit = Math.min(values.length, 250);
  for (let i = 0; i < limit; i++) {
    const v = values[i];
    if (v == null) continue;
    const len = String(v).length;
    if (len > maxChars) maxChars = len;
  }
  return Math.max(minWidth, Math.min(maxWidth, Math.round(maxChars * 7.6 + 24)));
}

/** Builds a stable default table preference key when a caller omits an explicit `id`. */
export function fallbackTableId(keys: readonly string[]): string {
  return `table:${keys.join(",")}`;
}
