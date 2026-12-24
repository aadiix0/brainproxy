// Organiser workspace: Burp Suite Professional Organizer clone with Collections sidebar,
// filter/search toolbar, color-coded multi-select item table with inline workflow status,
// editable Request / inspectable Response split panes, and collapsible Inspector / Notes drawer.

import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useApp } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import { confirm } from "../ui/Confirm";
import { copyAsCurl } from "../ui/CurlDialog";
import { parseCurl } from "../ui/curl";
import { HttpView, type SelectionInfo } from "../ui/HttpView";
import { buildMessageContextMenu } from "../ui/httpContextMenu.ts";
import {
  buildSaveItemContent,
  defaultItemFilename,
  dispatchFocusSiteMap,
  downloadTextFile,
  openUrlInBrowser,
  runPassiveScan,
  updateHostScope,
} from "../ui/contextTools.ts";
import { Icon } from "../ui/Icons";
import { Menu, useMenu, type MenuItem } from "../ui/Menu";
import { PaneSwitcher } from "../ui/PaneSwitcher";
import { ScopeQuickToggle } from "../ui/ScopeToggle";
import { Split } from "../ui/Split";
import { estimateAutoFitWidth, reorderColumnKeys, resolveOrderedColumns, type TablePref } from "../ui/tablePrefs.ts";
import { draftFromRequest } from "./manualFinding";
import { OrganiserFilterModal } from "./OrganiserFilterModal";
import { RepeaterInspector } from "./RepeaterInspector.tsx";
import { RepeaterNotes } from "./RepeaterNotes.tsx";
import {
  DEFAULT_ORGANISER_COLUMN_WIDTHS,
  DEFAULT_ORGANISER_FILTERS,
  INBOX_COLLECTION_ID,
  ORGANISER_COLORS,
  ORGANISER_COLUMNS_META,
  ORGANISER_STATUSES,
  addOrganiserItem,
  clearOrganiserCollection,
  copyOrganiserItems,
  createOrganiserCollection,
  defaultVisibleColumns,
  deleteOrganiserCollection,
  deleteOrganiserItems,
  filterOrganiserItems,
  formatOrganiserTime,
  isFilterActive,
  loadOrganiserLayout,
  nextOrganiserSelection,
  normalizeOrganiserFilters,
  notesPreview,
  renameOrganiserCollection,
  saveOrganiserLayout,
  sortOrganiserItems,
  statusLabel,
  summarizeFilterSettings,
  updateOrganiserItem,
  updateOrganiserItems,
  type OrganiserCollection,
  type OrganiserColor,
  type OrganiserColumnKey,
  type OrganiserFilterState,
  type OrganiserItem,
  type OrganiserLayoutPrefs,
  type OrganiserSortKey,
  type OrganiserStatus,
} from "./organiser.ts";

const ROW_H = 24;
const BLANK_REQUEST = "GET / HTTP/1.1\nHost: example.com\nUser-Agent: brainproxy\nAccept: */*\n\n";

const statusCodeClass = (s: number | null) =>
  s == null ? "s0" : s >= 500 ? "s5" : s >= 400 ? "s4" : s >= 300 ? "s3" : "s2";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function OrganiserView() {
  const app = useApp();
  const org = app.organiser;

  const [colSearch, setColSearch] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [filters, setFiltersState] = useState<OrganiserFilterState>(() => {
    const saved = app.getViewPref<{ filters?: unknown }>("organiser");
    return saved?.filters ? normalizeOrganiserFilters(saved.filters) : DEFAULT_ORGANISER_FILTERS;
  });
  const [sort, setSortState] = useState<{ key: OrganiserSortKey; desc: boolean }>(() => {
    const saved = app.getTablePref("organiser");
    if (saved?.sort?.key && ORGANISER_COLUMNS_META.some((c) => c.key === saved.sort?.key)) {
      return { key: saved.sort.key as OrganiserSortKey, desc: saved.sort.desc };
    }
    return { key: "id", desc: true };
  });

  const [layout, setLayout] = useState<OrganiserLayoutPrefs>(loadOrganiserLayout);
  const [singlePane, setSinglePane] = useState<"req" | "resp">("req");
  const [dragColId, setDragColId] = useState<OrganiserColumnKey | null>(null);
  const [dropColHint, setDropColHint] = useState<{ id: OrganiserColumnKey; side: "before" | "after" } | null>(null);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [anchorId, setAnchorId] = useState<number | null>(null);

  const [dragItemIds, setDragItemIds] = useState<number[] | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);

  const [showFilterModal, setShowFilterModal] = useState(false);
  const [showHelpPop, setShowHelpPop] = useState(false);
  const [showColSettings, setShowColSettings] = useState(false);
  const [showRailSettings, setShowRailSettings] = useState(false);

  const [collectionDialog, setCollectionDialog] = useState<{ mode: "create" | "rename"; targetId?: string; name: string } | null>(null);
  const [curlDialogOpen, setCurlDialogOpen] = useState(false);
  const [curlDraft, setCurlDraft] = useState("");
  const [curlError, setCurlError] = useState("");

  const [selState, setSelState] = useState<{
    req: SelectionInfo;
    resp: SelectionInfo;
    active: "req" | "resp";
  }>({
    req: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    resp: { text: "", start: 0, end: 0, chars: 0, bytes: 0 },
    active: "req",
  });
  const applyReqSelectionRef = useRef<((replacement: string) => void) | null>(null);

  const helpBtnRef = useRef<HTMLButtonElement>(null);
  const settingsBtnRef = useRef<HTMLButtonElement>(null);
  const railGearBtnRef = useRef<HTMLButtonElement>(null);

  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [tableHeight, setTableHeight] = useState(280);

  const { menu, open: openMenu, close: closeMenu } = useMenu();

  // Sync persisted Organiser filters & sort when project UI preferences load.
  const syncedPrefProjectRef = useRef<string>("");
  useEffect(() => {
    const key = `${app.project}::${app.uiPrefsLoaded}`;
    if (!app.uiPrefsLoaded || syncedPrefProjectRef.current === key) return;
    syncedPrefProjectRef.current = key;
    const savedView = app.getViewPref<{ filters?: unknown }>("organiser");
    if (savedView?.filters) {
      setFiltersState(normalizeOrganiserFilters(savedView.filters));
    } else {
      setFiltersState(DEFAULT_ORGANISER_FILTERS);
    }
    const savedTable = app.getTablePref("organiser");
    if (savedTable?.sort?.key && ORGANISER_COLUMNS_META.some((c) => c.key === savedTable.sort?.key)) {
      setSortState({ key: savedTable.sort.key as OrganiserSortKey, desc: savedTable.sort.desc });
    }
  }, [app.project, app.uiPrefsLoaded]);

  const setFilters = (nextOrUpdater: OrganiserFilterState | ((prev: OrganiserFilterState) => OrganiserFilterState)) => {
    setFiltersState((prev) => {
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      app.setViewPref("organiser", { filters: next });
      return next;
    });
  };

  const setSort = (
    nextOrUpdater:
      | { key: OrganiserSortKey; desc: boolean }
      | ((prev: { key: OrganiserSortKey; desc: boolean }) => { key: OrganiserSortKey; desc: boolean }),
  ) => {
    setSortState((prev) => {
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      app.setTablePref("organiser", { sort: { key: next.key, desc: next.desc } });
      return next;
    });
  };

  const updateLayout = (patch: Partial<OrganiserLayoutPrefs>) => {
    setLayout((prev) => {
      const next = { ...prev, ...patch };
      saveOrganiserLayout(next);
      return next;
    });
  };

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setTableHeight(el.clientHeight || 280);
    const ro = new ResizeObserver(() => setTableHeight(el.clientHeight || 280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeCollection: OrganiserCollection =
    org.collections.find((c) => c.id === org.activeCollectionId) ??
    org.collections[0] ?? {
      id: INBOX_COLLECTION_ID,
      name: "Inbox",
      createdAt: "",
      system: true,
    };

  const collectionCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of org.collections) map.set(c.id, 0);
    for (const item of org.items) {
      map.set(item.collectionId, (map.get(item.collectionId) ?? 0) + 1);
    }
    return map;
  }, [org.collections, org.items]);

  const visibleCollections = useMemo(() => {
    const q = colSearch.trim().toLowerCase();
    if (!q) return org.collections;
    return org.collections.filter((c) => c.name.toLowerCase().includes(q));
  }, [org.collections, colSearch]);

  const filteredItems = useMemo(
    () => filterOrganiserItems(org.items, activeCollection.id, filters, itemSearch, app.isUrlInScope),
    [org.items, activeCollection.id, filters, itemSearch, app.isUrlInScope],
  );

  const sortedItems = useMemo(
    () => sortOrganiserItems(filteredItems, sort.key, sort.desc),
    [filteredItems, sort.key, sort.desc],
  );

  const orderedIds = useMemo(() => sortedItems.map((i) => i.id), [sortedItems]);

  // Keep active selection aligned with visible rows in the active collection.
  useEffect(() => {
    const valid = new Set(orderedIds);
    setSelectedIds((prev) => {
      const kept = prev.filter((id) => valid.has(id));
      if (kept.length > 0) return kept;
      return orderedIds.length > 0 ? [orderedIds[0]] : [];
    });
    setActiveId((prev) => {
      if (prev != null && valid.has(prev)) return prev;
      return orderedIds[0] ?? null;
    });
    setAnchorId((prev) => (prev != null && valid.has(prev) ? prev : orderedIds[0] ?? null));
  }, [orderedIds]);

  const activeItem = useMemo(
    () => (activeId != null ? sortedItems.find((i) => i.id === activeId) ?? org.items.find((i) => i.id === activeId) ?? null : null),
    [activeId, sortedItems, org.items],
  );

  // Scroll newly keyboard-activated row into view.
  const lastRevealedRef = useRef<number | null>(null);
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el || activeId == null) return;
    if (lastRevealedRef.current === activeId) return;
    const idx = sortedItems.findIndex((i) => i.id === activeId);
    if (idx < 0) return;
    lastRevealedRef.current = activeId;
    const top = idx * ROW_H;
    const headH = 26;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H + headH > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top + ROW_H + headH - el.clientHeight);
    }
  }, [activeId, sortedItems]);

  const tablePref: TablePref | undefined = app.getTablePref("organiser");
  const effectiveHiddenIds = useMemo(() => {
    if (tablePref?.hidden) return tablePref.hidden;
    return ORGANISER_COLUMNS_META.filter((c) => layout.visibleColumns[c.key] === false).map((c) => c.key);
  }, [tablePref?.hidden, layout.visibleColumns]);

  const columnDefs = useMemo(
    () =>
      ORGANISER_COLUMNS_META.map((c) => ({
        ...c,
        id: c.key,
        width: DEFAULT_ORGANISER_COLUMN_WIDTHS[c.key],
      })),
    [],
  );

  const resolvedColumns = useMemo(() => {
    const { ordered, hiddenSet } = resolveOrderedColumns(columnDefs, {
      order: tablePref?.order,
      hidden: effectiveHiddenIds,
    });
    const mergedWidths: Record<string, number> = { ...layout.columnWidths, ...(tablePref?.widths ?? {}) };
    return ordered.map((c) => ({
      ...c,
      visible: !hiddenSet.has(c.key),
      width: mergedWidths[c.key] ?? c.width,
    }));
  }, [columnDefs, tablePref?.order, tablePref?.widths, effectiveHiddenIds, layout.columnWidths]);

  const visibleColumns = useMemo(() => resolvedColumns.filter((c) => c.visible), [resolvedColumns]);

  const colWidth = (key: OrganiserColumnKey) =>
    resolvedColumns.find((c) => c.id === key)?.width ?? DEFAULT_ORGANISER_COLUMN_WIDTHS[key];
  const templateCols = visibleColumns.map((c) => `${c.width}px`).join(" ") + " minmax(0, 1fr)";
  const minTableWidth = visibleColumns.reduce((acc, c) => acc + c.width, 0) + 40;

  const firstVisibleIdx = Math.max(0, Math.floor(tableScrollTop / ROW_H) - 8);
  const lastVisibleIdx = Math.min(sortedItems.length, Math.ceil((tableScrollTop + tableHeight) / ROW_H) + 8);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const setActiveCollection = (id: string) => {
    app.setOrganiser((cur) => (cur.activeCollectionId === id ? cur : { ...cur, activeCollectionId: id }));
    setSelectedIds([]);
    setActiveId(null);
    setAnchorId(null);
  };

  const updateItem = (id: number, patch: Partial<OrganiserItem>) => {
    app.setOrganiser((cur) => updateOrganiserItem(cur, id, patch));
  };

  const addBlankRequest = () => {
    let newId = 0;
    app.setOrganiser((cur) => {
      const res = addOrganiserItem(cur, {
        collectionId: activeCollection.id,
        rawRequest: BLANK_REQUEST,
        target: "https://example.com",
        tool: "Organiser",
      });
      newId = res.item.id;
      return res.state;
    });
    if (newId > 0) {
      setSelectedIds([newId]);
      setActiveId(newId);
      setAnchorId(newId);
    }
  };

  const importCurlToOrganiser = () => {
    try {
      const p = parseCurl(curlDraft);
      let newId = 0;
      app.setOrganiser((cur) => {
        const res = addOrganiserItem(cur, {
          collectionId: activeCollection.id,
          rawRequest: p.raw,
          target: p.target,
          binary: p.binary,
          url: p.url,
          tool: "Organiser",
        });
        newId = res.item.id;
        return res.state;
      });
      setCurlDialogOpen(false);
      setCurlDraft("");
      setCurlError("");
      if (newId > 0) {
        setSelectedIds([newId]);
        setActiveId(newId);
        setAnchorId(newId);
      }
      if (p.warnings.length > 0) {
        app.toast(`Added #${newId} (${p.warnings[0]})`, "info");
      } else {
        app.toast(`Added #${newId} from cURL`, "info");
      }
    } catch (e: any) {
      setCurlError(e?.message || "Invalid cURL command");
    }
  };

  const submitCollectionDialog = () => {
    if (!collectionDialog) return;
    const clean = collectionDialog.name.trim();
    if (!clean) return;
    if (collectionDialog.mode === "create") {
      let created: OrganiserCollection | null = null;
      app.setOrganiser((cur) => {
        const res = createOrganiserCollection(cur, clean);
        created = res.collection;
        return res.state;
      });
      if (!created) {
        app.toast(`A collection named "${clean}" already exists.`, "error");
        return;
      }
    } else if (collectionDialog.targetId) {
      const duplicate = org.collections.some(
        (c) => c.id !== collectionDialog.targetId && c.name.toLowerCase() === clean.toLowerCase(),
      );
      if (duplicate) {
        app.toast(`A collection named "${clean}" already exists.`, "error");
        return;
      }
      app.setOrganiser((cur) => renameOrganiserCollection(cur, collectionDialog.targetId!, clean));
    }
    setCollectionDialog(null);
  };

  const handleDeleteItems = (ids: number[]) => {
    if (ids.length === 0) return;
    app.setOrganiser((cur) => deleteOrganiserItems(cur, ids));
    app.toast(`Deleted ${ids.length} item${ids.length === 1 ? "" : "s"}`);
  };

  const handleRowSelect = (row: OrganiserItem, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const next = nextOrganiserSelection(orderedIds, selectedIds, anchorId, row.id, {
      shift: e.shiftKey,
      ctrl: e.ctrlKey || e.metaKey,
    });
    setSelectedIds(next.selectedIds);
    setActiveId(next.activeId);
    setAnchorId(next.anchorId);
  };

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA") return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      if (orderedIds.length > 0) {
        setSelectedIds(orderedIds);
        setActiveId((prev) => prev ?? orderedIds[0]);
      }
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.length > 0) {
      e.preventDefault();
      handleDeleteItems(selectedIds);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 15, PageUp: -15 }[e.key];
    if (step && !e.ctrlKey && !e.metaKey && !e.altKey && sortedItems.length > 0) {
      e.preventDefault();
      const curIdx = activeId != null ? orderedIds.indexOf(activeId) : -1;
      const nextIdx = Math.min(sortedItems.length - 1, Math.max(0, (curIdx < 0 ? 0 : curIdx) + step));
      const targetId = orderedIds[nextIdx];
      if (e.shiftKey && anchorId != null) {
        const next = nextOrganiserSelection(orderedIds, selectedIds, anchorId, targetId, { shift: true });
        setSelectedIds(next.selectedIds);
        setActiveId(next.activeId);
      } else {
        setSelectedIds([targetId]);
        setActiveId(targetId);
        setAnchorId(targetId);
      }
    }
  };

  const persistColWidth = (key: OrganiserColumnKey, nextW: number) => {
    const nextWidths = { ...(tablePref?.widths ?? {}), [key]: nextW };
    app.setTablePref("organiser", { widths: nextWidths });
    setLayout((prev) => {
      const next: OrganiserLayoutPrefs = {
        ...prev,
        columnWidths: { ...prev.columnWidths, [key]: nextW },
      };
      saveOrganiserLayout(next);
      return next;
    });
  };

  const toggleOrganiserColumn = (key: OrganiserColumnKey, visible: boolean) => {
    const curHidden = new Set(effectiveHiddenIds);
    if (visible) curHidden.delete(key);
    else if (visibleColumns.length > 1) curHidden.add(key);
    const nextHidden = [...curHidden];
    app.setTablePref("organiser", { hidden: nextHidden });
    updateLayout({
      visibleColumns: { ...layout.visibleColumns, [key]: !curHidden.has(key) },
    });
  };

  const resetOrganiserColumns = () => {
    app.resetTablePref("organiser");
    updateLayout({
      visibleColumns: defaultVisibleColumns(),
      columnWidths: { ...DEFAULT_ORGANISER_COLUMN_WIDTHS },
    });
  };

  const columnTextValue = (row: OrganiserItem, key: OrganiserColumnKey): string => {
    switch (key) {
      case "id": return String(row.id);
      case "status": return statusLabel(row.status);
      case "tool": return row.tool;
      case "method": return row.method;
      case "host": return row.host;
      case "path": return row.path;
      case "paramCount": return String(row.paramCount);
      case "length": return row.length != null ? String(row.length) : "";
      case "statusCode": return row.statusCode != null ? String(row.statusCode) : "";
      case "createdAt": return formatOrganiserTime(row.createdAt);
      case "query": return row.query;
      case "notes": return notesPreview(row.notes);
    }
  };

  const autoFitOrganiserColumn = (key: OrganiserColumnKey) => {
    const label = ORGANISER_COLUMNS_META.find((c) => c.key === key)?.label ?? key;
    const samples = sortedItems.slice(0, 120).map((r) => columnTextValue(r, key));
    const width = estimateAutoFitWidth(label, samples, 48, 560);
    persistColWidth(key, width);
  };

  const openColumnHeaderMenu = (e: ReactMouseEvent, key: OrganiserColumnKey) => {
    e.preventDefault();
    const items: (MenuItem | "-")[] = [
      {
        label: "Auto-fit column width",
        action: () => autoFitOrganiserColumn(key),
      },
      "-",
      ...resolvedColumns.map((col) => ({
        label: `${col.visible ? "✓ " : "   "}${col.label}`,
        disabled: col.visible && visibleColumns.length <= 1,
        action: () => toggleOrganiserColumn(col.id as OrganiserColumnKey, !col.visible),
      })),
      "-",
      {
        label: "Reset columns (order, widths, visibility)",
        action: resetOrganiserColumns,
      },
    ];
    openMenu(e, items);
  };

  const startColResize = (key: OrganiserColumnKey, startX: number, startW: number) => {
    let lastW = startW;
    const move = (ev: globalThis.MouseEvent) => {
      lastW = Math.max(36, Math.min(900, Math.round(startW + ev.clientX - startX)));
      setLayout((prev) => {
        const next: OrganiserLayoutPrefs = {
          ...prev,
          columnWidths: { ...prev.columnWidths, [key]: lastW },
        };
        return next;
      });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      persistColWidth(key, lastW);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const startDrawerResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = layout.drawerWidth;
    const move = (ev: globalThis.MouseEvent) => {
      const nextW = Math.max(240, Math.min(680, Math.round(startW + (startX - ev.clientX))));
      updateLayout({ drawerWidth: nextW });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const openOrToggleDrawer = (panel: "inspector" | "notes") => {
    if (layout.drawerDock === "closed") {
      updateLayout({ drawerDock: "tabs", drawerPanel: panel });
    } else if (layout.drawerDock === "tabs" && layout.drawerPanel === panel) {
      updateLayout({ drawerDock: "closed" });
    } else {
      updateLayout({ drawerPanel: panel });
    }
  };

  const openCollectionMenu = (e: ReactMouseEvent, col: OrganiserCollection) => {
    e.preventDefault();
    const count = collectionCounts.get(col.id) ?? 0;
    const colItems = org.items.filter((i) => i.collectionId === col.id);
    const items: (MenuItem | "-")[] = [
      {
        label: "New collection…",
        action: () => setCollectionDialog({ mode: "create", name: "" }),
      },
      {
        label: "Rename collection…",
        disabled: col.id === INBOX_COLLECTION_ID,
        hint: col.id === INBOX_COLLECTION_ID ? "Inbox cannot be renamed" : undefined,
        action: () => setCollectionDialog({ mode: "rename", targetId: col.id, name: col.name }),
      },
      "-",
      {
        label: `Copy all URLs (${colItems.length})`,
        disabled: colItems.length === 0,
        action: () => {
          const urls = colItems.map((i) => i.url).filter(Boolean).join("\n");
          navigator.clipboard?.writeText(urls).then(
            () => app.toast(`Copied ${colItems.length} URL${colItems.length === 1 ? "" : "s"}`),
            () => app.toast("Could not copy URLs", "error"),
          );
        },
      },
      {
        label: "Export collection as JSON…",
        disabled: colItems.length === 0,
        action: () => downloadJson(`organiser-${col.id}.json`, { collection: col, items: colItems }),
      },
      "-",
      {
        label: `Clear items (${count})`,
        disabled: count === 0,
        action: async () => {
          const ok = await confirm(
            `Clear "${col.name}"?`,
            `Remove all ${count} saved item${count === 1 ? "" : "s"} from ${col.name}?`,
            "Clear items",
            "Cancel",
          );
          if (ok) app.setOrganiser((cur) => clearOrganiserCollection(cur, col.id));
        },
      },
      {
        label: "Delete collection",
        disabled: col.id === INBOX_COLLECTION_ID,
        hint: col.id === INBOX_COLLECTION_ID ? "Inbox cannot be deleted" : undefined,
        action: async () => {
          const ok = await confirm(
            `Delete collection "${col.name}"?`,
            count > 0
              ? `This deletes "${col.name}" and its ${count} saved item${count === 1 ? "" : "s"}.`
              : `Delete the empty collection "${col.name}"?`,
            "Delete",
            "Cancel",
          );
          if (ok) app.setOrganiser((cur) => deleteOrganiserCollection(cur, col.id));
        },
      },
    ];
    openMenu(e, items);
  };

  const openRowMenu = (e: ReactMouseEvent, row: OrganiserItem) => {
    e.preventDefault();
    const targetsIds = selectedSet.has(row.id) ? selectedIds : [row.id];
    if (!selectedSet.has(row.id)) {
      setSelectedIds([row.id]);
      setActiveId(row.id);
      setAnchorId(row.id);
    }
    const targetItems = sortedItems.filter((i) => targetsIds.includes(i.id));
    const single = targetItems.length === 1 ? targetItems[0] : row;
    const plural = targetsIds.length > 1;
    const otherCollections = org.collections.filter((c) => c.id !== activeCollection.id);

    const items: (MenuItem | "-")[] = [
      {
        label: "Status",
        children: ORGANISER_STATUSES.map((s) => ({
          label: `${s.symbol} ${s.label}`,
          selected: !plural && single.status === s.id,
          action: () => app.setOrganiser((cur) => updateOrganiserItems(cur, targetsIds, { status: s.id })),
        })),
      },
      {
        label: "Highlight",
        children: ORGANISER_COLORS.map((c) => ({
          label: c.label,
          swatch: c.hex || "none",
          selected: !plural && single.color === c.id,
          action: () => app.setOrganiser((cur) => updateOrganiserItems(cur, targetsIds, { color: c.id })),
        })),
      },
      "-",
      {
        label: "Move to collection",
        disabled: otherCollections.length === 0,
        hint: otherCollections.length === 0 ? "Create another collection first" : undefined,
        children: otherCollections.map((c) => ({
          label: c.name,
          action: () => {
            app.setOrganiser((cur) => updateOrganiserItems(cur, targetsIds, { collectionId: c.id }));
            app.toast(`Moved ${targetsIds.length} item${plural ? "s" : ""} to ${c.name}`);
          },
        })),
      },
      {
        label: "Copy to collection",
        children: org.collections.map((c) => ({
          label: c.name,
          action: () => {
            app.setOrganiser((cur) => copyOrganiserItems(cur, targetsIds, c.id));
            app.toast(`Copied ${targetsIds.length} item${plural ? "s" : ""} to ${c.name}`);
          },
        })),
      },
      {
        label: plural ? `Duplicate ${targetsIds.length} items` : "Duplicate item",
        action: () => {
          app.setOrganiser((cur) => copyOrganiserItems(cur, targetsIds, activeCollection.id));
          app.toast(`Duplicated ${targetsIds.length} item${plural ? "s" : ""}`);
        },
      },
      "-",
      {
        label: "Send to",
        children: [
          {
            label: plural ? `Send ${targetItems.length} to Replay` : "Send to Replay",
            shortcut: "Ctrl+R",
            action: () => {
              for (const it of targetItems) {
                app.sendToRepeater({
                  raw: it.rawRequest,
                  target: it.target,
                  binary: it.binary,
                  title: `#${it.id} ${it.path}`.slice(0, 28),
                  notes: it.notes || undefined,
                  color: it.color !== "none" ? it.color : undefined,
                });
              }
            },
          },
          {
            label: "Send to Fuzzer",
            shortcut: "Ctrl+I",
            disabled: plural,
            hint: plural ? "Select a single item to fuzz" : undefined,
            action: () =>
              app.sendToFuzzer({
                raw: single.rawRequest,
                target: single.target,
                binary: single.binary,
              }),
          },
          {
            label: "Send to Auth Analyzer",
            disabled: plural || !single.historyId,
            hint: plural ? "Select a single item" : !single.historyId ? "Item has no recorded history ID" : undefined,
            action: () => {
              if (single.historyId) {
                app.sendToAuthAnalyzer(single.historyId);
              }
            },
          },
          "-",
          {
            label: "Send message to Codec",
            action: () => app.sendToDecoder(single.rawRequest),
          },
          {
            label: "Send to Diff",
            children: [
              {
                label: "Send request to Diff",
                action: () => app.sendToComparer(single.rawRequest),
              },
              ...(single.rawResponse
                ? [
                    {
                      label: "Send response to Diff",
                      action: () => app.sendToComparer(single.rawResponse),
                    } as MenuItem,
                  ]
                : []),
            ],
          },
        ],
      },
      "-",
      {
        label: "Passive scan selected message",
        action: () => void runPassiveScan(app.toast),
      },
      {
        label: "Create finding…",
        disabled: plural,
        action: () =>
          app.newFinding(
            draftFromRequest(single.rawRequest, single.target, single.historyId ?? undefined, single.url),
          ),
      },
      {
        label: "Edit Notes",
        action: () => {
          setActiveId(single.id);
          if (layout.drawerDock === "closed") updateLayout({ drawerDock: "tabs", drawerPanel: "notes" });
          else updateLayout({ drawerPanel: "notes" });
        },
      },
      ...(single.url
        ? [
            "-" as const,
            {
              label: "Request in browser",
              disabled: plural,
              action: () => void openUrlInBrowser(single.url, app.toast),
            } as MenuItem,
            {
              label: "Add host to scope",
              disabled: plural,
              action: () => void updateHostScope(single.url, "include", app.toast),
            } as MenuItem,
            {
              label: "Exclude host from scope",
              disabled: plural,
              action: () => void updateHostScope(single.url, "exclude", app.toast),
            } as MenuItem,
            {
              label: "Reveal in Site Map",
              disabled: plural,
              action: () => {
                app.setTab("target");
                setTimeout(() => dispatchFocusSiteMap({ url: single.url, historyId: single.historyId ?? undefined }), 0);
              },
            } as MenuItem,
          ]
        : []),
      "-",
      {
        label: "Copy snippet",
        children: [
          {
            label: plural ? `Copy URLs (${targetItems.length})` : "Copy URL",
            action: () => {
              const text = targetItems.map((i) => i.url).filter(Boolean).join("\n");
              navigator.clipboard?.writeText(text).then(
                () => app.toast(plural ? `Copied ${targetItems.length} URLs` : "URL copied"),
                () => app.toast("Could not copy URL", "error"),
              );
            },
          },
          {
            label: "Copy as cURL",
            disabled: plural,
            action: () => copyAsCurl(single.rawRequest, single.target, single.binary, app.toast),
          },
        ],
      },
      {
        label: "Save item…",
        disabled: plural,
        action: () => {
          const fname = defaultItemFilename(single.url || single.target, `organiser-${single.id}.http`);
          downloadTextFile(fname, buildSaveItemContent(single.rawRequest, single.rawResponse));
          app.toast(`Saved ${fname}`);
        },
      },
      "-",
      {
        label: plural ? `Delete ${targetsIds.length} items` : "Delete item",
        action: () => handleDeleteItems(targetsIds),
      },
    ];
    openMenu(e, items);
  };

  const filterSummary = summarizeFilterSettings(filters);
  const filtersActive = isFilterActive(filters);

  const paneSwitcher = (
    <PaneSwitcher
      layout={layout.paneLayout}
      onChange={(next) => updateLayout({ paneLayout: next })}
      singlePane={singlePane}
      onFlipSingle={() => setSinglePane((p) => (p === "req" ? "resp" : "req"))}
    />
  );

  const organiserMsgContext = (isResponse: boolean) => {
    if (!activeItem) return [];
    return buildMessageContextMenu({
      isResponse,
      mcpConnected: app.mcpConnected,
      mcpHasResponse: Boolean(activeItem.rawResponse),
      onSendToMcp: (mode) =>
        app.sendToMcp({
          sourceView: "Organiser",
          payloadMode: mode,
          method: activeItem.method,
          url: activeItem.url,
          statusCode: activeItem.statusCode ?? null,
          rawRequest: activeItem.rawRequest,
          rawResponse: activeItem.rawResponse,
          targetOrigin: activeItem.target,
          historyId: activeItem.historyId ?? null,
          note: activeItem.notes || undefined,
        }),
      onSendToReplay: () =>
        app.sendToRepeater({
          raw: activeItem.rawRequest,
          binary: activeItem.binary,
          target: activeItem.target,
          title: `#${activeItem.id} ${activeItem.path}`.slice(0, 28),
          notes: activeItem.notes || undefined,
          color: activeItem.color !== "none" ? activeItem.color : undefined,
        }),
      onSendToAuthAnalyzer:
        activeItem.historyId != null ? () => app.sendToAuthAnalyzer(activeItem.historyId!) : undefined,
      onSendToFuzzer: () =>
        app.sendToFuzzer({
          raw: activeItem.rawRequest,
          binary: activeItem.binary,
          target: activeItem.target,
        }),
      onSendToParamMiner: (mode) =>
        app.sendToParamMiner(mode, {
          raw: activeItem.rawRequest,
          binary: activeItem.binary,
          target: activeItem.url || activeItem.target,
        }),
      onSendToAccess:
        activeItem.historyId != null
          ? () => app.sendToAccess([{ id: activeItem.historyId!, method: activeItem.method, url: activeItem.url }])
          : undefined,
      onPassiveScan: () => void runPassiveScan(app.toast),
      onCreateFinding: () =>
        app.newFinding({
          url: activeItem.url,
          method: activeItem.method,
          history: activeItem.historyId != null ? [activeItem.historyId] : [],
        }),
      onRequestInBrowser: activeItem.url ? () => void openUrlInBrowser(activeItem.url, app.toast) : undefined,
      onAddHostToScope: activeItem.url ? () => void updateHostScope(activeItem.url, "include", app.toast) : undefined,
      onExcludeHostFromScope: activeItem.url ? () => void updateHostScope(activeItem.url, "exclude", app.toast) : undefined,
      onRevealInSiteMap: activeItem.url
        ? () => {
            app.setTab("target");
            setTimeout(() => dispatchFocusSiteMap({ url: activeItem.url, historyId: activeItem.historyId ?? undefined }), 0);
          }
        : undefined,
      onCopyUrl: () => navigator.clipboard?.writeText(activeItem.url).then(() => app.toast("URL copied")),
      onCopyAsCurl: () => copyAsCurl(activeItem.rawRequest, activeItem.target, activeItem.binary, app.toast),
      onSaveItem: () => {
        const fname = defaultItemFilename(activeItem.url, `organiser-${activeItem.id}.http`);
        downloadTextFile(fname, buildSaveItemContent(activeItem.rawRequest, activeItem.rawResponse));
        app.toast(`Saved ${fname}`);
      },
      highlight: {
        current: activeItem.color,
        colors: ORGANISER_COLORS,
        onSelect: (cid) => updateItem(activeItem.id, { color: cid as OrganiserColor }),
      },
    });
  };

  const requestPane = activeItem ? (
    <HttpView
      title="Request"
      value={activeItem.rawRequest}
      onChange={(nextRaw) => updateItem(activeItem.id, { rawRequest: nextRaw })}
      binary={activeItem.binary}
      target={activeItem.target}
      onTargetFromUrl={(nextTarget) => updateItem(activeItem.id, { target: nextTarget })}
      onSendToDecoder={app.sendToDecoder}
      onSendToComparer={app.sendToComparer}
      contextMenu={() => organiserMsgContext(false)}
      allowRequestTools={true}
      onToast={app.toast}
      onSelectionChange={(info) =>
        setSelState((s) => ({
          ...s,
          req: info,
          ...(info.chars > 0 ? { active: "req" } : s.resp.chars > 0 ? { active: "resp" } : { active: "req" }),
        }))
      }
      applySelectionRef={applyReqSelectionRef}
      headerExtra={layout.paneLayout === "single" ? paneSwitcher : undefined}
    />
  ) : null;

  const responsePane = activeItem ? (
    <HttpView
      title="Response"
      isResponse
      value={activeItem.rawResponse}
      binary={activeItem.binary}
      placeholder="No response recorded for this item."
      onSendToDecoder={app.sendToDecoder}
      onSendToComparer={app.sendToComparer}
      contextMenu={() => organiserMsgContext(true)}
      allowRequestTools={false}
      onToast={app.toast}
      onSelectionChange={(info) =>
        setSelState((s) => ({
          ...s,
          resp: info,
          ...(info.chars > 0 ? { active: "resp" } : s.req.chars > 0 ? { active: "req" } : { active: "resp" }),
        }))
      }
      headerExtra={paneSwitcher}
    />
  ) : null;

  const toggleDock = () => updateLayout({ drawerDock: layout.drawerDock === "stacked" ? "tabs" : "stacked" });
  const closeDrawer = () => updateLayout({ drawerDock: "closed" });

  return (
    <div className="col fill organiser-root">
      <Split id="organiser-cols" dir="row" initial={0.17} hideFirst={layout.sidebarCollapsed}>
        {/* Left: Collections Sidebar */}
        <aside className="org-sidebar" aria-label="Organiser Collections">
          <div className="org-sidebar-head">
            <span className="org-sidebar-title">Collections</span>
            <button
              type="button"
              className="btn small"
              onClick={() => setCollectionDialog({ mode: "create", name: "" })}
            >
              + New
            </button>
          </div>
          <div className="org-col-search-wrap">
            <span className="org-search-icon" aria-hidden>⌕</span>
            <input
              className="input org-col-search"
              placeholder="Search"
              aria-label="Search collections"
              value={colSearch}
              onChange={(e) => setColSearch(e.target.value)}
            />
            {colSearch && (
              <button
                type="button"
                className="icon-btn tiny org-search-clear"
                onClick={() => setColSearch("")}
                aria-label="Clear collection search"
              >
                ×
              </button>
            )}
          </div>
          <div className="org-col-list" role="listbox" aria-label="Collections list">
            {visibleCollections.length === 0 ? (
              <div className="muted small org-col-empty">No matching collections</div>
            ) : (
              visibleCollections.map((c) => {
                const isSelected = c.id === activeCollection.id;
                const count = collectionCounts.get(c.id) ?? 0;
                const isInbox = c.id === INBOX_COLLECTION_ID;
                const hasCustomAfterInbox =
                  isInbox && visibleCollections.some((other) => other.id !== INBOX_COLLECTION_ID);
                return (
                  <div key={c.id} className="org-col-entry">
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`org-col-item${isSelected ? " active" : ""}${dragOverColId === c.id ? " drag-over" : ""}`}
                      onClick={() => setActiveCollection(c.id)}
                      onContextMenu={(e) => openCollectionMenu(e, c)}
                      onDragOver={(e) => {
                        if (!dragItemIds?.length) return;
                        e.preventDefault();
                        if (dragOverColId !== c.id) setDragOverColId(c.id);
                      }}
                      onDragLeave={() => setDragOverColId((cur) => (cur === c.id ? null : cur))}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragItemIds?.length && c.id !== activeCollection.id) {
                          const moved = dragItemIds.length;
                          app.setOrganiser((cur) => updateOrganiserItems(cur, dragItemIds, { collectionId: c.id }));
                          app.toast(`Moved ${moved} item${moved === 1 ? "" : "s"} to ${c.name}`);
                        }
                        setDragItemIds(null);
                        setDragOverColId(null);
                      }}
                    >
                      <span className="org-col-icon" aria-hidden>
                        {isInbox ? (
                          <Icon name="organiser" size={14} />
                        ) : (
                          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
                            <path d="M1.5 3.5h4.2l1.3 1.5H14.5v7.5h-13z" />
                          </svg>
                        )}
                      </span>
                      <span className="org-col-name">{c.name}</span>
                      {count > 0 && <span className="org-col-count">{count}</span>}
                    </button>
                    {hasCustomAfterInbox && <div className="sidebar-inbox-sep" role="separator" />}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: Unified single-row collection header + Top Table / Bottom Request-Response-Notes */}
        <div className="col fill org-main">
          <div className="org-collection-header">
            <button
              type="button"
              className={`icon-btn tiny org-collapse-btn${layout.sidebarCollapsed ? " active-accent" : ""}`}
              onClick={() => updateLayout({ sidebarCollapsed: !layout.sidebarCollapsed })}
              title={layout.sidebarCollapsed ? "Expand Collections sidebar" : "Collapse Collections sidebar"}
              aria-label={layout.sidebarCollapsed ? "Expand Collections sidebar" : "Collapse Collections sidebar"}
              aria-expanded={!layout.sidebarCollapsed}
            >
              <Icon name={layout.sidebarCollapsed ? "expand" : "collapse"} size={14} />
            </button>

            <span className="org-col-header-icon" aria-hidden>
              {activeCollection.id === INBOX_COLLECTION_ID ? (
                <Icon name="organiser" size={15} />
              ) : (
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M1.5 3.5h4.2l1.3 1.5H14.5v7.5h-13z" />
                </svg>
              )}
            </span>
            <h2 className="org-collection-title">{activeCollection.name}</h2>
            <span className="muted small org-collection-meta">
              {sortedItems.length}
              {sortedItems.length !== (collectionCounts.get(activeCollection.id) ?? 0)
                ? `/${collectionCounts.get(activeCollection.id) ?? 0}`
                : ""}
            </span>

            <div className="popover-anchor org-filter-anchor">
              <button
                type="button"
                className={`org-filter-pill${filtersActive ? " active" : ""}`}
                onClick={() => setShowFilterModal(true)}
                aria-haspopup="dialog"
                title="Open Organiser filter modal (request type, MIME, status code, tool, search, extension, annotation, status & sort)"
              >
                <svg className="org-funnel-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
                  <path d="M2 3h12l-4.5 5.3V13l-3-1.4V8.3z" />
                </svg>
                <span className="org-filter-label">Filter:</span>
                <span className="org-filter-summary">{filterSummary}</span>
              </button>
              {filtersActive && (
                <button
                  type="button"
                  className="icon-btn tiny org-filter-reset-inline"
                  onClick={() => setFilters(DEFAULT_ORGANISER_FILTERS)}
                  title="Reset filters"
                  aria-label="Reset filters"
                >
                  ×
                </button>
              )}
            </div>

            <ScopeQuickToggle
              active={filters.onlyInScope}
              onToggle={() => setFilters((f) => ({ ...f, onlyInScope: !f.onlyInScope }))}
            />

            <div className="org-filter-right">
              <div className="org-item-search-wrap">
                <input
                  className="input org-item-search"
                  placeholder="Search"
                  aria-label="Search items"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                />
                {itemSearch ? (
                  <button
                    type="button"
                    className="icon-btn tiny org-search-clear-right"
                    onClick={() => setItemSearch("")}
                    aria-label="Clear search"
                  >
                    ×
                  </button>
                ) : (
                  <span className="org-search-icon-right" aria-hidden>⌕</span>
                )}
              </div>

              <button type="button" className="btn small" onClick={addBlankRequest} title="Add a blank manual request to this collection">
                + New request
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setCurlDraft("");
                  setCurlError("");
                  setCurlDialogOpen(true);
                }}
                title="Paste a cURL command directly into this collection"
              >
                Paste cURL…
              </button>

              <div className="popover-anchor">
                <button
                  ref={helpBtnRef}
                  type="button"
                  className={`icon-btn tiny${showHelpPop ? " active-accent" : ""}`}
                  onClick={() => setShowHelpPop((v) => !v)}
                  title="Organiser help"
                  aria-label="Organiser help"
                >
                  ?
                </button>
                <AnchoredPopover
                  open={showHelpPop}
                  anchorRef={helpBtnRef}
                  onClose={() => setShowHelpPop(false)}
                  align="right"
                  className="help-popover"
                  role="dialog"
                  ariaLabel="Organiser help"
                >
                  <div className="popover-head">
                    <span>Organiser Guide</span>
                    <button type="button" className="icon-btn tiny" onClick={() => setShowHelpPop(false)} aria-label="Close">×</button>
                  </div>
                  <div className="popover-section small muted">
                    <div>Use Organiser to store, triage, annotate, and group interesting HTTP messages for deeper manual investigation.</div>
                    <div><strong>Click / Shift+Click / ⌘/Ctrl+Click</strong> — Select single, range, or multiple rows.</div>
                    <div><strong>Drag rows onto Collections</strong> — Move selected items between Inbox and custom folders.</div>
                    <div><strong>Right-click row</strong> — Set workflow status, highlight colour, move/copy collection, or send to Replay/Fuzzer/Diff/Findings.</div>
                    <div><strong>Delete / Backspace</strong> — Remove selected items.</div>
                  </div>
                </AnchoredPopover>
              </div>

              <div className="popover-anchor">
                <button
                  ref={settingsBtnRef}
                  type="button"
                  className={`icon-btn tiny${showColSettings ? " active-accent" : ""}`}
                  onClick={() => setShowColSettings((v) => !v)}
                  title="Table columns & collection settings"
                  aria-label="Organiser table settings"
                >
                  ⚙
                </button>
                <AnchoredPopover
                  open={showColSettings}
                  anchorRef={settingsBtnRef}
                  onClose={() => setShowColSettings(false)}
                  align="right"
                  className="org-cols-popover"
                  role="dialog"
                  ariaLabel="Organiser table settings"
                >
                  <div className="popover-head">
                    <span>Visible Columns</span>
                    <button type="button" className="icon-btn tiny" onClick={() => setShowColSettings(false)} aria-label="Close">×</button>
                  </div>
                  <div className="popover-section org-cols-list">
                    {resolvedColumns.map((col) => (
                      <label key={col.id} className="check popover-check">
                        <input
                          type="checkbox"
                          checked={col.visible}
                          disabled={col.visible && visibleColumns.length <= 1}
                          onChange={(e) => toggleOrganiserColumn(col.id as OrganiserColumnKey, e.target.checked)}
                        />
                        <span>{col.label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="org-popover-foot">
                    <button
                      type="button"
                      className="btn small"
                      onClick={resetOrganiserColumns}
                    >
                      Reset columns
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={sortedItems.length === 0}
                      onClick={() => {
                        setShowColSettings(false);
                        downloadJson(`organiser-${activeCollection.id}.json`, {
                          collection: activeCollection,
                          items: sortedItems,
                        });
                      }}
                    >
                      Export JSON
                    </button>
                  </div>
                </AnchoredPopover>
              </div>

              <button
                type="button"
                className={`icon-btn tiny org-collapse-btn${layout.tableCollapsed ? " active-accent" : ""}`}
                onClick={() => updateLayout({ tableCollapsed: !layout.tableCollapsed })}
                title={layout.tableCollapsed ? "Expand endpoint items table" : "Collapse endpoint items table to maximize request/response view"}
                aria-label={layout.tableCollapsed ? "Expand endpoint items table" : "Collapse endpoint items table"}
                aria-expanded={!layout.tableCollapsed}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {layout.tableCollapsed ? (
                    <path d="M4 6l4 4 4-4" />
                  ) : (
                    <path d="M4 10l4-4 4 4" />
                  )}
                </svg>
              </button>
            </div>
          </div>

          {/* Main vertical split: Top table / Bottom request-response + Notes/Inspector */}
          <Split id="organiser-main" dir="col" initial={0.44} hideFirst={layout.tableCollapsed}>
            {/* Top: Organiser Table */}
            <div
              className="table org-table"
              tabIndex={0}
              onKeyDown={handleTableKeyDown}
              aria-label="Organiser items table"
            >
              <div
                className="org-table-scroll"
                ref={tableScrollRef}
                onScroll={(e) => setTableScrollTop(e.currentTarget.scrollTop)}
              >
                <div
                  className="table-head org-table-head"
                  style={{ gridTemplateColumns: templateCols, minWidth: `${minTableWidth}px` }}
                >
                  {visibleColumns.map((col) => {
                    const key = col.id as OrganiserColumnKey;
                    const align = key === "id" || key === "paramCount" || key === "length" || key === "statusCode" ? "right" : "";
                    const isSorted = sort.key === key;
                    const isDragging = dragColId === key;
                    const dropClass =
                      dropColHint?.id === key
                        ? dropColHint.side === "before"
                          ? " drop-before"
                          : " drop-after"
                        : "";
                    return (
                      <div
                        key={key}
                        draggable
                        onDragStart={(e) => {
                          setDragColId(key);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", key);
                        }}
                        onDragOver={(e) => {
                          if (!dragColId || dragColId === key) return;
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          const side: "before" | "after" = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                          if (dropColHint?.id !== key || dropColHint.side !== side) {
                            setDropColHint({ id: key, side });
                          }
                        }}
                        onDragLeave={() => {
                          setDropColHint((cur) => (cur?.id === key ? null : cur));
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragColId && dragColId !== key && dropColHint) {
                            const currentOrder = resolvedColumns.map((c) => c.id);
                            const nextOrder = reorderColumnKeys(currentOrder, dragColId, key, dropColHint.side);
                            app.setTablePref("organiser", { order: nextOrder });
                          }
                          setDragColId(null);
                          setDropColHint(null);
                        }}
                        onDragEnd={() => {
                          setDragColId(null);
                          setDropColHint(null);
                        }}
                        onContextMenu={(e) => openColumnHeaderMenu(e, key)}
                        className={`th ${align} ${isSorted ? "sorted" : ""}${isDragging ? " dragging" : ""}${dropClass}`}
                        title="Click to sort · Drag to reorder · Double-click divider to auto-fit · Right-click for columns"
                        onClick={() =>
                          setSort((s) => ({
                            key,
                            desc: s.key === key ? !s.desc : key === "id" || key === "createdAt",
                          }))
                        }
                      >
                        {col.label}
                        {isSorted && <span className="sort">{sort.desc ? "▾" : "▴"}</span>}
                        <span
                          className="resize"
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            autoFitOrganiserColumn(key);
                          }}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            startColResize(key, e.clientX, colWidth(key));
                          }}
                        />
                      </div>
                    );
                  })}
                  <div className="th" />
                </div>

                {sortedItems.length === 0 ? (
                  <div className="empty org-empty">
                    {(collectionCounts.get(activeCollection.id) ?? 0) === 0
                      ? `No items in ${activeCollection.name} yet. Right-click any request in Proxy, Site map, Replay, Auth Analyzer, or Fuzzer and choose "Send to Organiser".`
                      : "No items match the current filter or search query."}
                  </div>
                ) : (
                  <div
                    className="org-table-rows"
                    style={{ height: sortedItems.length * ROW_H, minWidth: `${minTableWidth}px`, position: "relative" }}
                  >
                    {sortedItems.slice(firstVisibleIdx, lastVisibleIdx).map((row, idx) => {
                      const isSel = selectedSet.has(row.id);
                      const isPrimary = activeId === row.id;
                      const hlClass = row.color !== "none" ? `org-hl-${row.color}` : "";
                      return (
                        <div
                          key={row.id}
                          draggable
                          onDragStart={() => {
                            const ids = selectedSet.has(row.id) ? selectedIds : [row.id];
                            setDragItemIds(ids);
                          }}
                          onDragEnd={() => {
                            setDragItemIds(null);
                            setDragOverColId(null);
                          }}
                          className={`tr org-tr${isSel ? " selected" : ""}${isPrimary ? " primary" : ""}${hlClass ? ` ${hlClass}` : ""}`}
                          style={{
                            gridTemplateColumns: templateCols,
                            top: (firstVisibleIdx + idx) * ROW_H,
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            handleRowSelect(row, e);
                          }}
                          onContextMenu={(e) => openRowMenu(e, row)}
                        >
                          {visibleColumns.map((col) => {
                            switch (col.key) {
                              case "id":
                                return (
                                  <div key={col.key} className="td right mono">
                                    {row.id}
                                  </div>
                                );
                              case "status":
                                return (
                                  <div key={col.key} className="td org-status-cell">
                                    <select
                                      className="org-status-select"
                                      aria-label={`Status for #${row.id}`}
                                      value={row.status}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={(e) => updateItem(row.id, { status: e.target.value as OrganiserStatus })}
                                    >
                                      {ORGANISER_STATUSES.map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {s.symbol} {s.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                );
                              case "tool":
                                return (
                                  <div key={col.key} className="td">
                                    {row.tool}
                                  </div>
                                );
                              case "method":
                                return (
                                  <div key={col.key} className="td method">
                                    {row.method}
                                  </div>
                                );
                              case "host":
                                return (
                                  <div key={col.key} className="td">
                                    {row.host}
                                  </div>
                                );
                              case "path":
                                return (
                                  <div key={col.key} className="td" title={row.path}>
                                    {row.path}
                                  </div>
                                );
                              case "paramCount":
                                return (
                                  <div key={col.key} className="td right mono">
                                    {row.paramCount}
                                  </div>
                                );
                              case "length":
                                return (
                                  <div key={col.key} className="td right mono">
                                    {row.length ?? ""}
                                  </div>
                                );
                              case "statusCode":
                                return (
                                  <div key={col.key} className={`td right mono ${hlClass ? "" : statusCodeClass(row.statusCode)}`}>
                                    {row.statusCode ?? ""}
                                  </div>
                                );
                              case "createdAt":
                                return (
                                  <div key={col.key} className="td mono">
                                    {formatOrganiserTime(row.createdAt)}
                                  </div>
                                );
                              case "query":
                                return (
                                  <div key={col.key} className="td" title={row.query}>
                                    {row.query}
                                  </div>
                                );
                              case "notes":
                                return (
                                  <div key={col.key} className="td" title={row.notes}>
                                    {notesPreview(row.notes)}
                                  </div>
                                );
                            }
                          })}
                          <div className="td" />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom: Request / Response + Inspector / Notes drawer & right rail */}
            {activeItem ? (
              <div className="repeater-workspace org-workspace">
                <div className="repeater-panes">
                  {layout.paneLayout === "single" ? (
                    singlePane === "req" ? requestPane : responsePane
                  ) : (
                    <Split
                      id={layout.paneLayout === "stack" ? "organiser-stack" : "organiser-msg"}
                      dir={layout.paneLayout === "stack" ? "col" : "row"}
                    >
                      {requestPane}
                      {responsePane}
                    </Split>
                  )}
                </div>

                {layout.drawerDock !== "closed" && (
                  <>
                    <div className="drawer-resize" onMouseDown={startDrawerResize} title="Drag to resize side panel" />
                    <aside className="repeater-drawer" style={{ width: layout.drawerWidth }} aria-label="Organiser side panel">
                      {layout.drawerDock === "tabs" ? (
                        layout.drawerPanel === "inspector" ? (
                          <RepeaterInspector
                            requestRaw={activeItem.rawRequest}
                            onRequestChange={(next) => updateItem(activeItem.id, { rawRequest: next })}
                            responseRaw={activeItem.rawResponse}
                            target={activeItem.target}
                            onTargetChange={(nextTarget) => updateItem(activeItem.id, { target: nextTarget })}
                            selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                            selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                            canApplySelection={selState.active === "req" && selState.req.chars > 0}
                            onApplySelection={(rep) => applyReqSelectionRef.current?.(rep)}
                            dockLayout="tabs"
                            onToggleDock={toggleDock}
                            onClose={closeDrawer}
                          />
                        ) : (
                          <RepeaterNotes
                            notes={activeItem.notes}
                            onChange={(nextNotes) => updateItem(activeItem.id, { notes: nextNotes })}
                            tabTitle={`#${activeItem.id} ${activeItem.method} ${activeItem.path}`}
                            onToast={app.toast}
                            dockLayout="tabs"
                            onToggleDock={toggleDock}
                            onClose={closeDrawer}
                          />
                        )
                      ) : (
                        <div className="drawer-stacked-col">
                          <div className="drawer-stack-slot">
                            <RepeaterInspector
                              requestRaw={activeItem.rawRequest}
                              onRequestChange={(next) => updateItem(activeItem.id, { rawRequest: next })}
                              responseRaw={activeItem.rawResponse}
                              target={activeItem.target}
                              onTargetChange={(nextTarget) => updateItem(activeItem.id, { target: nextTarget })}
                              selectedText={selState.active === "resp" && selState.resp.text ? selState.resp.text : selState.req.text}
                              selectionOrigin={selState.active === "resp" && selState.resp.text ? "resp" : "req"}
                              canApplySelection={selState.active === "req" && selState.req.chars > 0}
                              onApplySelection={(rep) => applyReqSelectionRef.current?.(rep)}
                              dockLayout="stacked"
                              onToggleDock={toggleDock}
                              onClose={closeDrawer}
                            />
                          </div>
                          <div className="drawer-stack-slot">
                            <RepeaterNotes
                              notes={activeItem.notes}
                              onChange={(nextNotes) => updateItem(activeItem.id, { notes: nextNotes })}
                              tabTitle={`#${activeItem.id} ${activeItem.method} ${activeItem.path}`}
                              onToast={app.toast}
                              dockLayout="stacked"
                              onToggleDock={toggleDock}
                            />
                          </div>
                        </div>
                      )}
                    </aside>
                  </>
                )}

                <nav className="repeater-rail" aria-label="Organiser sidebar rail">
                  <button
                    type="button"
                    className={`rail-btn${layout.drawerDock !== "closed" && (layout.drawerDock === "stacked" || layout.drawerPanel === "inspector") ? " on" : ""}`}
                    onClick={() => openOrToggleDrawer("inspector")}
                    title="Toggle Inspector"
                  >
                    <span className="rail-icon" aria-hidden>
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <rect x="2" y="2" width="12" height="12" rx="2" />
                        <line x1="10" y1="2" x2="10" y2="14" />
                      </svg>
                    </span>
                    <span className="rail-label">Inspector</span>
                  </button>
                  <button
                    type="button"
                    className={`rail-btn${layout.drawerDock !== "closed" && (layout.drawerDock === "stacked" || layout.drawerPanel === "notes") ? " on" : ""}`}
                    onClick={() => openOrToggleDrawer("notes")}
                    title="Toggle Notes"
                  >
                    <span className="rail-icon" aria-hidden>
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M3 2h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" />
                        <line x1="5" y1="5" x2="11" y2="5" />
                        <line x1="5" y1="8" x2="11" y2="8" />
                        <line x1="5" y1="11" x2="9" y2="11" />
                      </svg>
                    </span>
                    <span className="rail-label">
                      Notes
                      {activeItem.notes.trim().length > 0 && <span className="rail-dot" />}
                    </span>
                  </button>

                  <div className="rail-spacer" />

                  <div className="rail-bottom">
                    <div className="popover-anchor">
                      <button
                        ref={railGearBtnRef}
                        type="button"
                        className={`rail-gear${showRailSettings ? " on" : ""}`}
                        onClick={() => setShowRailSettings((v) => !v)}
                        title="Drawer layout settings"
                        aria-label="Drawer layout settings"
                      >
                        ⚙
                      </button>
                      <AnchoredPopover
                        open={showRailSettings}
                        anchorRef={railGearBtnRef}
                        onClose={() => setShowRailSettings(false)}
                        preferSide="left"
                        className="rail-settings-popover"
                        role="dialog"
                        ariaLabel="Drawer layout settings"
                      >
                        <div className="popover-section-title">Drawer View Mode</div>
                        <label className="check popover-check">
                          <input
                            type="radio"
                            name="org-drawer-dock"
                            checked={layout.drawerDock === "tabs"}
                            onChange={() => updateLayout({ drawerDock: "tabs" })}
                          />
                          Tabbed drawer (single panel)
                        </label>
                        <label className="check popover-check">
                          <input
                            type="radio"
                            name="org-drawer-dock"
                            checked={layout.drawerDock === "stacked"}
                            onChange={() => updateLayout({ drawerDock: "stacked" })}
                          />
                          Stacked drawer (Inspector + Notes)
                        </label>
                        <div className="rail-settings-btns">
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              updateLayout({ drawerWidth: 320 });
                              setShowRailSettings(false);
                            }}
                          >
                            Reset width
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              closeDrawer();
                              setShowRailSettings(false);
                            }}
                          >
                            Hide drawer
                          </button>
                        </div>
                      </AnchoredPopover>
                    </div>
                  </div>
                </nav>
              </div>
            ) : (
              <div className="blank">
                <p>Select an item above to inspect its request, response, parameters, and notes.</p>
                <div className="row gap">
                  <button type="button" className="btn primary" onClick={addBlankRequest}>
                    + New manual request
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setCurlDraft("");
                      setCurlError("");
                      setCurlDialogOpen(true);
                    }}
                  >
                    Paste cURL…
                  </button>
                </div>
              </div>
            )}
          </Split>
        </div>
      </Split>

      {/* Collection create/rename modal */}
      {collectionDialog && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={collectionDialog.mode === "create" ? "New collection" : "Rename collection"}
          onMouseDown={() => setCollectionDialog(null)}
        >
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>{collectionDialog.mode === "create" ? "New Collection" : "Rename Collection"}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setCollectionDialog(null)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="org-collection-name">Collection name</label>
              <input
                id="org-collection-name"
                className="input"
                autoFocus
                placeholder="e.g. Auth bypass, IDOR, mics…"
                value={collectionDialog.name}
                onChange={(e) => setCollectionDialog({ ...collectionDialog, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitCollectionDialog();
                  if (e.key === "Escape") setCollectionDialog(null);
                }}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setCollectionDialog(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary small"
                disabled={!collectionDialog.name.trim()}
                onClick={submitCollectionDialog}
              >
                {collectionDialog.mode === "create" ? "Create" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paste cURL to Organiser modal */}
      {curlDialogOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Add cURL command to Organiser"
          onMouseDown={() => setCurlDialogOpen(false)}
        >
          <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>Add cURL to {activeCollection.name}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setCurlDialogOpen(false)} aria-label="Close">
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="muted small" style={{ margin: "0 0 8px" }}>
                Paste a cURL command (bash or cmd) to save it as a new item in <strong>{activeCollection.name}</strong>.
              </p>
              <textarea
                className="input multiline mono full"
                rows={8}
                autoFocus
                spellCheck={false}
                placeholder={"curl 'https://example.com/api' -H 'Accept: application/json'"}
                value={curlDraft}
                onChange={(e) => {
                  setCurlDraft(e.target.value);
                  setCurlError("");
                }}
              />
              {curlError && (
                <p className="error small" role="alert" style={{ margin: "6px 0 0" }}>
                  {curlError}
                </p>
              )}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setCurlDialogOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary small"
                disabled={!curlDraft.trim()}
                onClick={importCurlToOrganiser}
              >
                Add to Organiser
              </button>
            </div>
          </div>
        </div>
      )}

      <OrganiserFilterModal
        open={showFilterModal}
        filters={filters}
        sort={sort}
        onApply={(nextFilters, nextSort) => {
          setFilters(nextFilters);
          setSort(nextSort);
        }}
        onClose={() => setShowFilterModal(false)}
      />

      <Menu menu={menu} close={closeMenu} />
    </div>
  );
}
