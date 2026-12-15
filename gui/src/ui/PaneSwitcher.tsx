import { useCallback, useState, type ReactNode } from "react";
import { Split } from "./Split";
import {
  ALL_PANE_LAYOUTS,
  loadPaneLayout,
  nextSinglePane,
  savePaneLayout,
  type HttpPaneLayout,
  type SinglePaneSide,
} from "./paneLayout.ts";

/** Crisp Burp-inspired icons matching the 2-way and 3-way layout switchers. */
export function SplitColumnsIcon() {
  return (
    <svg width="13" height="12" viewBox="0 0 13 12" fill="currentColor" aria-hidden="true">
      <rect x="1" y="1" width="4.5" height="10" rx="1" />
      <rect x="7.5" y="1" width="4.5" height="10" rx="1" />
    </svg>
  );
}

export function SplitRowsIcon() {
  return (
    <svg width="13" height="12" viewBox="0 0 13 12" fill="currentColor" aria-hidden="true">
      <rect x="1" y="1" width="11" height="4.25" rx="1" />
      <rect x="1" y="6.75" width="11" height="4.25" rx="1" />
    </svg>
  );
}

export function SinglePaneIcon() {
  return (
    <svg width="13" height="12" viewBox="0 0 13 12" fill="currentColor" aria-hidden="true">
      <rect x="1.25" y="1" width="10.5" height="10" rx="1.25" />
    </svg>
  );
}

/**
 * Burp-blue Request/Response pane layout switcher:
 * Side-by-side (||), optional Top/Bottom stacked (=), and Single tabbed pane (■).
 */
export function PaneSwitcher({
  layout,
  onChange,
  singlePane,
  onFlipSingle,
  reqLabel = "Request",
  respLabel = "Response",
  modes = ALL_PANE_LAYOUTS,
}: {
  layout: HttpPaneLayout;
  onChange: (next: HttpPaneLayout) => void;
  singlePane: SinglePaneSide;
  onFlipSingle: () => void;
  reqLabel?: string;
  respLabel?: string;
  modes?: readonly HttpPaneLayout[];
}) {
  const showSide = modes.includes("side");
  const showStack = modes.includes("stack");
  const showSingle = modes.includes("single");
  const isTwoWay = modes.length === 2;

  return (
    <div
      className={`seg pane-switcher blue-switcher${isTwoWay ? " blue-switcher-2way" : ""}`}
      role="group"
      aria-label="Pane layout"
    >
      {layout === "single" && (
        <button
          type="button"
          className="pane-flip-btn"
          onClick={onFlipSingle}
          title={`Switch between ${reqLabel} and ${respLabel} panes`}
        >
          {singlePane === "req" ? `${reqLabel} → ${respLabel.slice(0, 4)}` : `${respLabel} → ${reqLabel.slice(0, 3)}`}
        </button>
      )}
      {showSide && (
        <button
          type="button"
          className={layout === "side" ? "on" : ""}
          aria-pressed={layout === "side"}
          onClick={() => onChange("side")}
          title="Side-by-side panes"
          aria-label="Side-by-side layout"
        >
          <SplitColumnsIcon />
        </button>
      )}
      {showStack && (
        <button
          type="button"
          className={layout === "stack" ? "on" : ""}
          aria-pressed={layout === "stack"}
          onClick={() => onChange("stack")}
          title="Top / bottom stacked panes"
          aria-label="Top bottom layout"
        >
          <SplitRowsIcon />
        </button>
      )}
      {showSingle && (
        <button
          type="button"
          className={layout === "single" ? "on" : ""}
          aria-pressed={layout === "single"}
          onClick={() => onChange("single")}
          title="Single / tabbed pane mode"
          aria-label="Single pane layout"
        >
          <SinglePaneIcon />
        </button>
      )}
    </div>
  );
}

/**
 * 2-way Burp-style blue icon-only switcher for Site map:
 * Split (Contents + Issues side by side) vs Single (Contents only).
 */
export function SiteMapSplitToggle({
  mode,
  issuesCount,
  onChange,
}: {
  mode: "contents" | "split";
  issuesCount?: number;
  onChange: (next: "contents" | "split") => void;
}) {
  const splitTitle =
    issuesCount && issuesCount > 0
      ? `Split view: Contents & Issues (${issuesCount})`
      : "Split view: Contents & Issues";
  return (
    <div className="seg st-mode-switch blue-switcher blue-switcher-2way" role="group" aria-label="Site map view layout">
      <button
        type="button"
        className={mode === "split" ? "on" : ""}
        aria-pressed={mode === "split"}
        onClick={() => onChange("split")}
        title={splitTitle}
        aria-label={splitTitle}
      >
        <SplitColumnsIcon />
      </button>
      <button
        type="button"
        className={mode === "contents" ? "on" : ""}
        aria-pressed={mode === "contents"}
        onClick={() => onChange("contents")}
        title="Single view: Contents / Issues tabs"
        aria-label="Single view: Contents / Issues tabs"
      >
        <SinglePaneIcon />
      </button>
    </div>
  );
}

/** Hook managing persisted Request/Response pane layout + active single-pane side. */
export function usePaneLayout(
  scopeKey: string,
  fallback: HttpPaneLayout = "side",
  allowed: readonly HttpPaneLayout[] = ALL_PANE_LAYOUTS,
) {
  const [layout, setLayoutState] = useState<HttpPaneLayout>(() => loadPaneLayout(scopeKey, fallback, allowed));
  const [singlePane, setSinglePane] = useState<SinglePaneSide>("req");

  const setLayout = useCallback(
    (next: HttpPaneLayout) => {
      if (!allowed.includes(next)) return;
      setLayoutState(next);
      savePaneLayout(scopeKey, next);
    },
    [scopeKey, allowed],
  );

  const flipSingle = useCallback(() => {
    setSinglePane((cur) => nextSinglePane(cur));
  }, []);

  return { layout, setLayout, singlePane, setSinglePane, flipSingle };
}

/**
 * Renders a Request / Response pair using a persisted side / stack / single layout,
 * passing the blue PaneSwitcher into the Response (and Request in single mode) header.
 */
export function HttpPairSplit({
  splitId,
  scopeKey,
  initial = 0.5,
  reqLabel = "Request",
  respLabel = "Response",
  modes = ALL_PANE_LAYOUTS,
  renderRequest,
  renderResponse,
}: {
  splitId: string;
  scopeKey: string;
  initial?: number;
  reqLabel?: string;
  respLabel?: string;
  modes?: readonly HttpPaneLayout[];
  renderRequest: (switcher: ReactNode) => ReactNode;
  renderResponse: (switcher: ReactNode) => ReactNode;
}) {
  const { layout, setLayout, singlePane, flipSingle } = usePaneLayout(scopeKey, "side", modes);
  const switcher = (
    <PaneSwitcher
      layout={layout}
      onChange={setLayout}
      singlePane={singlePane}
      onFlipSingle={flipSingle}
      reqLabel={reqLabel}
      respLabel={respLabel}
      modes={modes}
    />
  );

  if (layout === "single") {
    return (
      <div className="col fill">
        {singlePane === "req" ? renderRequest(switcher) : renderResponse(switcher)}
      </div>
    );
  }

  return (
    <Split id={layout === "stack" ? `${splitId}-stack` : splitId} dir={layout === "stack" ? "col" : "row"} initial={initial}>
      {renderRequest(undefined)}
      {renderResponse(switcher)}
    </Split>
  );
}
