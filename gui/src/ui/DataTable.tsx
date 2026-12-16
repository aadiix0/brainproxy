// A dense, virtualized, sortable table with resizable columns and keyboard selection.
// Rows have a fixed height, so only the visible slice is rendered.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";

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
  const [sort, setSort] = useState(p.initialSort ?? { key: p.columns[0].key, desc: false });
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(400);
  const box = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const lastClickedIndex = useRef<number>(-1);

  useLayoutEffect(() => {
    const el = box.current!;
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
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return sort.desc ? out.reverse() : out;
  }, [p.rows, p.columns, sort]);

  const template = p.columns.map((c) => `${widths[c.key] ?? c.width}px`).join(" ") + " minmax(0,1fr)";
  const first = Math.max(0, Math.floor(scroll / ROW) - 10);
  const last = Math.min(sorted.length, Math.ceil((scroll + height) / ROW) + 10);
  const index = p.selected == null ? -1 : sorted.findIndex((r) => p.rowKey(r) === p.selected);

  const atEnd = sorted.length > 0 && last >= sorted.length;
  const onEnd = useRef(p.onEndReached);
  onEnd.current = p.onEndReached;
  useEffect(() => {
    if (atEnd) onEnd.current?.();
  }, [atEnd, sorted.length]);

  // The selection last scrolled into view. Only a new selection (by keyboard, click or a view
  // picking one) scrolls: rows added around it (a poll, newest first) move its index, and
  // following that would pull the list back from wherever it was scrolled to on every poll.
  const revealed = useRef<number | string | null>(null);
  useEffect(() => {
    const el = box.current;
    // Not in the list (filtered out, or none): shown again when it comes back.
    if (index < 0) revealed.current = null;
    if (!el || index < 0 || revealed.current === p.selected) return;
    revealed.current = p.selected ?? null;
    const top = index * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW * 2 > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW * 2 - el.clientHeight;
  }, [index, p.selected]);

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
    // A move with Ctrl, ⌘ or Alt is a shortcut (Replay's next tab, say), left to it.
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
    const move = (e: globalThis.MouseEvent) => setWidths((w) => ({ ...w, [key]: Math.max(32, startW + e.clientX - startX) }));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <div
      className="table"
      ref={tableRef}
      tabIndex={0}
      onKeyDown={onKey}
      onMouseDown={() => tableRef.current?.focus()}
    >
      <div className="table-head" style={{ gridTemplateColumns: template }}>
        {p.columns.map((c) => (
          <div
            key={c.key}
            className={`th ${c.align ?? ""} ${sort.key === c.key ? "sorted" : ""}`}
            onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : false }))}
          >
            {c.label}
            {sort.key === c.key && <span className="sort">{sort.desc ? "▾" : "▴"}</span>}
            <span
              className="resize"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => {
                e.preventDefault();
                startResize(c.key, e.clientX, widths[c.key] ?? c.width);
              }}
            />
          </div>
        ))}
        <div className="th" />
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
                  {p.columns.map((c) => (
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
    </div>
  );
}
