// Right-click menu, positioned at the cursor and closed by any outside click or Escape.
// Supports optional nested `children` submenus on hover/click while keeping flat callers unchanged.

import { useEffect, useState } from "react";

export interface MenuItem {
  label: string;
  action?: () => void;
  disabled?: boolean;
  /** Shown under the label, such as why the item is disabled. */
  hint?: string;
  /** Optional color swatch (CSS color or "none") rendered before the label. */
  swatch?: string;
  /** Optional submenu items rendered when hovered or clicked. */
  children?: (MenuItem | "-")[]
}

export type MenuState = { x: number; y: number; items: (MenuItem | "-")[] } | null;

export function useMenu() {
  const [menu, setMenu] = useState<MenuState>(null);
  const open = (e: { clientX: number; clientY: number }, items: (MenuItem | "-")[]) =>
    setMenu({ x: e.clientX, y: e.clientY, items });
  return { menu, open, close: () => setMenu(null) };
}

function MenuList({
  items,
  close,
  depth = 0,
}: {
  items: (MenuItem | "-")[]
  close: () => void;
  depth?: number;
}) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  return (
    <>
      {items.map((it, i) =>
        it === "-" ? (
          <div key={i} className="menu-sep" />
        ) : it.children && it.children.length > 0 ? (
          <div
            key={i}
            className="menu-sub-wrap"
            onMouseEnter={() => !it.disabled && setOpenSub(i)}
            onMouseLeave={() => setOpenSub((cur) => (cur === i ? null : cur))}
          >
            <button
              className="menu-item menu-item-sub"
              aria-disabled={it.disabled || undefined}
              aria-expanded={openSub === i}
              onClick={() => {
                if (!it.disabled) setOpenSub((cur) => (cur === i ? null : i));
              }}
            >
              <span>{it.label}</span>
              <span className="menu-arrow" aria-hidden>▸</span>
              {it.hint && <span className="menu-hint">{it.hint}</span>}
            </button>
            {openSub === i && !it.disabled && (
              <div className="menu menu-sub" role="menu">
                <MenuList items={it.children} close={close} depth={depth + 1} />
              </div>
            )}
          </div>
        ) : (
          // aria-disabled rather than disabled, so a disabled item can still be focused and its
          // hint read out by a screen reader; clicking it does nothing.
          <button
            key={i}
            className={`menu-item${it.swatch !== undefined ? " menu-item-swatch" : ""}`}
            aria-disabled={it.disabled || undefined}
            onMouseEnter={() => setOpenSub(null)}
            onClick={() => {
              if (it.disabled || !it.action) return;
              close();
              it.action();
            }}
          >
            {it.swatch !== undefined && (
              <span
                className={`menu-swatch${it.swatch === "none" || !it.swatch ? " menu-swatch-none" : ""}`}
                style={it.swatch && it.swatch !== "none" ? { background: it.swatch } : undefined}
                aria-hidden
              />
            )}
            <span className="menu-item-label">{it.label}</span>
            {it.hint && <span className="menu-hint">{it.hint}</span>}
          </button>
        ),
      )}
    </>
  );
}

export function Menu({ menu, close }: { menu: MenuState; close: () => void }) {
  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [menu, close]);
  if (!menu) return null;
  const x = Math.min(menu.x, Math.max(8, window.innerWidth - 260));
  const hints = menu.items.filter((it) => it !== "-" && it.hint).length;
  const estHeight = Math.min(440, menu.items.length * 28 + hints * 16 + 16);
  const y = Math.min(menu.y, Math.max(8, window.innerHeight - estHeight));
  return (
    <div className="menu" style={{ left: x, top: y }} onMouseDown={(e) => e.stopPropagation()} role="menu">
      <MenuList items={menu.items} close={close} />
    </div>
  );
}
