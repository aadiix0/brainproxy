// Pure persistence helpers for Request/Response pane layout across views.

export type HttpPaneLayout = "side" | "stack" | "single";
export type SinglePaneSide = "req" | "resp";

export const ALL_PANE_LAYOUTS: readonly HttpPaneLayout[] = ["side", "stack", "single"];

const KEY_PREFIX = "brainproxy.panelayout.v1:";

export function normalizePaneLayout(
  raw: unknown,
  fallback: HttpPaneLayout = "side",
  allowed: readonly HttpPaneLayout[] = ALL_PANE_LAYOUTS,
): HttpPaneLayout {
  const safeFallback: HttpPaneLayout = allowed.includes(fallback) ? fallback : (allowed[0] ?? "side");
  if (raw === "side" || raw === "stack" || raw === "single") {
    return allowed.includes(raw) ? raw : safeFallback;
  }
  return safeFallback;
}

export function loadPaneLayout(
  scopeKey: string,
  fallback: HttpPaneLayout = "side",
  allowed: readonly HttpPaneLayout[] = ALL_PANE_LAYOUTS,
): HttpPaneLayout {
  const safeFallback: HttpPaneLayout = allowed.includes(fallback) ? fallback : (allowed[0] ?? "side");
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${scopeKey}`);
    return normalizePaneLayout(raw, safeFallback, allowed);
  } catch {
    return safeFallback;
  }
}

export function savePaneLayout(scopeKey: string, layout: HttpPaneLayout): void {
  try {
    localStorage.setItem(`${KEY_PREFIX}${scopeKey}`, layout);
  } catch {
    /* ignore storage unavailable */
  }
}

export function nextSinglePane(cur: SinglePaneSide): SinglePaneSide {
  return cur === "req" ? "resp" : "req";
}
