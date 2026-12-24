// Inspector drawer for Replay (Burp-aligned): collapsible accordions for Selection Decoder,
// Request Attributes (Method, Path, Protocol, Target host/port/TLS), Query Parameters, Body
// Parameters (urlencoded, JSON, XML, multipart), Request Cookies, Request Headers, Response
// Headers (with standard descriptions & filter), and Response Cookies (structured Set-Cookie).

import { useEffect, useMemo, useState } from "react";
import {
  buildTargetUrl,
  describeHeader,
  inspectSelection,
  moveHeader,
  moveQueryParam,
  parseRequestMessage,
  parseResponseMessage,
  parseTargetParts,
  removeBodyParamAt,
  removeCookieAt,
  removeHeaderAt,
  removeQueryParam,
  setRequestAttributes,
  upsertBodyParam,
  upsertCookie,
  upsertHeader,
  upsertQueryParam,
  type BodyParamItem,
  type DecodedCandidate,
  type HeaderItem,
  type ParamItem,
  type ParsedRequest,
  type ParsedResponse,
  type SetCookieItem,
} from "./httpMessage.ts";

export interface RepeaterInspectorProps {
  requestRaw: string;
  onRequestChange?: (newRaw: string) => void;
  responseRaw?: string;
  target?: string;
  onTargetChange?: (newTarget: string) => void;
  selectedText?: string;
  selectionOrigin?: "req" | "resp";
  canApplySelection?: boolean;
  onApplySelection?: (replacement: string) => void;
  skipLengthUpdate?: boolean;
  dockLayout?: "tabs" | "stacked";
  onToggleDock?: () => void;
  onClose?: () => void;
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"];
const VERSIONS = ["HTTP/1.1", "HTTP/2", "HTTP/3", "HTTP/1.0"];

function IconDockTabs() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2.6" y="3.8" width="2.3" height="8.4" rx="0.5" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function IconDockStacked() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <line x1="10" y1="2.5" x2="10" y2="13.5" stroke="currentColor" strokeWidth="1.3" />
      <rect x="11.1" y="3.8" width="2.3" height="8.4" rx="0.5" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function IconExpandAll() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <line x1="2.5" y1="2.5" x2="13.5" y2="2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="2.5" y1="13.5" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.5 6.8L8 4.3L10.5 6.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 9.2L8 11.7L10.5 9.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconCollapseAll() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <line x1="2.5" y1="8" x2="13.5" y2="8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.5 3.3L8 5.8L10.5 3.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 12.7L8 10.2L10.5 12.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function AccordionHeader({
  title,
  count,
  open,
  highlight,
  badge,
  onClick,
}: {
  title: string;
  count?: number;
  open: boolean;
  highlight?: boolean;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`accordion-header${highlight ? " highlight" : ""}`}
      aria-expanded={open}
      onClick={onClick}
    >
      <span className="accordion-title">
        {title}
        {badge && <span className="insp-kind-badge">{badge}</span>}
      </span>
      <span className="accordion-right">
        {count !== undefined && <span className="insp-count-pill mono">{count}</span>}
        <svg
          className={`accordion-chevron${open ? " open" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path d="M2.5 4.25L6 7.75L9.5 4.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </button>
  );
}

function EditableKeyCell({
  value,
  onCommit,
  placeholder,
}: {
  value: string;
  onCommit: (next: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  return (
    <input
      className="inspector-input mono"
      placeholder={placeholder}
      value={editing ? draft : value}
      onFocus={() => {
        setDraft(value);
        setEditing(true);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (next.trim() && next.trim() !== value) {
          onCommit(next.trim());
        }
      }}
      onBlur={() => {
        setEditing(false);
        const cleaned = draft.trim();
        if (cleaned && cleaned !== value) onCommit(cleaned);
        else setDraft(value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setDraft(value);
          setEditing(false);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function RepeaterInspector({
  requestRaw,
  onRequestChange,
  responseRaw = "",
  target = "",
  onTargetChange,
  selectedText = "",
  selectionOrigin,
  canApplySelection,
  onApplySelection,
  skipLengthUpdate = false,
  dockLayout,
  onToggleDock,
  onClose,
}: RepeaterInspectorProps) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    selection: true,
    attributes: true,
    query: true,
    body: true,
    cookies: true,
    headers: false,
    respHeaders: false,
    respCookies: false,
  });

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllSections = (open: boolean) => {
    setOpenSections({
      selection: open,
      attributes: open,
      query: open,
      body: open,
      cookies: open,
      headers: open,
      respHeaders: open,
      respCookies: open,
    });
  };

  const parsedReq: ParsedRequest = useMemo(() => parseRequestMessage(requestRaw), [requestRaw]);
  const parsedResp: ParsedResponse | null = useMemo(
    () => (responseRaw ? parseResponseMessage(responseRaw) : null),
    [responseRaw],
  );
  const targetParts = useMemo(() => parseTargetParts(target), [target]);
  const [targetDraft, setTargetDraft] = useState(() => ({
    scheme: targetParts.scheme,
    host: targetParts.host,
    port: targetParts.port,
  }));
  const [editingTarget, setEditingTarget] = useState(false);

  useEffect(() => {
    if (!editingTarget) {
      setTargetDraft({
        scheme: targetParts.scheme,
        host: targetParts.host,
        port: targetParts.port,
      });
    }
  }, [targetParts.scheme, targetParts.host, targetParts.port, editingTarget]);

  const [customMethodMode, setCustomMethodMode] = useState(() => !METHODS.includes(parsedReq.method));
  useEffect(() => {
    if (!METHODS.includes(parsedReq.method)) setCustomMethodMode(true);
  }, [parsedReq.method]);

  const decodedCandidates: DecodedCandidate[] = useMemo(
    () => (selectedText.trim() ? inspectSelection(selectedText) : []),
    [selectedText],
  );

  // Filters
  const [reqHeaderFilter, setReqHeaderFilter] = useState("");
  const [respHeaderFilter, setRespHeaderFilter] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Inline add states
  const [newQueryName, setNewQueryName] = useState("");
  const [newQueryVal, setNewQueryVal] = useState("");
  const [addingQuery, setAddingQuery] = useState(false);

  const [newBodyName, setNewBodyName] = useState("");
  const [newBodyVal, setNewBodyVal] = useState("");
  const [addingBody, setAddingBody] = useState(false);

  const [newHeaderName, setNewHeaderName] = useState("");
  const [newHeaderVal, setNewHeaderVal] = useState("");
  const [addingHeader, setAddingHeader] = useState(false);

  const [newCookieName, setNewCookieName] = useState("");
  const [newCookieVal, setNewCookieVal] = useState("");
  const [addingCookie, setAddingCookie] = useState(false);

  const isEditable = !!onRequestChange;
  const bodyOpts = { skipLengthUpdate };
  const hasContent = !!requestRaw.trim() || !!responseRaw.trim() || !!selectedText.trim();

  const copyQuick = (id: string, val: string) => {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200);
    }, () => {});
  };

  const commitTargetDraft = (next: { scheme: "http" | "https"; host: string; port: string }) => {
    setTargetDraft(next);
    if (!onTargetChange) return;
    if (!next.host.trim()) {
      onTargetChange("");
      return;
    }
    const built = buildTargetUrl(next.scheme, next.host, next.port);
    if (built) onTargetChange(built);
  };

  const filteredReqHeaders = parsedReq.headers.filter(
    (h) => !reqHeaderFilter || h.name.toLowerCase().includes(reqHeaderFilter.toLowerCase()) || h.value.toLowerCase().includes(reqHeaderFilter.toLowerCase()),
  );
  const filteredRespHeaders = (parsedResp?.headers ?? []).filter(
    (h) => !respHeaderFilter || h.name.toLowerCase().includes(respHeaderFilter.toLowerCase()) || h.value.toLowerCase().includes(respHeaderFilter.toLowerCase()),
  );

  const rawBodyEditable = parsedReq.bodyKind === "urlencoded" || parsedReq.bodyKind === "json" || parsedReq.bodyKind === "xml" || parsedReq.bodyKind === "multipart" || parsedReq.bodyKind === "empty";

  return (
    <div className="drawer-panel">
      <div className="drawer-head">
        <div className="drawer-head-title">
          <span>Inspector</span>
        </div>
        <div className="drawer-head-actions">
          {onToggleDock && (
            <div className="insp-seg-toggle" role="group" aria-label="Drawer layout">
              <button
                type="button"
                className={`insp-seg-btn${dockLayout !== "stacked" ? " active" : ""}`}
                onClick={() => {
                  if (dockLayout === "stacked") onToggleDock();
                }}
                title="Tabbed drawer (one panel at a time)"
                aria-label="Tabbed drawer"
                aria-pressed={dockLayout !== "stacked"}
              >
                <IconDockTabs />
              </button>
              <button
                type="button"
                className={`insp-seg-btn${dockLayout === "stacked" ? " active" : ""}`}
                onClick={() => {
                  if (dockLayout !== "stacked") onToggleDock();
                }}
                title="Stacked drawer (Inspector + Notes)"
                aria-label="Stacked drawer"
                aria-pressed={dockLayout === "stacked"}
              >
                <IconDockStacked />
              </button>
            </div>
          )}
          <button
            type="button"
            className="icon-btn tiny"
            onClick={() => setAllSections(true)}
            title="Expand all sections"
            aria-label="Expand all sections"
          >
            <IconExpandAll />
          </button>
          <button
            type="button"
            className="icon-btn tiny"
            onClick={() => setAllSections(false)}
            title="Collapse all sections"
            aria-label="Collapse all sections"
          >
            <IconCollapseAll />
          </button>
          {onClose && (
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onClose}
              title="Close inspector"
              aria-label="Close inspector"
            >
              <IconClose />
            </button>
          )}
        </div>
      </div>

      <div className="drawer-scroll">
        {!hasContent ? (
          <div className="inspector-empty-state">
            <div className="empty-inspector-title">Inspector</div>
            <div className="empty-inspector-desc">
              Analyse request attributes, query and body parameters, cookies, headers, and live decoded selections. Highlight any text to inspect or transform it.
            </div>
          </div>
        ) : (
          <>
            {/* Live Selection Decoder */}
            {selectedText.trim() && (
              <div className="inspector-accordion">
                <AccordionHeader
                  title={`Selection Decoded${selectionOrigin ? ` · ${selectionOrigin === "req" ? "Request" : "Response"}` : ""}`}
                  count={decodedCandidates.length}
                  open={!!openSections.selection}
                  highlight
                  onClick={() => toggleSection("selection")}
                />
                {openSections.selection && (
                  <div className="accordion-body">
                    <div className="insp-selection-meta mono">
                      Selected {selectedText.length} chars: &quot;{selectedText.slice(0, 42)}{selectedText.length > 42 ? "…" : ""}&quot;
                    </div>
                    {decodedCandidates.length === 0 ? (
                      <div className="muted italic small">No alternate encodings detected</div>
                    ) : (
                      <div className="insp-decoded-list">
                        {decodedCandidates.map((cand) => (
                          <div key={cand.id} className="decoded-card">
                            <div className="decoded-header">
                              <span className="decoded-label">{cand.label}</span>
                              <div className="decoded-actions">
                                <button
                                  type="button"
                                  className="btn tiny"
                                  onClick={() => copyQuick(`dec-${cand.id}`, cand.value)}
                                >
                                  {copiedId === `dec-${cand.id}` ? "Copied" : "Copy"}
                                </button>
                                {isEditable && (canApplySelection ?? true) && cand.applicableToEdit && onApplySelection && (
                                  <button
                                    type="button"
                                    className="btn tiny primary"
                                    onClick={() => onApplySelection(cand.value)}
                                    title="Replace the highlighted selection in the Request editor with this value"
                                  >
                                    Apply
                                  </button>
                                )}
                              </div>
                            </div>
                            <pre className="decoded-value mono">{cand.value}</pre>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Request Attributes */}
            <div className="inspector-accordion">
              <AccordionHeader
                title="Request Attributes"
                count={4}
                open={!!openSections.attributes}
                onClick={() => toggleSection("attributes")}
              />
              {openSections.attributes && (
                <div className="accordion-body">
                  <table className="inspector-table">
                    <tbody>
                      <tr>
                        <td className="key-col">Method</td>
                        <td className="val-col">
                          {isEditable ? (
                            <div className="insp-method-wrap">
                              <select
                                className="inspector-input mono"
                                aria-label="HTTP method"
                                value={!customMethodMode && METHODS.includes(parsedReq.method) ? parsedReq.method : "__custom"}
                                onChange={(e) => {
                                  if (e.target.value === "__custom") {
                                    setCustomMethodMode(true);
                                  } else {
                                    setCustomMethodMode(false);
                                    onRequestChange!(setRequestAttributes(requestRaw, { method: e.target.value }));
                                  }
                                }}
                              >
                                {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                                <option value="__custom">Custom…</option>
                              </select>
                              {(customMethodMode || !METHODS.includes(parsedReq.method)) && (
                                <input
                                  className="inspector-input mono insp-method-custom"
                                  aria-label="Custom HTTP method"
                                  placeholder="PROPFIND"
                                  value={parsedReq.method}
                                  onChange={(e) => {
                                    const next = e.target.value.toUpperCase().replace(/\s+/g, "");
                                    if (next) onRequestChange!(setRequestAttributes(requestRaw, { method: next }));
                                  }}
                                />
                              )}
                            </div>
                          ) : (
                            <span className="mono">{parsedReq.method}</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="key-col">Target path</td>
                        <td className="val-col">
                          {isEditable ? (
                            <input
                              className="inspector-input mono"
                              aria-label="Request path"
                              value={parsedReq.target}
                              onChange={(e) => onRequestChange!(setRequestAttributes(requestRaw, { target: e.target.value }))}
                            />
                          ) : (
                            <span className="mono break-all">{parsedReq.target}</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="key-col">Protocol</td>
                        <td className="val-col">
                          {isEditable ? (
                            <select
                              className="inspector-input mono"
                              aria-label="HTTP version"
                              value={VERSIONS.includes(parsedReq.version) ? parsedReq.version : "HTTP/1.1"}
                              onChange={(e) => onRequestChange!(setRequestAttributes(requestRaw, { version: e.target.value }))}
                            >
                              {VERSIONS.map((v) => <option key={v} value={v}>{v}</option>)}
                            </select>
                          ) : (
                            <span className="mono">{parsedReq.version}</span>
                          )}
                        </td>
                      </tr>
                      {onTargetChange && (
                        <>
                          <tr>
                            <td className="key-col">Target Host</td>
                            <td className="val-col">
                              <input
                                className="inspector-input mono"
                                placeholder="example.com"
                                value={targetDraft.host}
                                onFocus={() => setEditingTarget(true)}
                                onBlur={() => setEditingTarget(false)}
                                onChange={(e) => commitTargetDraft({ ...targetDraft, host: e.target.value })}
                              />
                            </td>
                          </tr>
                          <tr>
                            <td className="key-col">Port / TLS</td>
                            <td className="val-col">
                              <div className="insp-inline-pair">
                                <input
                                  className="inspector-input mono insp-port-input"
                                  placeholder={targetDraft.scheme === "https" ? "443" : "80"}
                                  value={targetDraft.port}
                                  onFocus={() => setEditingTarget(true)}
                                  onBlur={() => setEditingTarget(false)}
                                  onChange={(e) => commitTargetDraft({ ...targetDraft, port: e.target.value })}
                                />
                                <label className="check small">
                                  <input
                                    type="checkbox"
                                    checked={targetDraft.scheme === "https"}
                                    onChange={(e) => commitTargetDraft({ ...targetDraft, scheme: e.target.checked ? "https" : "http" })}
                                  />
                                  HTTPS
                                </label>
                              </div>
                            </td>
                          </tr>
                        </>
                      )}
                      <tr>
                        <td className="key-col">Body</td>
                        <td className="val-col muted">{parsedReq.bodyKind} · {parsedReq.bodyBytes} bytes</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Query Parameters */}
            <div className="inspector-accordion">
              <AccordionHeader
                title="Query Parameters"
                count={parsedReq.queryParams.length}
                open={!!openSections.query}
                onClick={() => toggleSection("query")}
              />
              {openSections.query && (
                <div className="accordion-body">
                  {parsedReq.queryParams.length === 0 && !addingQuery ? (
                    <div className="muted italic small">No query parameters</div>
                  ) : (
                    <table className="inspector-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Value</th>
                          {isEditable && <th className="action-col-th" />}
                        </tr>
                      </thead>
                      <tbody>
                        {parsedReq.queryParams.map((param: ParamItem) => (
                          <tr key={param.index}>
                            <td className="key-col mono">
                              {isEditable ? (
                                <input
                                  className="inspector-input mono"
                                  value={param.name}
                                  onChange={(e) => onRequestChange!(upsertQueryParam(requestRaw, param.index, e.target.value, param.value))}
                                />
                              ) : (
                                param.name
                              )}
                            </td>
                            <td className="val-col mono">
                              {isEditable ? (
                                <input
                                  className="inspector-input mono"
                                  value={param.value}
                                  onChange={(e) => onRequestChange!(upsertQueryParam(requestRaw, param.index, param.name, e.target.value))}
                                />
                              ) : (
                                param.value
                              )}
                            </td>
                            {isEditable && (
                              <td className="action-col">
                                <button
                                  type="button"
                                  className="insp-mini-btn"
                                  disabled={param.index === 0}
                                  onClick={() => onRequestChange!(moveQueryParam(requestRaw, param.index, -1))}
                                  title="Move up"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  className="insp-mini-btn"
                                  disabled={param.index === parsedReq.queryParams.length - 1}
                                  onClick={() => onRequestChange!(moveQueryParam(requestRaw, param.index, 1))}
                                  title="Move down"
                                >
                                  ↓
                                </button>
                                <button
                                  type="button"
                                  className="remove-btn"
                                  onClick={() => onRequestChange!(removeQueryParam(requestRaw, param.index))}
                                  title="Delete parameter"
                                >
                                  ×
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {isEditable && (
                    <div className="insp-add-wrap">
                      {addingQuery ? (
                        <div className="insp-add-row">
                          <input className="inspector-input mono" placeholder="Name" value={newQueryName} onChange={(e) => setNewQueryName(e.target.value)} />
                          <input className="inspector-input mono" placeholder="Value" value={newQueryVal} onChange={(e) => setNewQueryVal(e.target.value)} />
                          <button
                            type="button"
                            className="btn tiny primary"
                            onClick={() => {
                              if (newQueryName) {
                                onRequestChange!(upsertQueryParam(requestRaw, null, newQueryName, newQueryVal));
                                setNewQueryName("");
                                setNewQueryVal("");
                                setAddingQuery(false);
                              }
                            }}
                          >
                            Add
                          </button>
                          <button type="button" className="btn tiny" onClick={() => setAddingQuery(false)}>Cancel</button>
                        </div>
                      ) : (
                        <button type="button" className="link small" onClick={() => setAddingQuery(true)}>+ Add query parameter</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Body Parameters */}
            <div className="inspector-accordion">
              <AccordionHeader
                title="Body Parameters"
                count={parsedReq.bodyParams.length}
                badge={parsedReq.bodyKind !== "empty" ? parsedReq.bodyKind : undefined}
                open={!!openSections.body}
                onClick={() => toggleSection("body")}
              />
              {openSections.body && (
                <div className="accordion-body">
                  {parsedReq.bodyParams.length === 0 && !addingBody ? (
                    <div className="muted italic small">
                      {parsedReq.bodyKind === "empty" ? "No body content" : "No structured body parameters"}
                    </div>
                  ) : (
                    <table className="inspector-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Value</th>
                          {isEditable && rawBodyEditable && <th className="action-col-th" />}
                        </tr>
                      </thead>
                      <tbody>
                        {parsedReq.bodyParams.map((param: BodyParamItem) => (
                          <tr key={`${param.index}-${param.kind}`}>
                            <td className="key-col mono">
                              {isEditable && rawBodyEditable ? (
                                <EditableKeyCell
                                  value={param.name}
                                  placeholder="name"
                                  onCommit={(nextName) => onRequestChange!(upsertBodyParam(requestRaw, param.index, nextName, param.value, bodyOpts))}
                                />
                              ) : (
                                param.name
                              )}
                            </td>
                            <td className="val-col mono">
                              {isEditable && rawBodyEditable ? (
                                <input
                                  className="inspector-input mono"
                                  value={param.value}
                                  onChange={(e) => onRequestChange!(upsertBodyParam(requestRaw, param.index, param.name, e.target.value, bodyOpts))}
                                />
                              ) : (
                                <span className="break-all">{param.value}</span>
                              )}
                            </td>
                            {isEditable && rawBodyEditable && (
                              <td className="action-col">
                                <button
                                  type="button"
                                  className="remove-btn"
                                  onClick={() => onRequestChange!(removeBodyParamAt(requestRaw, param.index, bodyOpts))}
                                  title="Delete parameter"
                                >
                                  ×
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {isEditable && rawBodyEditable && (
                    <div className="insp-add-wrap">
                      {addingBody ? (
                        <div className="insp-add-row">
                          <input className="inspector-input mono" placeholder="Name" value={newBodyName} onChange={(e) => setNewBodyName(e.target.value)} />
                          <input className="inspector-input mono" placeholder="Value" value={newBodyVal} onChange={(e) => setNewBodyVal(e.target.value)} />
                          <button
                            type="button"
                            className="btn tiny primary"
                            onClick={() => {
                              if (newBodyName) {
                                onRequestChange!(upsertBodyParam(requestRaw, null, newBodyName, newBodyVal, bodyOpts));
                                setNewBodyName("");
                                setNewBodyVal("");
                                setAddingBody(false);
                              }
                            }}
                          >
                            Add
                          </button>
                          <button type="button" className="btn tiny" onClick={() => setAddingBody(false)}>Cancel</button>
                        </div>
                      ) : (
                        <button type="button" className="link small" onClick={() => setAddingBody(true)}>+ Add body parameter</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Request Cookies */}
            <div className="inspector-accordion">
              <AccordionHeader
                title="Request Cookies"
                count={parsedReq.cookies.length}
                open={!!openSections.cookies}
                onClick={() => toggleSection("cookies")}
              />
              {openSections.cookies && (
                <div className="accordion-body">
                  {parsedReq.cookies.length === 0 && !addingCookie ? (
                    <div className="muted italic small">No cookies</div>
                  ) : (
                    <table className="inspector-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Value</th>
                          {isEditable && <th className="action-col-th" />}
                        </tr>
                      </thead>
                      <tbody>
                        {parsedReq.cookies.map((cookie: ParamItem) => (
                          <tr key={cookie.index}>
                            <td className="key-col mono">
                              {isEditable ? (
                                <input
                                  className="inspector-input mono"
                                  value={cookie.name}
                                  onChange={(e) => onRequestChange!(upsertCookie(requestRaw, cookie.index, e.target.value, cookie.value))}
                                />
                              ) : (
                                cookie.name
                              )}
                            </td>
                            <td className="val-col mono">
                              {isEditable ? (
                                <input
                                  className="inspector-input mono"
                                  value={cookie.value}
                                  onChange={(e) => onRequestChange!(upsertCookie(requestRaw, cookie.index, cookie.name, e.target.value))}
                                />
                              ) : (
                                cookie.value
                              )}
                            </td>
                            {isEditable && (
                              <td className="action-col">
                                <button
                                  type="button"
                                  className="remove-btn"
                                  onClick={() => onRequestChange!(removeCookieAt(requestRaw, cookie.index))}
                                  title="Delete cookie"
                                >
                                  ×
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {isEditable && (
                    <div className="insp-add-wrap">
                      {addingCookie ? (
                        <div className="insp-add-row">
                          <input className="inspector-input mono" placeholder="Cookie name" value={newCookieName} onChange={(e) => setNewCookieName(e.target.value)} />
                          <input className="inspector-input mono" placeholder="Value" value={newCookieVal} onChange={(e) => setNewCookieVal(e.target.value)} />
                          <button
                            type="button"
                            className="btn tiny primary"
                            onClick={() => {
                              if (newCookieName) {
                                onRequestChange!(upsertCookie(requestRaw, null, newCookieName, newCookieVal));
                                setNewCookieName("");
                                setNewCookieVal("");
                                setAddingCookie(false);
                              }
                            }}
                          >
                            Add
                          </button>
                          <button type="button" className="btn tiny" onClick={() => setAddingCookie(false)}>Cancel</button>
                        </div>
                      ) : (
                        <button type="button" className="link small" onClick={() => setAddingCookie(true)}>+ Add cookie</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Request Headers */}
            <div className="inspector-accordion">
              <AccordionHeader
                title="Request Headers"
                count={parsedReq.headers.length}
                open={!!openSections.headers}
                onClick={() => toggleSection("headers")}
              />
              {openSections.headers && (
                <div className="accordion-body">
                  {parsedReq.headers.length > 4 && (
                    <input
                      className="inspector-input insp-filter-input"
                      placeholder="Filter headers…"
                      value={reqHeaderFilter}
                      onChange={(e) => setReqHeaderFilter(e.target.value)}
                    />
                  )}
                  <table className="inspector-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Value</th>
                        {isEditable && <th className="action-col-th" />}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReqHeaders.map((h: HeaderItem) => (
                        <tr key={h.index}>
                          <td className="key-col mono">
                            {isEditable ? (
                              <EditableKeyCell
                                value={h.name}
                                placeholder="Header"
                                onCommit={(nextName) => onRequestChange!(upsertHeader(requestRaw, h.index, nextName, h.value))}
                              />
                            ) : (
                              h.name
                            )}
                          </td>
                          <td className="val-col mono">
                            {isEditable ? (
                              <input
                                className="inspector-input mono"
                                value={h.value}
                                onChange={(e) => onRequestChange!(upsertHeader(requestRaw, h.index, h.name, e.target.value))}
                              />
                            ) : (
                              h.value
                            )}
                          </td>
                          {isEditable && (
                            <td className="action-col">
                              <button
                                type="button"
                                className="insp-mini-btn"
                                disabled={h.index === 0}
                                onClick={() => onRequestChange!(moveHeader(requestRaw, h.index, -1))}
                                title="Move up"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="insp-mini-btn"
                                disabled={h.index === parsedReq.headers.length - 1}
                                onClick={() => onRequestChange!(moveHeader(requestRaw, h.index, 1))}
                                title="Move down"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="remove-btn"
                                onClick={() => onRequestChange!(removeHeaderAt(requestRaw, h.index))}
                                title="Delete header"
                              >
                                ×
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {isEditable && (
                    <div className="insp-add-wrap">
                      {addingHeader ? (
                        <div className="insp-add-row">
                          <input className="inspector-input mono" placeholder="Header name" value={newHeaderName} onChange={(e) => setNewHeaderName(e.target.value)} />
                          <input className="inspector-input mono" placeholder="Value" value={newHeaderVal} onChange={(e) => setNewHeaderVal(e.target.value)} />
                          <button
                            type="button"
                            className="btn tiny primary"
                            onClick={() => {
                              if (newHeaderName) {
                                onRequestChange!(upsertHeader(requestRaw, null, newHeaderName, newHeaderVal));
                                setNewHeaderName("");
                                setNewHeaderVal("");
                                setAddingHeader(false);
                              }
                            }}
                          >
                            Add
                          </button>
                          <button type="button" className="btn tiny" onClick={() => setAddingHeader(false)}>Cancel</button>
                        </div>
                      ) : (
                        <button type="button" className="link small" onClick={() => setAddingHeader(true)}>+ Add header</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Response Headers */}
            {parsedResp && (
              <div className="inspector-accordion">
                <AccordionHeader
                  title="Response Headers"
                  count={parsedResp.headers.length}
                  open={!!openSections.respHeaders}
                  onClick={() => toggleSection("respHeaders")}
                />
                {openSections.respHeaders && (
                  <div className="accordion-body">
                    {parsedResp.headers.length > 4 && (
                      <input
                        className="inspector-input insp-filter-input"
                        placeholder="Filter response headers…"
                        value={respHeaderFilter}
                        onChange={(e) => setRespHeaderFilter(e.target.value)}
                      />
                    )}
                    <table className="inspector-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Value</th>
                          <th className="action-col-th" />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRespHeaders.map((h: HeaderItem) => {
                          const doc = describeHeader(h.name);
                          return (
                            <tr key={h.index}>
                              <td className="key-col mono" title={doc ?? undefined}>
                                <div>{h.name}</div>
                                {doc && <div className="insp-hdr-doc">{doc}</div>}
                              </td>
                              <td className="val-col mono break-all">{h.value}</td>
                              <td className="action-col">
                                <button
                                  type="button"
                                  className="insp-mini-btn"
                                  onClick={() => copyQuick(`rh-${h.index}`, `${h.name}: ${h.value}`)}
                                  title="Copy header"
                                >
                                  {copiedId === `rh-${h.index}` ? "✓" : "⧉"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Response Cookies */}
            {parsedResp && parsedResp.cookies.length > 0 && (
              <div className="inspector-accordion">
                <AccordionHeader
                  title="Response Set-Cookie"
                  count={parsedResp.cookies.length}
                  open={!!openSections.respCookies}
                  onClick={() => toggleSection("respCookies")}
                />
                {openSections.respCookies && (
                  <div className="accordion-body">
                    <div className="insp-cookies-list">
                      {parsedResp.cookies.map((c: SetCookieItem) => (
                        <div key={c.index} className="insp-cookie-card">
                          <div className="insp-cookie-top">
                            <strong className="mono">{c.name}</strong>
                            <span className="mono muted break-all">={c.value}</span>
                          </div>
                          <div className="insp-cookie-flags">
                            {c.domain && <span className="tag">Domain: {c.domain}</span>}
                            {c.path && <span className="tag">Path: {c.path}</span>}
                            {c.maxAge && <span className="tag">Max-Age: {c.maxAge}</span>}
                            {c.expires && <span className="tag">Expires: {c.expires}</span>}
                            {c.sameSite && <span className="tag">SameSite: {c.sameSite}</span>}
                            <span className={`tag ${c.httpOnly ? "tag-ok" : "tag-warn"}`}>HttpOnly: {c.httpOnly ? "Yes" : "No"}</span>
                            <span className={`tag ${c.secure ? "tag-ok" : "tag-warn"}`}>Secure: {c.secure ? "Yes" : "No"}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
