// Per-tab persistent Notes drawer for Replay: formatting toolbar, inline link
// insertion, safe Markdown preview/split mode, and pop-out modal editor.

import { useRef, useState } from "react";
import {
  applyLinePrefix,
  detectLineStyle,
  parseInlineNote,
  parseNoteBlocks,
  safeLinkHref,
  wrapSelectionText,
  type NoteStyle,
} from "./notesFormat.ts";

export interface RepeaterNotesProps {
  notes: string;
  onChange: (next: string) => void;
  tabTitle?: string;
  onToast?: (msg: string, kind?: "info" | "error") => void;
  dockLayout?: "tabs" | "stacked";
  onToggleDock?: () => void;
  onClose?: () => void;
}

function handleSafeLinkClick(e: React.MouseEvent<HTMLAnchorElement>, href: string, onToast?: (msg: string, kind?: "info" | "error") => void) {
  e.preventDefault();
  e.stopPropagation();
  if (href.startsWith("/")) return;
  navigator.clipboard?.writeText(href).then(
    () => onToast?.(`Copied link to clipboard: ${href}`),
    () => onToast?.(`Link: ${href}`),
  );
}

function renderInline(text: string, onToast?: (msg: string, kind?: "info" | "error") => void) {
  return parseInlineNote(text).map((seg, i) => {
    if (seg.kind === "bold") return <strong key={i}>{seg.text}</strong>;
    if (seg.kind === "italic") return <em key={i}>{seg.text}</em>;
    if (seg.kind === "strike") return <del key={i}>{seg.text}</del>;
    if (seg.kind === "code") return <code key={i} className="note-inline-code">{seg.text}</code>;
    if (seg.kind === "link" && seg.href) {
      const href = seg.href;
      return (
        <a
          key={i}
          href={href}
          onClick={(e) => handleSafeLinkClick(e, href, onToast)}
          title={`Click to copy link: ${href}`}
          className="link"
        >
          {seg.text}
        </a>
      );
    }
    return <span key={i}>{seg.text}</span>;
  });
}

function NotePreview({ markdown, onToast }: { markdown: string; onToast?: (msg: string, kind?: "info" | "error") => void }) {
  const blocks = parseNoteBlocks(markdown);
  if (blocks.length === 0) {
    return <div className="muted italic small">Nothing to preview yet. Switch to Write or Split to capture test notes.</div>;
  }
  return (
    <div className="notes-preview">
      {blocks.map((b, i) => {
        if (b.kind === "heading") {
          if (b.level === 1) return <h1 key={i}>{renderInline(b.text ?? "", onToast)}</h1>;
          if (b.level === 2) return <h2 key={i}>{renderInline(b.text ?? "", onToast)}</h2>;
          return <h3 key={i}>{renderInline(b.text ?? "", onToast)}</h3>;
        }
        if (b.kind === "code") {
          return (
            <pre key={i} className="notes-code-block mono">
              {b.text}
            </pre>
          );
        }
        if (b.kind === "ul") {
          return (
            <ul key={i}>
              {(b.lines ?? []).map((li, j) => (
                <li key={j}>{renderInline(li, onToast)}</li>
              ))}
            </ul>
          );
        }
        if (b.kind === "ol") {
          return (
            <ol key={i}>
              {(b.lines ?? []).map((li, j) => (
                <li key={j}>{renderInline(li, onToast)}</li>
              ))}
            </ol>
          );
        }
        return <p key={i}>{renderInline(b.text ?? "", onToast)}</p>;
      })}
    </div>
  );
}

export function RepeaterNotes({
  notes,
  onChange,
  tabTitle,
  onToast,
  dockLayout,
  onToggleDock,
  onClose,
}: RepeaterNotesProps) {
  const [viewMode, setViewMode] = useState<"edit" | "split" | "preview">("edit");
  const [styleVal, setStyleVal] = useState<NoteStyle>("normal");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [linkUrl, setLinkUrl] = useState("https://");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [popOut, setPopOut] = useState(false);

  const areaRef = useRef<HTMLTextAreaElement>(null);
  const modalAreaRef = useRef<HTMLTextAreaElement>(null);

  const activeArea = () => (popOut ? modalAreaRef.current : areaRef.current) ?? areaRef.current;

  const syncCursorStyle = (el: HTMLTextAreaElement | null, value = notes) => {
    if (!el) return;
    setStyleVal(detectLineStyle(value, el.selectionStart ?? 0));
  };

  const applyWrap = (prefix: string, suffix = prefix, placeholder = "text") => {
    const el = activeArea();
    const start = el?.selectionStart ?? notes.length;
    const end = el?.selectionEnd ?? notes.length;
    const res = wrapSelectionText(notes, start, end, prefix, suffix, placeholder);
    onChange(res.next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(res.selStart, res.selEnd);
      if (el) syncCursorStyle(el, res.next);
    });
  };

  const applyPrefix = (mode: "ul" | "ol" | NoteStyle) => {
    const el = activeArea();
    const start = el?.selectionStart ?? notes.length;
    const end = el?.selectionEnd ?? notes.length;
    const res = applyLinePrefix(notes, start, end, mode);
    onChange(res.next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(res.selStart, res.selEnd);
      if (el) syncCursorStyle(el, res.next);
    });
  };

  const insertLink = () => {
    const safe = safeLinkHref(linkUrl);
    if (!safe) {
      setLinkError("URL must start with http://, https://, or /");
      return;
    }
    const label = linkText.trim() || safe;
    const el = activeArea();
    const start = el?.selectionStart ?? notes.length;
    const end = el?.selectionEnd ?? notes.length;
    const snippet = `[${label}](${safe})`;
    const next = notes.slice(0, start) + snippet + notes.slice(end);
    onChange(next);
    setLinkOpen(false);
    setLinkError(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const renderToolbar = (showModeToggle: boolean) => (
    <div className="notes-toolbar" role="toolbar" aria-label="Note formatting">
      <select
        className="input notes-style-select"
        aria-label="Text style"
        value={styleVal}
        onChange={(e) => {
          const m = e.target.value as NoteStyle;
          setStyleVal(m);
          applyPrefix(m);
        }}
        title="Apply block text style to current line"
      >
        <option value="normal">Normal text</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
        <option value="code">Code block</option>
      </select>
      <div className="seg">
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyWrap("**")} title="Bold (**text**)">
          <strong>B</strong>
        </button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyWrap("*")} title="Italic (*text*)">
          <em>I</em>
        </button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyWrap("~~")} title="Strikethrough (~~text~~)">
          <del>S</del>
        </button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyWrap("`", "`", "code")} title="Inline code (`code`)">
          {"`"}
        </button>
      </div>
      <div className="seg">
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyPrefix("ul")} title="Bulleted list">
          • List
        </button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyPrefix("ol")} title="Numbered list">
          1. List
        </button>
        <button
          type="button"
          className={linkOpen ? "on" : ""}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const el = activeArea();
            const sel = el && el.selectionStart < el.selectionEnd ? notes.slice(el.selectionStart, el.selectionEnd) : "";
            setLinkText(sel);
            setLinkError(null);
            setLinkOpen((v) => !v);
          }}
          title="Insert or edit link"
        >
          Link
        </button>
      </div>
      {showModeToggle && (
        <div className="seg notes-mode-seg">
          <button type="button" className={viewMode === "edit" ? "on" : ""} onClick={() => setViewMode("edit")}>
            Write
          </button>
          <button type="button" className={viewMode === "split" ? "on" : ""} onClick={() => setViewMode("split")}>
            Split
          </button>
          <button type="button" className={viewMode === "preview" ? "on" : ""} onClick={() => setViewMode("preview")}>
            Preview
          </button>
        </div>
      )}
    </div>
  );

  const linkBar = linkOpen && (
    <div className="notes-link-bar">
      <input className="input" placeholder="Link label" value={linkText} onChange={(e) => setLinkText(e.target.value)} />
      <input
        className="input mono"
        placeholder="https://..."
        value={linkUrl}
        onChange={(e) => setLinkUrl(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && insertLink()}
      />
      <button type="button" className="btn primary small" onClick={insertLink}>Insert</button>
      <button type="button" className="btn small" onClick={() => setLinkOpen(false)}>Cancel</button>
      {linkError && <span className="error small">{linkError}</span>}
    </div>
  );

  return (
    <div className="drawer-panel">
      <div className="drawer-head">
        <div className="drawer-head-title">
          <span>Notes</span>
          {notes.trim().length > 0 && <span className="count">{notes.length}</span>}
        </div>
        <div className="drawer-head-actions">
          <button type="button" className="icon-btn tiny" onClick={() => setPopOut(true)} title="Expand notes editor" aria-label="Pop out notes">
            ↗
          </button>
          {onToggleDock && (
            <button
              type="button"
              className="icon-btn tiny"
              onClick={onToggleDock}
              title={dockLayout === "stacked" ? "Switch to tabbed drawer" : "Stack drawer panels"}
              aria-label="Toggle drawer layout"
            >
              {dockLayout === "stacked" ? "⊟" : "⊞"}
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-btn tiny" onClick={onClose} title="Close drawer" aria-label="Close notes">
              ×
            </button>
          )}
        </div>
      </div>

      {renderToolbar(true)}
      {!popOut && linkBar}

      <div className={`notes-body ${viewMode}`}>
        {(viewMode === "edit" || viewMode === "split") && (
          <textarea
            ref={areaRef}
            className="notes-textarea"
            placeholder="Capture test observations, bypass payloads, IDOR IDs, and evidence for this Replay tab…"
            value={notes}
            onChange={(e) => {
              onChange(e.target.value);
              syncCursorStyle(e.currentTarget, e.target.value);
            }}
            onClick={(e) => syncCursorStyle(e.currentTarget)}
            onKeyUp={(e) => syncCursorStyle(e.currentTarget)}
            onSelect={(e) => syncCursorStyle(e.currentTarget)}
            spellCheck
          />
        )}
        {(viewMode === "preview" || viewMode === "split") && (
          <div className="notes-preview-pane">
            <NotePreview markdown={notes} onToast={onToast} />
          </div>
        )}
      </div>

      {popOut && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Expanded notes editor" onMouseDown={() => setPopOut(false)}>
          <div className="modal-box modal-wide" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>Notes{tabTitle ? ` — ${tabTitle}` : ""}</span>
              <button type="button" className="icon-btn tiny" onClick={() => setPopOut(false)} aria-label="Close">×</button>
            </div>
            {renderToolbar(false)}
            {linkBar}
            <div className="modal-body notes-modal-body">
              <div className="notes-split-modal">
                <textarea
                  ref={modalAreaRef}
                  className="notes-textarea"
                  autoFocus
                  placeholder="Write detailed test notes in Markdown…"
                  value={notes}
                  onChange={(e) => {
                    onChange(e.target.value);
                    syncCursorStyle(e.currentTarget, e.target.value);
                  }}
                  onClick={(e) => syncCursorStyle(e.currentTarget)}
                  onKeyUp={(e) => syncCursorStyle(e.currentTarget)}
                  onSelect={(e) => syncCursorStyle(e.currentTarget)}
                />
                <div className="notes-preview-pane">
                  <NotePreview markdown={notes} onToast={onToast} />
                </div>
              </div>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn primary small" onClick={() => setPopOut(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
