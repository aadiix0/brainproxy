// A dense, virtualized, sortable table with drag-and-drop reorderable, resizable,
// hideable columns persisted per project via `.bpdb` `ui_prefs`.

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useOptionalApp } from "../store";
import { Menu, useMenu, type MenuEntry } from "./Menu";
import {
  estimateAutoFitWidth,
  fallbackTableId,
  reorderColumnKeys,
  resolveOrderedColumns,
  toggleHiddenKey,
  type TablePref,
} from "./tablePrefs";

export interface Column<T> {
  key: string;
  label: string;
  width: number;
  /** Value used for sorting (and for display when there is no render). */
  value: (row: T) => string | number | null;
  render?: (row: T) => ReactNode;
  align?: "right";
}

interface Props<T> {
  /** Stable identifier used to persist column order, widths, visibility, and sort in `.bpdb`. */
  id?: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => number | string;
  selected?: number | string | null;
  selectedIds?: Array<number | string> | Set<number | string>;
  onSelect?: (row: T) => void;
  onSelectRows?: (rows: T[], meta: { isRange?: boolean; isToggle?: boolean }) => void;
  onSelectAll?: (rows: T[]) => void;
  onDeleteSelected?: () => void;
  onActivate?: (row: T) => void;
  onContextMenu?: (row: T, e: MouseEvent) => void;
  rowClass?: (row: T) => string | undefined;
  initialSort?: { key: string; desc: boolean };
  empty?: ReactNode;
  /** Called when the last row is scrolled into view (to load more). */
  onEndReached?: () => void;
}

const ROW = 24;

export function DataTable<T>(p: Props<T>) {
  const app = useOptionalApp();
  const colKeysSig = p.columns.map((c) => c.key).join(",");
  const tableId = useMemo(
    () => p.id ?? fallbackTableId(p.columns.map((c) => c.key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.id, colKeysSig],
  );
  const persisted: TablePref | undefined = app?.uiPrefs.tables[tableId];

  const defaultSort = p.initialSort ?? { key: p.columns[0]?.key ?? "", desc: false };
  const [localSort, setLocalSort] = useState(defaultSort);
  const sort = persisted?.sort ?? localSort;

  const [dragWidths, setDragWidths] = useState<Record<string, number>>({});
  const [localPref, setLocalPref] = useState<TablePref>({});
  const activePref = app ? persisted : localPref;

  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string; place: "before" | "after" } | null>(null);

  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(400);
  const box = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const lastClickedIndex = useRef<number>(-1);
  const headerMenu = useMenu();

  const updatePref = (patch: Partial<TablePref> | ((cur: TablePref) => TablePref)) => {
    if (app) {
      app.setTablePref(tableId, patch);
    } else {
      setLocalPref((cur) => (typeof patch === "function" ? patch(cur) : { ...cur, ...patch }));
    }
  };

  const resetPref = () => {
    setDragWidths({});
    setLocalSort(defaultSort);
    if (app) app.resetTablePref(tableId);
    else setLocalPref({});
  };

  const { ordered: orderedColumns, visible: visibleColumns, hiddenSet } = useMemo(
    () => resolveOrderedColumns(p.columns, activePref),
    [p.columns, activePref],
  );

  const effectiveWidth = (c: Column<T>): number =>
    dragWidths[c.key] ?? activePref?.widths?.[c.key] ?? c.width;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sorted = useMemo(() => {
    const col = p.columns.find((c) => c.key === sort.key);
    if (!col) return p.rows;
    const out = [...p.rows].sort((a, b) => {
      const x = col.value(a);
      const y = col.value(b);
      if (x == null) return y == null ? 0 : 1;
      if (y == null) return -1;
      if (typeof x === "number" && typeof y === "number") return x - y;
      return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
    });
    return sort.desc ? out.reverse() : out;
  }, [p.rows, p.columns, sort]);

  const template = visibleColumns.map((c) => `${effectiveWidth(c)}px`).join(" ") + " minmax(0,1fr)";
  const first = Math.max(0, Math.floor(scroll / ROW) - 10);
  const last = Math.min(sorted.length, Math.ceil((scroll + height) / ROW) + 10);
  const index = p.selected == null ? -1 : sorted.findIndex((r) => p.rowKey(r) === p.selected);

  const atEnd = sorted.length > 0 && last >= sorted.length;
  const onEnd = useRef(p.onEndReached);
  onEnd.current = p.onEndReached;
  useEffect(() => {
    if (atEnd) onEnd.current?.();
  }, [atEnd, sorted.length]);

  const revealed = useRef<number | string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (index < 0) revealed.current = null;
    if (!el || index < 0 || revealed.current === p.selected) return;
    revealed.current = p.selected ?? null;
    const top = index * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW * 2 > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW * 2 - el.clientHeight;
  }, [index, p.selected]);

  const applySort = (key: string, desc?: boolean) => {
    const next = { key, desc: desc ?? (sort.key === key ? !sort.desc : false) };
    setLocalSort(next);
    updatePref({ sort: next });
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
      e.preventDefault();
      e.stopPropagation();
      window.getSelection()?.removeAllRanges();
      if (p.onSelectAll) {
        p.onSelectAll(sorted);
      } else if (p.onSelectRows) {
        p.onSelectRows(sorted, { isRange: false, isToggle: false });
      }
      return;
    }

    if (e.key === "Delete" || e.key === "Backspace") {
      if (p.onDeleteSelected) {
        e.preventDefault();
        p.onDeleteSelected();
        return;
      }
    }

    if (!sorted.length || !p.onSelect) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 20, PageUp: -20 }[e.key];
    if (step && (e.ctrlKey || e.metaKey || e.altKey)) return;
    if (step) {
      e.preventDefault();
      const nextIndex = Math.min(sorted.length - 1, Math.max(0, (index < 0 ? -1 : index) + step));
      lastClickedIndex.current = nextIndex;
      const targetRow = sorted[nextIndex];
      p.onSelect(targetRow);
      p.onSelectRows?.([targetRow], { isRange: false, isToggle: false });
    } else if (e.key === "Enter" && index >= 0) {
      p.onActivate?.(sorted[index]);
    }
  };

  const handleRowMouseDown = (row: T, rowIndex: number, e: MouseEvent) => {
    tableRef.current?.focus();
    if (e.button === 0) {
      window.getSelection()?.removeAllRanges();
    }
    if (e.shiftKey && lastClickedIndex.current >= 0 && p.onSelectRows) {
      const start = Math.min(lastClickedIndex.current, rowIndex);
      const end = Math.max(lastClickedIndex.current, rowIndex);
      const rangeRows = sorted.slice(start, end + 1);
      p.onSelectRows(rangeRows, { isRange: true, isToggle: false });
      p.onSelect?.(row);
    } else if ((e.ctrlKey || e.metaKey) && p.onSelectRows) {
      lastClickedIndex.current = rowIndex;
      p.onSelectRows([row], { isRange: false, isToggle: true });
      p.onSelect?.(row);
    } else {
      lastClickedIndex.current = rowIndex;
      p.onSelect?.(row);
      p.onSelectRows?.([row], { isRange: false, isToggle: false });
    }
  };

  const isRowSelected = (key: number | string): boolean => {
    if (p.selectedIds != null) {
      if (p.selectedIds instanceof Set) {
        return p.selectedIds.has(key);
      }
      return p.selectedIds.includes(key);
    }
    return p.selected != null && key === p.selected;
  };

  const handleContextMenu = (row: T, rowIndex: number, e: MouseEvent) => {
    e.preventDefault();
    tableRef.current?.focus();
    const key = p.rowKey(row);
    const alreadySelected = isRowSelected(key);
    if (!alreadySelected) {
      lastClickedIndex.current = rowIndex;
      p.onSelect?.(row);
      p.onSelectRows?.([row], { isRange: false, isToggle: false });
    }
    p.onContextMenu?.(row, e);
  };

  const startResize = (key: string, startX: number, startW: number) => {
    let finalW = startW;
    const move = (e: globalThis.MouseEvent) => {
      finalW = Math.max(32, Math.min(1800, Math.round(startW + e.clientX - startX)));
      setDragWidths((w) => ({ ...w, [key]: finalW }));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setDragWidths((w) => {
        const next = { ...w };
        delete next[key];
        return next;
      });
      updatePref((cur) => ({ ...cur, widths: { ...(cur.widths ?? {}), [key]: finalW } }));
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const autoFitColumn = (col: Column<T>) => {
    const fitted = estimateAutoFitWidth(
      col.label,
      sorted.map((r) => col.value(r)),
    );
    updatePref((cur) => ({ ...cur, widths: { ...(cur.widths ?? {}), [col.key]: fitted } }));
  };

  const handleDragStart = (key: string, e: DragEvent<HTMLDivElement>) => {
    setDragKey(key);
    e.dataTransfer.effectAllowed = "move";
    try {
      e.dataTransfer.setData("text/plain", key);
    } catch {}
  };

  const handleDragOver = (targetKey: string, e: DragEvent<HTMLDivElement>) => {
    if (!dragKey || dragKey === targetKey) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const place: "before" | "after" = e.clientX - rect.left < rect.width / 2 ? "before" : "after";
    setDropTarget((cur) => (cur?.key === targetKey && cur.place === place ? cur : { key: targetKey, place }));
  };

  const handleDrop = (targetKey: string, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const fromKey = dragKey;
    const place = dropTarget?.key === targetKey ? dropTarget.place : "before";
    setDragKey(null);
    setDropTarget(null);
    if (!fromKey || fromKey === targetKey) return;
    const currentKeys = orderedColumns.map((c) => c.key);
    const nextOrder = reorderColumnKeys(currentKeys, fromKey, targetKey, place);
    updatePref({ order: nextOrder });
  };

  const openHeaderMenu = (col: Column<T> | null, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const allKeys = orderedColumns.map((c) => c.key);
    const items: MenuEntry[] = [];
    if (col) {
      items.push(
        {
          label: `Sort "${col.label}" ascending`,
          selected: sort.key === col.key && !sort.desc,
          action: () => applySort(col.key, false),
        },
        {
          label: `Sort "${col.label}" descending`,
          selected: sort.key === col.key && sort.desc,
          action: () => applySort(col.key, true),
        },
        {
          label: `Auto-fit "${col.label}" width`,
          action: () => autoFitColumn(col),
        },
        "-",
      );
    }
    items.push({ section: "Columns" });
    for (const c of orderedColumns) {
      const visible = !hiddenSet.has(c.key);
      const isLastVisible = visible && visibleColumns.length <= 1;
      items.push({
        label: c.label || c.key,
        disabled: isLastVisible,
        toggle: {
          checked: visible,
          onToggle: () => {
            const nextHidden = toggleHiddenKey(allKeys, [...hiddenSet], c.key);
            updatePref({ hidden: nextHidden });
          },
        },
      });
    }
    items.push("-", {
      label: "Reset columns to default",
      action: resetPref,
    });
    headerMenu.open(e, items);
  };

  return (
    <div
      className="table"
      ref={tableRef}
      tabIndex={0}
      onKeyDown={onKey}
      onMouseDown={() => tableRef.current?.focus()}
    >
      <div className="table-head" style={{ gridTemplateColumns: template }} onContextMenu={(e) => openHeaderMenu(null, e)}>
        {visibleColumns.map((c) => {
          const dropCls =
            dropTarget?.key === c.key ? (dropTarget.place === "before" ? " drop-before" : " drop-after") : "";
          const dragCls = dragKey === c.key ? " dragging" : "";
          return (
            <div
              key={c.key}
              className={`th ${c.align ?? ""} ${sort.key === c.key ? "sorted" : ""}${dragCls}${dropCls}`}
              draggable
              title="Click to sort · Drag to reorder · Right-click for columns"
              onClick={() => applySort(c.key)}
              onContextMenu={(e) => openHeaderMenu(c, e)}
              onDragStart={(e) => handleDragStart(c.key, e)}
              onDragOver={(e) => handleDragOver(c.key, e)}
              onDragLeave={() => setDropTarget((cur) => (cur?.key === c.key ? null : cur))}
              onDrop={(e) => handleDrop(c.key, e)}
              onDragEnd={() => {
                setDragKey(null);
                setDropTarget(null);
              }}
            >
              <span className="th-label">{c.label}</span>
              {sort.key === c.key && <span className="sort">{sort.desc ? "▾" : "▴"}</span>}
              <span
                className="resize"
                draggable={false}
                title="Drag to resize · Double-click to auto-fit"
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  autoFitColumn(c);
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  startResize(c.key, e.clientX, effectiveWidth(c));
                }}
              />
            </div>
          );
        })}
        <div className="th" onContextMenu={(e) => openHeaderMenu(null, e)} />
      </div>
      <div className="table-body" ref={box} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}>
        {sorted.length === 0 ? (
          <div className="empty">{p.empty ?? "Nothing here yet."}</div>
        ) : (
          <div style={{ height: sorted.length * ROW, position: "relative" }}>
            {sorted.slice(first, last).map((row, i) => {
              const rowIndex = first + i;
              const key = p.rowKey(row);
              return (
                <div
                  key={key}
                  className={`tr ${isRowSelected(key) ? "selected" : ""} ${p.rowClass?.(row) ?? ""}`}
                  style={{ gridTemplateColumns: template, top: rowIndex * ROW }}
                  onMouseDown={(e) => handleRowMouseDown(row, rowIndex, e)}
                  onDoubleClick={() => p.onActivate?.(row)}
                  onContextMenu={(e) => handleContextMenu(row, rowIndex, e)}
                >
                  {visibleColumns.map((c) => (
                    <div key={c.key} className={`td ${c.align ?? ""}`}>
                      {c.render ? c.render(row) : c.value(row)}
                    </div>
                  ))}
                  <div className="td" />
                </div>
              );
            })}
          </div>
        )}
      </div>
      <Menu menu={headerMenu.menu} close={headerMenu.close} />
    </div>
  );
}

