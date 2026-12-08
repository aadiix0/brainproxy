// Viewport-aware floating popover rendered into document.body so overflow: hidden/auto
// containers (.seg, .subtabs-scroll, .split > .pane, .repeater-rail) never clip menus.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

interface AnchoredPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: "left" | "right";
  preferSide?: "bottom" | "top" | "left";
  gap?: number;
  className?: string;
  id?: string;
  role?: "dialog" | "menu";
  ariaLabel?: string;
  onMouseDown?: (e: ReactMouseEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

const VIEWPORT_PAD = 8;

export function AnchoredPopover({
  open,
  anchorRef,
  onClose,
  align = "left",
  preferSide = "bottom",
  gap = 5,
  className = "",
  id,
  role = "dialog",
  ariaLabel,
  onMouseDown,
  children,
}: AnchoredPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({ top: 0, left: 0, ready: false });

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;

    const a = anchor.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = Math.min(p.width, vw - VIEWPORT_PAD * 2);
    const ph = Math.min(p.height, vh - VIEWPORT_PAD * 2);

    let top = 0;
    let left = 0;

    if (preferSide === "left") {
      left = a.left - gap - pw;
      if (left < VIEWPORT_PAD && a.right + gap + pw <= vw - VIEWPORT_PAD) {
        left = a.right + gap;
      }
      top = a.bottom - ph;
    } else {
      const fitsBottom = a.bottom + gap + ph <= vh - VIEWPORT_PAD;
      const fitsTop = a.top - gap - ph >= VIEWPORT_PAD;
      if (preferSide === "top") {
        top = fitsTop || !fitsBottom ? a.top - gap - ph : a.bottom + gap;
      } else {
        top = fitsBottom || a.top - VIEWPORT_PAD < vh - a.bottom - VIEWPORT_PAD ? a.bottom + gap : a.top - gap - ph;
      }
      left = align === "right" ? a.right - pw : a.left;
    }

    left = Math.max(VIEWPORT_PAD, Math.min(left, vw - pw - VIEWPORT_PAD));
    top = Math.max(VIEWPORT_PAD, Math.min(top, vh - ph - VIEWPORT_PAD));

    setPos({ top: Math.round(top), left: Math.round(left), ready: true });
  }, [anchorRef, align, preferSide, gap]);

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [open, updatePosition, children]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => updatePosition();
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      updatePosition();
    };
    const onDown = (e: globalThis.MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, anchorRef, onClose, updatePosition]);

  if (!open) return null;

  return createPortal(
    <div
      id={id}
      ref={panelRef}
      role={role}
      aria-label={ariaLabel}
      className={`popover-panel popover-portal${className ? ` ${className}` : ""}`}
      style={{
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        visibility: pos.ready ? "visible" : "hidden",
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        onMouseDown?.(e);
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
