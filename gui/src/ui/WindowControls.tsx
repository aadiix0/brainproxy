import { useCallback, useEffect, useState } from "react";
import { inTauri } from "../api";
import { isMac } from "./chords.ts";

interface WindowControlsProps {
  onClose?: () => void;
}

export function WindowControls({ onClose }: WindowControlsProps) {
  const [isMax, setIsMax] = useState(false);

  useEffect(() => {
    if (!inTauri || isMac()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      if (cancelled) return;
      const win = getCurrentWindow();
      win.isMaximized().then((m) => {
        if (!cancelled) setIsMax(m);
      }).catch(() => {});

      const un = await win.onResized(async () => {
        const m = await win.isMaximized().catch(() => false);
        if (!cancelled) setIsMax(m);
      }).catch(() => undefined);
      if (!cancelled) unlisten = un;
    }).catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const handleMinimize = useCallback(async () => {
    if (!inTauri) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().minimize().catch(() => {});
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    if (!inTauri) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().toggleMaximize().catch(() => {});
  }, []);

  const handleClose = useCallback(async () => {
    if (onClose) {
      onClose();
      return;
    }
    if (!inTauri) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close().catch(() => {});
  }, [onClose]);

  if (!inTauri || isMac()) return null;

  return (
    <div className="window-controls" role="group" aria-label="Window management">
      <button
        type="button"
        className="win-ctrl-btn"
        onClick={handleMinimize}
        title="Minimize"
        aria-label="Minimize"
        tabIndex={-1}
      >
        <svg width="10" height="1" viewBox="0 0 10 1" aria-hidden>
          <rect width="10" height="1" fill="currentColor" />
        </svg>
      </button>

      <button
        type="button"
        className="win-ctrl-btn"
        onClick={handleToggleMaximize}
        title={isMax ? "Restore" : "Maximize"}
        aria-label={isMax ? "Restore" : "Maximize"}
        tabIndex={-1}
      >
        {isMax ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path
              d="M2.5 1.5h6v6H7v-1.5h1.5V3H4v1.5H2.5v-3z M1.5 3.5h6v6h-6v-6zm1 1v4h4v-4h-4z"
              fill="currentColor"
            />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <rect x="1" y="1" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
        )}
      </button>

      <button
        type="button"
        className="win-ctrl-btn close"
        onClick={handleClose}
        title="Close"
        aria-label="Close"
        tabIndex={-1}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M1 1 L9 9 M9 1 L1 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
