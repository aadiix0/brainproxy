// Compact, single-line "In-Scope Only" quick toggle button placed in global tool subheaders
// (Traffic, Site Map, Organiser, JS Recon, Auth Analyzer, Feed) so users can filter by Target Scope
// in one click without opening a modal.

import { useOptionalApp } from "../store";

interface ScopeToggleProps {
  active: boolean;
  onToggle: () => void;
  className?: string;
}

export function ScopeQuickToggle({ active, onToggle, className = "" }: ScopeToggleProps) {
  const app = useOptionalApp();
  const hasRules = app?.hasScopeRules ?? false;

  const title = active
    ? hasRules
      ? "Showing in-scope items only (click to show all)"
      : "In-scope filter is active — no Target Scope rules configured yet (all hosts match)"
    : hasRules
      ? "Show only items matching Target › Scope rules"
      : "Filter by Target › Scope rules (configure rules in Target › Scope)";

  return (
    <button
      type="button"
      className={`scope-quick-toggle${active ? " on" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={active}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="2" />
        <path d="M8 1v2.2M8 12.8V15M1 8h2.2M12.8 8H15" strokeLinecap="round" />
      </svg>
      <span>In-Scope</span>
    </button>
  );
}
