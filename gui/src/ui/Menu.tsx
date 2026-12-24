// New-gen rounded floating context menu: 16px-rounded card, live top search across nested
// submenus, quiet section headers, colorful bespoke vector icons, frosted-blue active checks,
// inline italic micro-tags, pill toggles, and viewport-aware floating cascading submenus.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  cleanMenuEntries,
  filterMenuEntries,
  isDangerLabel,
  isMenuSection,
  type MenuEntry,
  type MenuIconName,
  type MenuItem,
  type MenuSection,
} from "./menuHelpers";

export type { MenuEntry, MenuIconName, MenuItem, MenuSection };

export type MenuState = {
  x: number;
  y: number;
  items: MenuEntry[];
  searchable?: boolean;
  searchPlaceholder?: string;
} | null;

export function useMenu() {
  const [menu, setMenu] = useState<MenuState>(null);
  const open = (
    e: { clientX: number; clientY: number },
    items: MenuEntry[],
    opts?: { searchable?: boolean; searchPlaceholder?: string },
  ) =>
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items,
      searchable: opts?.searchable,
      searchPlaceholder: opts?.searchPlaceholder,
    });
  return { menu, open, close: () => setMenu(null) };
}

function ChevronRight() {
  return (
    <svg className="menu-arrow" width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M4.25 2.25L8 6L4.25 9.75" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ActiveCheck() {
  return (
    <svg className="menu-check" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.2 8.4L6.4 11.6L12.8 4.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function renderLeadingVisual(it: MenuItem) {
  if (it.swatch !== undefined) {
    return (
      <span
        className={`menu-swatch${it.swatch === "none" || !it.swatch ? " menu-swatch-none" : ""}`}
        style={it.swatch && it.swatch !== "none" ? { background: it.swatch } : undefined}
        aria-hidden="true"
      />
    );
  }
  return null;
}

function SubmenuPanel({
  items,
  close,
  depth,
  preferLeft = false,
}: {
  items: MenuEntry[];
  close: () => void;
  depth: number;
  preferLeft?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const shiftYRef = useRef(0);
  const [flipLeft, setFlipLeft] = useState(preferLeft);
  const [shiftY, setShiftY] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Measure horizontal flip against the parent anchor so flipping never feeds back into itself.
    const parentRect = el.parentElement?.getBoundingClientRect();
    const width = el.offsetWidth;
    let nextFlip = preferLeft;
    if (parentRect) {
      const rightRoom = vw - pad - parentRect.right;
      const leftRoom = parentRect.left - pad;
      if (!preferLeft && width > rightRoom && leftRoom > rightRoom) {
        nextFlip = true;
      } else if (preferLeft && width > leftRoom && rightRoom > leftRoom) {
        nextFlip = false;
      }
    }
    setFlipLeft((cur) => (cur === nextFlip ? cur : nextFlip));

    // Measure vertical clamp from the unshifted position so translateY never oscillates with 0.
    const rect = el.getBoundingClientRect();
    const baseTop = rect.top - shiftYRef.current;
    const baseBottom = baseTop + el.offsetHeight;
    let nextShiftY = 0;
    if (baseBottom > vh - pad) {
      nextShiftY = Math.max(pad - baseTop, vh - pad - baseBottom);
    } else if (baseTop < pad) {
      nextShiftY = pad - baseTop;
    }
    if (Math.abs(nextShiftY - shiftYRef.current) > 0.5) {
      shiftYRef.current = nextShiftY;
      setShiftY(nextShiftY);
    }
  }, [items, preferLeft]);

  return (
    <div
      ref={ref}
      className={`menu menu-sub${flipLeft ? " flip-left" : ""}`}
      style={{
        zIndex: 80 + depth * 10,
        ...(shiftY ? { transform: `translateY(${shiftY}px)` } : {}),
      }}
      role="menu"
    >
      <MenuList items={items} close={close} depth={depth} preferLeft={flipLeft} />
    </div>
  );
}

function MenuRow({
  it,
  close,
  parentPath,
  onHoverNonSub,
}: {
  it: MenuItem;
  close: () => void;
  parentPath?: string;
  onHoverNonSub?: () => void;
}) {
  const isDanger = it.danger ?? isDangerLabel(it.label);
  const cls = [
    "menu-item",
    it.selected ? "selected" : "",
    isDanger ? "danger" : "",
    it.toggle ? "has-toggle" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    // aria-disabled rather than disabled, so a disabled item can still be focused and its
    // hint read out by a screen reader; clicking it does nothing.
    <button
      type="button"
      className={cls}
      role={it.toggle ? "menuitemcheckbox" : "menuitem"}
      aria-checked={it.toggle ? it.toggle.checked : undefined}
      aria-disabled={it.disabled || undefined}
      onMouseEnter={onHoverNonSub}
      onClick={() => {
        if (it.disabled) return;
        if (it.toggle) {
          it.toggle.onToggle();
          return;
        }
        if (!it.action) return;
        close();
        it.action();
      }}
    >
      {renderLeadingVisual(it)}
      <span className="menu-item-main">
        <span className="menu-item-label-row">
          <span className="menu-item-label">{it.label}</span>
          {it.tag && <span className="menu-tag">{it.tag}</span>}
        </span>
        {(parentPath || it.hint) && (
          <span className="menu-hint">{parentPath ? `${parentPath}${it.hint ? ` · ${it.hint}` : ""}` : it.hint}</span>
        )}
      </span>
      {(it.shortcut || (it.selected && !it.toggle) || it.toggle) && (
        <span className="menu-item-right">
          {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          {it.selected && !it.toggle && <ActiveCheck />}
          {it.toggle && (
            <span className={`menu-toggle${it.toggle.checked ? " on" : ""}`} aria-hidden="true" />
          )}
        </span>
      )}
    </button>
  );
}

function MenuList({
  items,
  close,
  depth = 0,
  preferLeft = false,
}: {
  items: MenuEntry[];
  close: () => void;
  depth?: number;
  preferLeft?: boolean;
}) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  const enterSub = (idx: number, disabled?: boolean) => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (!disabled) setOpenSub(idx);
  };

  const leaveSub = (idx: number) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setOpenSub((cur) => (cur === idx ? null : cur));
    }, 180);
  };

  const cancelLeaveAndCloseSub = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setOpenSub(null);
  };

  return (
    <div className="menu-list">
      {items.map((it, i) => {
        if (it === "-") {
          return <div key={`sep-${i}`} className="menu-sep" role="separator" />;
        }
        if (isMenuSection(it)) {
          return (
            <div key={`sec-${i}-${it.section}`} className="menu-section" role="presentation">
              {it.section}
            </div>
          );
        }
        if (it.children && it.children.length > 0) {
          const isOpen = openSub === i && !it.disabled;
          return (
            <div
              key={`sub-${i}-${it.label}`}
              className="menu-sub-wrap"
              onMouseEnter={() => enterSub(i, it.disabled)}
              onMouseLeave={() => leaveSub(i)}
            >
              <button
                type="button"
                className={`menu-item menu-item-sub${isOpen ? " is-open sub-open" : ""}${it.selected ? " selected" : ""}`}
                role="menuitem"
                aria-haspopup="menu"
                aria-disabled={it.disabled || undefined}
                aria-expanded={isOpen}
                onClick={() => {
                  if (!it.disabled) setOpenSub((cur) => (cur === i ? null : i));
                }}
              >
                {renderLeadingVisual(it)}
                <span className="menu-item-main">
                  <span className="menu-item-label-row">
                    <span className="menu-item-label">{it.label}</span>
                    {it.tag && <span className="menu-tag">{it.tag}</span>}
                  </span>
                  {it.hint && <span className="menu-hint">{it.hint}</span>}
                </span>
                <span className="menu-item-right">
                  {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
                  <ChevronRight />
                </span>
              </button>
              {isOpen && <SubmenuPanel items={it.children} close={close} depth={depth + 1} preferLeft={preferLeft} />}
            </div>
          );
        }
        return (
          <MenuRow
            key={`item-${i}-${it.label}`}
            it={it}
            close={close}
            onHoverNonSub={cancelLeaveAndCloseSub}
          />
        );
      })}
    </div>
  );
}

export function Menu({ menu, close }: { menu: MenuState; close: () => void }) {
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    setQuery("");
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [menu, close]);

  const cleanedItems = useMemo(() => (menu ? cleanMenuEntries(menu.items) : []), [menu]);
  const showSearch = false;

  const searchHits = useMemo(
    () => (query.trim() ? filterMenuEntries(cleanedItems, query) : []),
    [cleanedItems, query],
  );

  useLayoutEffect(() => {
    if (!menu) {
      setPos(null);
      return;
    }
    const pad = 10;
    const el = rootRef.current;
    const w = el ? el.offsetWidth : 264;
    const h = el ? el.offsetHeight : 360;
    const left = Math.max(pad, Math.min(menu.x, window.innerWidth - w - pad));
    const top = Math.max(pad, Math.min(menu.y, window.innerHeight - h - pad));
    setPos((cur) => (cur && cur.left === left && cur.top === top ? cur : { left, top }));
  }, [menu, cleanedItems, query]);

  if (!menu) return null;

  const fallbackLeft = Math.max(10, Math.min(menu.x, window.innerWidth - 270));
  const fallbackTop = Math.max(10, Math.min(menu.y, window.innerHeight - 360));
  const style = pos ?? { left: fallbackLeft, top: fallbackTop };

  return (
    <div
      ref={rootRef}
      className="menu menu-root"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
      role="menu"
    >
      {showSearch && (
        <div className="menu-search-wrap">
          <input
            ref={searchRef}
            type="text"
            className="menu-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              } else if (e.key === "Enter" && query.trim()) {
                const first = searchHits.find((h) => !h.item.disabled && (h.item.action || h.item.toggle));
                if (first) {
                  e.preventDefault();
                  if (first.item.toggle) {
                    first.item.toggle.onToggle();
                  } else if (first.item.action) {
                    close();
                    first.item.action();
                  }
                }
              }
            }}
            placeholder={menu.searchPlaceholder ?? "Search actions…"}
            aria-label="Filter menu actions"
          />
          {query && (
            <button
              type="button"
              className="menu-search-clear"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>
      )}

      {query.trim() ? (
        <div className="menu-list">
          {searchHits.length === 0 ? (
            <div className="menu-empty">No matching actions</div>
          ) : (
            searchHits.map((hit, i) => (
              <MenuRow
                key={`hit-${i}-${hit.item.label}`}
                it={hit.item}
                parentPath={hit.parentPath}
                close={close}
              />
            ))
          )}
        </div>
      ) : (
        <MenuList items={cleanedItems} close={close} />
      )}
    </div>
  );
}
