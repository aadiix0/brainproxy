// Burp-style Organiser Filter Modal combining all Burp filter sections
// (request type, MIME, status code, tool, search term with regex/case/negative,
// file extension show/hide, annotation, status) with Organiser highlight colors,
// method/status-code expressions, and integrated sort controls.

import { useEffect, useState } from "react";
import {
  DEFAULT_HIDE_EXTENSIONS,
  DEFAULT_ORGANISER_FILTERS,
  DEFAULT_SHOW_EXTENSIONS,
  ORGANISER_COLORS,
  ORGANISER_COLUMNS_META,
  ORGANISER_MIME_TYPES,
  ORGANISER_STATUSES,
  ORGANISER_STATUS_CLASSES,
  ORGANISER_TOOLS,
  hideAllOrganiserFilters,
  type OrganiserColor,
  type OrganiserFilterState,
  type OrganiserMimeType,
  type OrganiserSortKey,
  type OrganiserStatus,
  type OrganiserStatusClass,
} from "./organiser.ts";

export interface OrganiserFilterModalProps {
  open: boolean;
  filters: OrganiserFilterState;
  sort: { key: OrganiserSortKey; desc: boolean };
  onApply: (nextFilters: OrganiserFilterState, nextSort: { key: OrganiserSortKey; desc: boolean }) => void;
  onClose: () => void;
}

const ALL_STATUS_IDS: OrganiserStatus[] = ORGANISER_STATUSES.map((s) => s.id);
const ALL_MIME_IDS: OrganiserMimeType[] = ORGANISER_MIME_TYPES.map((m) => m.id);
const ALL_STATUS_CLASS_IDS: OrganiserStatusClass[] = ORGANISER_STATUS_CLASSES.map((c) => c.id);
const ALL_TOOL_IDS: string[] = ORGANISER_TOOLS.map((t) => t.id);

export function OrganiserFilterModal({ open, filters, sort, onApply, onClose }: OrganiserFilterModalProps) {
  const [draft, setDraft] = useState<OrganiserFilterState>(filters);
  const [draftSort, setDraftSort] = useState<{ key: OrganiserSortKey; desc: boolean }>(sort);
  const [regexError, setRegexError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(filters);
    setDraftSort(sort);
    setRegexError(null);
  }, [open, filters, sort]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isStatusChecked = (id: OrganiserStatus): boolean => {
    if (draft.hideAllStatuses) return false;
    return draft.statuses.length === 0 || draft.statuses.includes(id);
  };

  const toggleStatus = (id: OrganiserStatus) => {
    setDraft((prev) => {
      const current = prev.hideAllStatuses
        ? []
        : prev.statuses.length === 0
          ? [...ALL_STATUS_IDS]
          : [...prev.statuses];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      if (next.length === 0) return { ...prev, statuses: [], hideAllStatuses: true };
      if (next.length === ALL_STATUS_IDS.length) return { ...prev, statuses: [], hideAllStatuses: false };
      return { ...prev, statuses: next, hideAllStatuses: false };
    });
  };

  const isMimeChecked = (id: OrganiserMimeType): boolean => {
    if (draft.mimeTypes === undefined) return true;
    return draft.mimeTypes.includes(id);
  };

  const toggleMime = (id: OrganiserMimeType) => {
    setDraft((prev) => {
      const current = prev.mimeTypes === undefined ? [...ALL_MIME_IDS] : [...prev.mimeTypes];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      return { ...prev, mimeTypes: next.length === ALL_MIME_IDS.length ? undefined : next };
    });
  };

  const isStatusClassChecked = (id: OrganiserStatusClass): boolean => {
    if (draft.statusClasses === undefined) return true;
    return draft.statusClasses.includes(id);
  };

  const toggleStatusClass = (id: OrganiserStatusClass) => {
    setDraft((prev) => {
      const current = prev.statusClasses === undefined ? [...ALL_STATUS_CLASS_IDS] : [...prev.statusClasses];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      return { ...prev, statusClasses: next.length === ALL_STATUS_CLASS_IDS.length ? undefined : next };
    });
  };

  const isToolChecked = (id: string): boolean => {
    if (draft.tools === undefined) return true;
    return draft.tools.includes(id);
  };

  const toggleTool = (id: string) => {
    setDraft((prev) => {
      const current = prev.tools === undefined ? [...ALL_TOOL_IDS] : [...prev.tools];
      const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
      return { ...prev, tools: next.length === ALL_TOOL_IDS.length ? undefined : next };
    });
  };

  const toggleColor = (id: OrganiserColor) => {
    setDraft((prev) => ({
      ...prev,
      colors: prev.colors.includes(id) ? prev.colors.filter((c) => c !== id) : [...prev.colors, id],
    }));
  };

  const handleApply = () => {
    if (draft.searchRegex && draft.searchTerm?.trim()) {
      try {
        new RegExp(draft.searchTerm, draft.searchCaseSensitive ? "" : "i");
      } catch (err) {
        setRegexError(err instanceof Error ? err.message : "Invalid regular expression");
        return;
      }
    }
    setRegexError(null);
    onApply(draft, draftSort);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Organiser filter"
      onMouseDown={onClose}
    >
      <div className="modal-box org-filter-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="row gap-sm">
            <span className="org-filter-modal-title">Organiser filter</span>
          </div>
          <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="org-filter-modal-body">
          {/* Top 4-column Burp grid */}
          <div className="org-filter-row org-filter-row-top">
            <fieldset className="org-filter-fieldset">
              <legend>Filter by request type</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.onlyInScope}
                  onChange={(e) => setDraft((d) => ({ ...d, onlyInScope: e.target.checked }))}
                />
                <span>Show only in-scope items</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.onlyWithResponse}
                  onChange={(e) => setDraft((d) => ({ ...d, onlyWithResponse: e.target.checked }))}
                />
                <span>Hide items without responses</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.onlyParameterized === true}
                  onChange={(e) => setDraft((d) => ({ ...d, onlyParameterized: e.target.checked }))}
                />
                <span>Show only parameterized requests</span>
              </label>
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by MIME type</legend>
              <div className="org-filter-2col">
                {ORGANISER_MIME_TYPES.map((m) => (
                  <label key={m.id} className="check">
                    <input
                      type="checkbox"
                      checked={isMimeChecked(m.id)}
                      onChange={() => toggleMime(m.id)}
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by status code</legend>
              {ORGANISER_STATUS_CLASSES.map((sc) => (
                <label key={sc.id} className="check">
                  <input
                    type="checkbox"
                    checked={isStatusClassChecked(sc.id)}
                    onChange={() => toggleStatusClass(sc.id)}
                  />
                  <span>{sc.label}</span>
                </label>
              ))}
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by tool</legend>
              <div className="org-filter-2col">
                {ORGANISER_TOOLS.map((t) => (
                  <label key={t.id} className="check">
                    <input
                      type="checkbox"
                      checked={isToolChecked(t.id)}
                      onChange={() => toggleTool(t.id)}
                    />
                    <span>{t.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {/* Bottom 4-column Burp grid */}
          <div className="org-filter-row org-filter-row-bottom">
            <fieldset className="org-filter-fieldset">
              <legend>Filter by search term</legend>
              <input
                className="input mono"
                placeholder="Search request, response, URL, notes…"
                value={draft.searchTerm ?? ""}
                onChange={(e) => {
                  setRegexError(null);
                  setDraft((d) => ({ ...d, searchTerm: e.target.value }));
                }}
              />
              {regexError && <div className="error small">{regexError}</div>}
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.searchRegex === true}
                  onChange={(e) => {
                    setRegexError(null);
                    setDraft((d) => ({ ...d, searchRegex: e.target.checked }));
                  }}
                />
                <span>Regex</span>
              </label>
              <div className="org-filter-inline-checks">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.searchCaseSensitive === true}
                    onChange={(e) => setDraft((d) => ({ ...d, searchCaseSensitive: e.target.checked }))}
                  />
                  <span>Case sensitive</span>
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.searchNegative === true}
                    onChange={(e) => setDraft((d) => ({ ...d, searchNegative: e.target.checked }))}
                  />
                  <span>Negative search</span>
                </label>
              </div>
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by file extension</legend>
              <div className="org-filter-ext-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.showExtensionsEnabled === true}
                    onChange={(e) => setDraft((d) => ({ ...d, showExtensionsEnabled: e.target.checked }))}
                  />
                  <span>Show only:</span>
                </label>
                <input
                  className="input mono"
                  value={draft.showExtensions ?? DEFAULT_SHOW_EXTENSIONS}
                  onChange={(e) => setDraft((d) => ({ ...d, showExtensions: e.target.value }))}
                  placeholder="asp,aspx,jsp,php"
                />
              </div>
              <div className="org-filter-ext-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.hideExtensionsEnabled === true}
                    onChange={(e) => setDraft((d) => ({ ...d, hideExtensionsEnabled: e.target.checked }))}
                  />
                  <span>Hide:</span>
                </label>
                <input
                  className="input mono"
                  value={draft.hideExtensions ?? DEFAULT_HIDE_EXTENSIONS}
                  onChange={(e) => setDraft((d) => ({ ...d, hideExtensions: e.target.value }))}
                  placeholder="js,gif,jpg,png,css"
                />
              </div>
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by annotation</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.onlyWithNotes}
                  onChange={(e) => setDraft((d) => ({ ...d, onlyWithNotes: e.target.checked }))}
                />
                <span>Show only items with notes</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.onlyHighlighted === true}
                  onChange={(e) => setDraft((d) => ({ ...d, onlyHighlighted: e.target.checked }))}
                />
                <span>Show only highlighted items</span>
              </label>
              <div className="org-filter-swatches" role="group" aria-label="Filter by highlight colour">
                {ORGANISER_COLORS.filter((c) => c.id !== "none").map((c) => {
                  const on = draft.colors.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`org-filter-swatch-btn${on ? " on" : ""}`}
                      onClick={() => toggleColor(c.id)}
                      title={`Highlight: ${c.label}`}
                      aria-label={`Highlight ${c.label}`}
                      aria-pressed={on}
                    >
                      <span className="org-color-swatch" style={{ background: c.hex, borderColor: c.hex }} />
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="org-filter-fieldset">
              <legend>Filter by status</legend>
              <div className="org-filter-2col">
                {ORGANISER_STATUSES.map((s) => (
                  <label key={s.id} className="check">
                    <input
                      type="checkbox"
                      checked={isStatusChecked(s.id)}
                      onChange={() => toggleStatus(s.id)}
                    />
                    <span>{s.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {/* Combined extra Organiser filters (Method, exact code expr) + Sort controls */}
          <div className="org-filter-extras-row">
            <fieldset className="org-filter-fieldset org-filter-extras-box">
              <legend>Additional filters &amp; sort</legend>
              <div className="org-filter-extras-grid">
                <label className="org-filter-extra-field">
                  <span className="muted small">Method</span>
                  <input
                    className="input mono"
                    placeholder="e.g. GET, POST"
                    value={draft.method}
                    onChange={(e) => setDraft((d) => ({ ...d, method: e.target.value }))}
                  />
                </label>
                <label className="org-filter-extra-field">
                  <span className="muted small">Exact status code</span>
                  <input
                    className="input mono"
                    placeholder="e.g. 200, 401-403"
                    value={draft.statusCode}
                    onChange={(e) => setDraft((d) => ({ ...d, statusCode: e.target.value }))}
                  />
                </label>
                <label className="org-filter-extra-field">
                  <span className="muted small">Sort by</span>
                  <select
                    className="input"
                    value={draftSort.key}
                    onChange={(e) => setDraftSort((s) => ({ ...s, key: e.target.value as OrganiserSortKey }))}
                  >
                    {ORGANISER_COLUMNS_META.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="org-filter-extra-field">
                  <span className="muted small">Direction</span>
                  <select
                    className="input"
                    value={draftSort.desc ? "desc" : "asc"}
                    onChange={(e) => setDraftSort((s) => ({ ...s, desc: e.target.value === "desc" }))}
                  >
                    <option value="desc">Descending (Z→A / 9→0)</option>
                    <option value="asc">Ascending (A→Z / 0→9)</option>
                  </select>
                </label>
              </div>
            </fieldset>
          </div>
        </div>

        <div className="org-filter-modal-foot">
          <div className="row gap-sm">
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRegexError(null);
                setDraft({ ...DEFAULT_ORGANISER_FILTERS });
              }}
            >
              Show all
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRegexError(null);
                setDraft(hideAllOrganiserFilters());
              }}
            >
              Hide all
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRegexError(null);
                setDraft(filters);
                setDraftSort(sort);
              }}
            >
              Revert changes
            </button>
          </div>
          <div className="row gap-sm">
            <button type="button" className="btn small" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn primary small" onClick={handleApply}>
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
