// Viewer and editor for one raw HTTP message: Raw (highlighted, editable when onChange is
// given), Pretty (syntax-colored & collapsible JSON/XML/HTML/CSS/JS/multipart/form), Hex, and
// for responses Render (HTML in a sandboxed iframe with no network, images), with line numbers,
// word-wrap toggle, non-printable whitespace visualization, upgraded search, and context menu.
// Line endings in the editor are shown as \n; `send` turns the head's back into CRLF and edits
// preserve the body's own line-ending style (see message.ts).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { decode, encodeAll } from "./urlencode";
import { RENDER_CAP, renderable } from "./render";
import { textBytes } from "../api";
import { normalizeHead, withBody } from "./message";
import { define, matches } from "./actions.ts";
import { chordOf, isMac } from "./chords.ts";
import { AnchoredPopover } from "./AnchoredPopover";
import { Menu, useMenu, type MenuEntry } from "./Menu";
import { mergeCategoryMenus } from "./httpContextMenu.ts";
import {
  buildSaveItemContent,
  defaultItemFilename,
  downloadTextFile,
  fetchOobPayload,
  openUrlInBrowser,
  pickTextFile,
  urlEncodeKeyChar,
} from "./contextTools.ts";
import { detectBodyLanguage, findFoldableBlocks, tokenizeBodyLine, type BodyLang } from "./prettyBlocks.ts";
import { extractMessageParts, formatPrettyBody, replaceMessageBody } from "./prettyBody.ts";
import {
  convertBodyFormat,
  decodeCodec,
  digestHex,
  encodeCodec,
  extractRequestUrl,
  findSearchMatches,
  gzipDecodeFromText,
  gzipEncodeBase64,
  md5Hex,
  prettyFormatMessage,
  requestFromUrl,
  toFetchSnippet,
  toHttpieSnippet,
  toPythonRequestsSnippet,
  toggleRequestMethod,
  updateContentLengthHeader,
} from "../views/httpMessage.ts";

define([
  { id: "editor.urlEncode", title: "URL-encode the selection", group: "Message editor", keys: "Mod+U", where: "editor", typing: true, noPalette: true },
  { id: "editor.urlDecode", title: "URL-decode the selection", group: "Message editor", keys: "Mod+Shift+U", where: "editor", typing: true, noPalette: true },
]);
const MAC = isMac();

type Mode = "raw" | "pretty" | "pretty-body" | "hex" | "render";

/** Most body characters a read-only view shows before "Show all". */
const VIEW_CAP = 100_000;
const WRAP_MEASURE_LINE_CAP = 4_000;
const PREFS_KEY = "brainproxy.httpview.prefs.v1";

interface EditorPrefs {
  wrap: boolean;
  showWs: boolean;
  fontSize: number;
  autoScrollMatch: boolean;
}

const DEFAULT_PREFS: EditorPrefs = {
  wrap: true,
  showWs: false,
  fontSize: 12,
  autoScrollMatch: true,
};

function loadPrefs(): EditorPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw);
    return {
      wrap: typeof p.wrap === "boolean" ? p.wrap : true,
      showWs: typeof p.showWs === "boolean" ? p.showWs : false,
      fontSize: typeof p.fontSize === "number" && p.fontSize >= 10 && p.fontSize <= 18 ? p.fontSize : 12,
      autoScrollMatch: typeof p.autoScrollMatch === "boolean" ? p.autoScrollMatch : true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: EditorPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage errors */
  }
}

export function normalize(raw: string): string {
  return raw.replace(/\r\n/g, "\n");
}

function splitMessage(text: string): [string, string, string] {
  const i = text.indexOf("\n\n");
  return i < 0 ? [text, "", ""] : [text.slice(0, i), "\n\n", text.slice(i + 2)];
}

type Range = [number, number];

export interface SelectionInfo {
  text: string;
  start: number;
  end: number;
  chars: number;
  bytes: number;
}

const utf8Enc = new TextEncoder();

function renderWithWs(text: string, showWs: boolean, keyPrefix: string, editable: boolean): ReactNode[] {
  if (!showWs || !text) return [text];
  const out: ReactNode[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = "";
    }
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    if (ch === " ") {
      flush();
      // Keep the real space text node so wrapping boundaries match <textarea> identically.
      out.push(<span key={`${keyPrefix}sp${i}`} className="ws-sp">{" "}</span>);
    } else if (ch === "\t") {
      flush();
      out.push(<span key={`${keyPrefix}tb${i}`} className="ws-tab">{"\t"}</span>);
    } else if (ch === "\n") {
      flush();
      out.push(<span key={`${keyPrefix}eol${i}`} className="ws-eol" />, "\n");
    } else if (ch === "\r") {
      flush();
      out.push(
        editable ? (
          <span key={`${keyPrefix}cr${i}`} className="ws-ctrl ws-ctrl-overlay" data-sym="␍">{"\r"}</span>
        ) : (
          <span key={`${keyPrefix}cr${i}`} className="ws-ctrl">␍</span>
        ),
      );
    } else if (code < 32 || code === 127) {
      flush();
      const sym = `\\x${code.toString(16).padStart(2, "0")}`;
      out.push(
        editable ? (
          <span key={`${keyPrefix}ct${i}`} className="ws-ctrl ws-ctrl-overlay" data-sym={sym}>{ch}</span>
        ) : (
          <span key={`${keyPrefix}ct${i}`} className="ws-ctrl">{sym}</span>
        ),
      );
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

/**
 * `text` with search matches (`hits` global offsets), active match (`activeRange`), and
 * payload `ranges` marked cleanly without distorting character alignment.
 */
function marks(
  text: string,
  hits: Range[],
  activeRange: Range | null,
  key: string,
  offset = 0,
  ranges: Range[] = [],
  showWs = false,
  editable = false,
): ReactNode[] {
  const localPayloads = ranges
    .map(([s, e]): Range => [Math.max(s - offset, 0), Math.min(e - offset, text.length)])
    .filter(([s, e]) => s < e);
  const localHits = hits
    .map(([s, e]): Range => [Math.max(s - offset, 0), Math.min(e - offset, text.length)])
    .filter(([s, e]) => s < e);
  const localActive: Range | null = activeRange
    ? [Math.max(activeRange[0] - offset, 0), Math.min(activeRange[1] - offset, text.length)]
    : null;
  const hasActive = localActive !== null && localActive[0] < localActive[1];

  if (!localHits.length && !localPayloads.length && !hasActive) {
    return renderWithWs(text, showWs, key, editable);
  }
  const cuts = [
    ...new Set([
      0,
      text.length,
      ...localHits.flat(),
      ...localPayloads.flat(),
      ...(hasActive ? localActive : []),
    ]),
  ].sort((a, b) => a - b);

  const out: ReactNode[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    const piece = text.slice(a, b);
    const hit = localHits.some(([s, e]) => a >= s && b <= e);
    const active = hasActive && a >= localActive[0] && b <= localActive[1];
    const payload = localPayloads.some(([s, e]) => a >= s && b <= e);
    const inner = renderWithWs(piece, showWs, `${key}${a}`, editable);
    if (!hit && !payload && !active) {
      out.push(...inner);
    } else {
      const cls = [payload ? "payload" : "", hit ? "hit" : "", active ? "hit-active" : ""].filter(Boolean).join(" ") || undefined;
      out.push(
        <mark key={`${key}${a}`} className={cls} title={payload ? "Payload" : undefined}>
          {inner}
        </mark>,
      );
    }
  }
  return out;
}

function highlightHeadLine(
  line: string,
  n: number,
  start: number,
  hits: Range[],
  activeRange: Range | null,
  ranges: Range[],
  showWs: boolean,
  editable: boolean,
): ReactNode[] {
  if (n === 0) {
    const m = /^(\S+)(\s+)(\S+)(.*)$/.exec(line);
    if (m && /^HTTP\//.test(m[1])) {
      const cls = Number(m[3]) >= 500 ? "s5" : Number(m[3]) >= 400 ? "s4" : Number(m[3]) >= 300 ? "s3" : "s2";
      return [
        <span key="v" className="h-ver">{marks(m[1], hits, activeRange, "hv", start, ranges, showWs, editable)}</span>,
        ...renderWithWs(m[2], showWs, "hs1", editable),
        <span key="s" className={`h-status ${cls}`}>{marks(m[3], hits, activeRange, "hs", start + m[1].length + m[2].length, ranges, showWs, editable)}</span>,
        <span key="r" className="h-reason">{marks(m[4], hits, activeRange, "hr", start + m[1].length + m[2].length + m[3].length, ranges, showWs, editable)}</span>,
      ];
    }
    if (m) {
      const url = start + m[1].length + m[2].length;
      return [
        <span key="m" className="h-method">{marks(m[1], hits, activeRange, "m", start, ranges, showWs, editable)}</span>,
        ...renderWithWs(m[2], showWs, "sp1", editable),
        <span key="u" className="h-url">{marks(m[3], hits, activeRange, "u", url, ranges, showWs, editable)}</span>,
        <span key="v" className="h-ver">{marks(m[4], hits, activeRange, "w", url + m[3].length, ranges, showWs, editable)}</span>,
      ];
    }
    return marks(line, hits, activeRange, `l${n}`, start, ranges, showWs, editable);
  }
  const c = line.indexOf(":");
  if (c > 0) {
    return [
      <span key={`h${n}`} className="h-name">{marks(line.slice(0, c), hits, activeRange, `n${n}`, start, ranges, showWs, editable)}</span>,
      ":",
      <span key={`v${n}`} className="h-value">{marks(line.slice(c + 1), hits, activeRange, `v${n}`, start + c + 1, ranges, showWs, editable)}</span>,
    ];
  }
  return marks(line, hits, activeRange, `l${n}`, start, ranges, showWs, editable);
}

/** Colors the start line and header names; marks search hits and `ranges` everywhere. */
function highlightHead(
  head: string,
  hits: Range[],
  activeRange: Range | null,
  ranges: Range[],
  showWs: boolean,
  editable: boolean,
): ReactNode[] {
  const lines = head.split("\n");
  const out: ReactNode[] = [];
  let at = 0;
  lines.forEach((line, n) => {
    if (n > 0) out.push(...renderWithWs("\n", showWs, `hl${n}`, editable));
    out.push(...highlightHeadLine(line, n, at, hits, activeRange, ranges, showWs, editable));
    at += line.length + 1;
  });
  return out;
}

function highlight(
  text: string,
  hits: Range[],
  activeRange: Range | null,
  ranges: Range[] = [],
  showWs = false,
  editable = false,
  bodyStartOffset = 0,
): ReactNode[] {
  const [head, sep, body] = splitMessage(text);
  const headNodes = highlightHead(head, hits, activeRange, ranges, showWs, editable);
  const bodyOffset = head.length + sep.length + bodyStartOffset;
  return [
    ...headNodes,
    ...renderWithWs(sep, showWs, "sep", editable),
    <span key="body" className="h-body">{marks(body, hits, activeRange, "b", bodyOffset, ranges, showWs, editable)}</span>,
  ];
}

/** Syntax-colored Pretty backdrop aligned character-for-character with the live <textarea> editor. */
function highlightPrettyEditable(
  text: string,
  hits: Range[],
  activeRange: Range | null,
  ranges: Range[] = [],
  showWs = false,
  editable = true,
  bodyStartOffset = 0,
): ReactNode[] {
  const [head, sep, body] = splitMessage(text);
  const headNodes = highlightHead(head, hits, activeRange, ranges, showWs, editable);
  const lang: BodyLang = detectBodyLanguage(head, body);
  const bodyLines = body ? body.split("\n") : [];
  const bodyNodes: ReactNode[] = [];
  let bodyAt = head.length + sep.length + bodyStartOffset;
  bodyLines.forEach((line, i) => {
    if (i > 0) bodyNodes.push(...renderWithWs("\n", showWs, `pbnl_${i}`, editable));
    const tokens = tokenizeBodyLine(line, lang);
    let tokAt = bodyAt;
    tokens.forEach((tok, ti) => {
      const chunk = marks(tok.text, hits, activeRange, `pb_${i}_${ti}`, tokAt, ranges, showWs, editable);
      tokAt += tok.text.length;
      bodyNodes.push(
        tok.cls ? (
          <span key={`pb_${i}_${ti}`} className={tok.cls}>
            {chunk}
          </span>
        ) : (
          <span key={`pb_${i}_${ti}`}>{chunk}</span>
        ),
      );
    });
    bodyAt += line.length + 1;
  });
  return [
    ...headNodes,
    ...renderWithWs(sep, showWs, "sep", editable),
    <span key="body" className="h-body">{bodyNodes}</span>,
  ];
}

/** Syntax-colored Pretty Body backdrop aligned character-for-character with the live body-only <textarea>. */
function highlightPrettyBodyEditable(
  body: string,
  head: string,
  hits: Range[],
  activeRange: Range | null,
  ranges: Range[] = [],
  showWs = false,
  editable = true,
  bodyStartOffset = 0,
): ReactNode[] {
  const lang: BodyLang = detectBodyLanguage(head, body);
  const bodyLines = body ? body.split("\n") : [];
  const bodyNodes: ReactNode[] = [];
  let bodyAt = bodyStartOffset;
  bodyLines.forEach((line, i) => {
    if (i > 0) bodyNodes.push(...renderWithWs("\n", showWs, `pbonly_nl_${i}`, editable));
    const tokens = tokenizeBodyLine(line, lang);
    let tokAt = bodyAt;
    tokens.forEach((tok, ti) => {
      const chunk = marks(tok.text, hits, activeRange, `pbonly_${i}_${ti}`, tokAt, ranges, showWs, editable);
      tokAt += tok.text.length;
      bodyNodes.push(
        tok.cls ? (
          <span key={`pbonly_${i}_${ti}`} className={tok.cls}>
            {chunk}
          </span>
        ) : (
          <span key={`pbonly_${i}_${ti}`}>{chunk}</span>
        ),
      );
    });
    bodyAt += line.length + 1;
  });
  return [<span key="body" className="h-body">{bodyNodes}</span>];
}

function hexdump(all: Uint8Array): string {
  const bytes = all.subarray(0, 65536);
  const rows: string[] = [];
  for (let off = 0; off < bytes.length; off += 16) {
    const chunk = bytes.slice(off, off + 16);
    const hex = Array.from(chunk, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(chunk, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    rows.push(`${off.toString(16).padStart(8, "0")}  ${hex.padEnd(47)}  ${ascii}`);
  }
  return rows.join("\n");
}

function copyText(text: string, onToast?: (msg: string, kind?: "info" | "error") => void, label = "Copied") {
  navigator.clipboard?.writeText(text).then(
    () => onToast?.(label, "info"),
    () => onToast?.("Could not write to clipboard", "error"),
  );
}

export function HttpView(p: {
  value: string;
  onChange?: (v: string) => void;
  title: ReactNode;
  extra?: ReactNode;
  headerExtra?: ReactNode;
  placeholder?: string;
  highlight?: string;
  binary?: boolean;
  ranges?: Range[];
  opensIn?: "raw" | "pretty" | "pretty-body" | "hex";
  editorRef?: RefObject<HTMLTextAreaElement | null>;
  target?: string;
  onTargetFromUrl?: (target: string) => void;
  onSendToDecoder?: (text: string) => void;
  onSendToComparer?: (text: string) => void;
  onSelectionChange?: (info: SelectionInfo) => void;
  applySelectionRef?: MutableRefObject<((replacement: string) => void) | null>;
  allowRequestTools?: boolean;
  /** Marks this pane as a Response box so the Render tab always appears beside Hex. */
  isResponse?: boolean;
  /** Optional endpoint-level context menu items prepended when right-clicking inside the message pane. */
  contextMenu?: (ctx: { selection: string; text: string; isResponse: boolean }) => MenuEntry[];
  onToast?: (msg: string, kind?: "info" | "error") => void;
}) {
  const [mode, setMode] = useState<Mode>(p.opensIn ?? "pretty");
  useEffect(() => {
    if (p.opensIn) setMode(p.opensIn);
  }, [p.opensIn]);

  const [prefs, setPrefs] = useState<EditorPrefs>(loadPrefs);
  const updatePrefs = (patch: Partial<EditorPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrefs(next);
      return next;
    });
  };

  const [query, setQuery] = useState(p.highlight ?? "");
  const [searchOpen, setSearchOpen] = useState(Boolean(p.highlight));
  useEffect(() => {
    setQuery(p.highlight ?? "");
    if (p.highlight) setSearchOpen(true);
  }, [p.highlight]);
  const isSearchVisible = searchOpen;
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regexMode, setRegexMode] = useState(false);
  const [activeHit, setActiveHit] = useState(0);

  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [showSearchSettings, setShowSearchSettings] = useState(false);
  const [showSearchHelp, setShowSearchHelp] = useState(false);
  const [pasteUrlOpen, setPasteUrlOpen] = useState(false);
  const [pasteUrlVal, setPasteUrlVal] = useState("");
  const [urlEncodeAsYouType, setUrlEncodeAsYouType] = useState(false);
  const [responsePreviewOpen, setResponsePreviewOpen] = useState(false);
  const [collapsedLines, setCollapsedLines] = useState<Record<number, boolean>>({});
  const [selectionInfo, setSelectionInfo] = useState<SelectionInfo>({ text: "", start: 0, end: 0, chars: 0, bytes: 0 });
  const [gutterHeights, setGutterHeights] = useState<number[] | null>(null);

  const back = useRef<HTMLPreElement>(null);
  const readonlyPre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const codeWrapRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionsBtnRef = useRef<HTMLButtonElement>(null);
  const searchSetBtnRef = useRef<HTMLButtonElement>(null);
  const searchHelpBtnRef = useRef<HTMLButtonElement>(null);
  const { menu, open: openMenu, close: closeMenu } = useMenu();

  const text = useMemo(() => normalize(p.value), [p.value]);
  const parts = useMemo(() => extractMessageParts(text), [text]);
  const isResponse = p.isResponse ?? text.startsWith("HTTP/");
  const view: Mode = mode === "render" && !isResponse ? "pretty" : mode;
  const isPrettyBody = view === "pretty-body";
  const [big, setBig] = useState(false);
  useEffect(() => {
    setBig(false);
    setCollapsedLines({});
  }, [text]);

  const commitEditorValue = useCallback(
    (nextVal: string) => {
      if (!p.onChange) return;
      const fullNext = isPrettyBody ? replaceMessageBody(text, nextVal) : nextVal;
      p.onChange(withBody(fullNext, p.value));
    },
    [p, isPrettyBody, text],
  );

  // Replaces the editor's selection with f(selection) and keeps the result selected.
  const transformSelection = useCallback((f: (s: string) => string) => {
    const el = editor.current;
    if (!el || !p.onChange || el.selectionStart === el.selectionEnd) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const next = f(value.slice(a, b));
    commitEditorValue(value.slice(0, a) + next + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a, a + next.length);
    });
  }, [p.onChange, commitEditorValue]);

  const transformSelectionAsync = useCallback(async (f: (s: string) => Promise<string>) => {
    const el = editor.current;
    if (!el || !p.onChange || el.selectionStart === el.selectionEnd) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    try {
      const next = await f(value.slice(a, b));
      commitEditorValue(value.slice(0, a) + next + value.slice(b));
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(a, a + next.length);
      });
    } catch (err: any) {
      p.onToast?.(err?.message ?? "Transform failed", "error");
    }
  }, [p.onChange, p.onToast, commitEditorValue]);

  const insertTextAtCursor = useCallback(
    (inserted: string) => {
      const el = editor.current;
      if (!el || !p.onChange) return;
      const a = el.selectionStart ?? el.value.length;
      const b = el.selectionEnd ?? a;
      const value = el.value;
      commitEditorValue(value.slice(0, a) + inserted + value.slice(b));
      requestAnimationFrame(() => {
        el.focus();
        const caret = a + inserted.length;
        el.setSelectionRange(caret, caret);
      });
    },
    [p.onChange, commitEditorValue],
  );

  const cutSelection = useCallback(() => {
    const el = editor.current;
    if (!el || !p.onChange || el.selectionStart === el.selectionEnd) return;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const cut = value.slice(a, b);
    copyText(cut, p.onToast, "Cut to clipboard");
    commitEditorValue(value.slice(0, a) + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a, a);
    });
  }, [p.onChange, p.onToast, commitEditorValue]);

  const pasteFromClipboard = useCallback(async () => {
    if (!p.onChange) return;
    try {
      const clip = await navigator.clipboard.readText();
      if (clip != null) insertTextAtCursor(clip);
    } catch {
      p.onToast?.("Clipboard read blocked — press Ctrl+V / ⌘V in the editor", "error");
    }
  }, [p.onChange, p.onToast, insertTextAtCursor]);

  const insertOobPayload = useCallback(async () => {
    if (!p.onChange) return;
    const reqUrl = !isResponse ? extractRequestUrl(text, p.target) : p.target;
    const res = await fetchOobPayload(reqUrl || p.target, p.onToast);
    if (!res) return;
    insertTextAtCursor(res.text);
    p.onToast?.(`Inserted OOB payload${res.token ? ` (${res.token})` : ""}`, "info");
  }, [p.onChange, p.target, p.onToast, isResponse, text, insertTextAtCursor]);

  const pasteFromFile = useCallback(async () => {
    if (!p.onChange) return;
    const content = await pickTextFile();
    if (content == null) return;
    insertTextAtCursor(content);
    p.onToast?.(`Pasted ${content.length} characters from file`, "info");
  }, [p.onChange, p.onToast, insertTextAtCursor]);

  const tooBig = text.length > RENDER_CAP && !big;
  const rendered = useMemo(
    () => (view === "render" && !tooBig && text.trim() ? renderable(normalizeHead(p.value)) : null),
    [view, tooBig, text, p.value],
  );
  const editable = !!p.onChange && (view === "raw" || view === "pretty" || isPrettyBody);
  const shown = useMemo(
    () =>
      isPrettyBody
        ? editable
          ? parts.body
          : formatPrettyBody(text)
        : view === "pretty" && !editable
          ? prettyFormatMessage(text)
          : text,
    [isPrettyBody, view, editable, parts.body, text],
  );
  const bytes = useMemo(() => textBytes(p.value, p.binary), [p.value, p.binary]);

  useEffect(() => {
    if (!p.applySelectionRef) return;
    p.applySelectionRef.current = (replacement: string) => {
      if (!editable) {
        p.onToast?.("Switch to Pretty or Raw mode to apply selection edits", "info");
        return;
      }
      transformSelection(() => replacement);
    };
    return () => {
      if (p.applySelectionRef) p.applySelectionRef.current = null;
    };
  }, [p.applySelectionRef, transformSelection, editable, p.onToast]);

  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [text]);

  const activeQuery = isSearchVisible ? query : "";
  const searchResult = useMemo(
    () => findSearchMatches(shown, activeQuery, { caseSensitive, regex: regexMode }),
    [shown, activeQuery, caseSensitive, regexMode],
  );
  const hitRanges = searchResult.ranges;

  useEffect(() => {
    setActiveHit(0);
  }, [query, caseSensitive, regexMode, hitRanges.length]);

  const safeActiveIdx = hitRanges.length > 0 ? Math.min(activeHit, hitRanges.length - 1) : -1;
  const activeRange: Range | null = safeActiveIdx >= 0 ? hitRanges[safeActiveIdx] : null;

  const slice = useMemo(() => {
    if (isPrettyBody) {
      if (editable || all || shown.length <= VIEW_CAP) {
        return { text: shown, hidden: 0, startOffset: 0, bodyLineOffset: 0 };
      }
      const targetMatch = activeRange ?? hitRanges[0] ?? null;
      const at = targetMatch ? targetMatch[0] : -1;
      let from = at < VIEW_CAP / 2 ? 0 : shown.lastIndexOf("\n", at - VIEW_CAP / 2) + 1;
      if (from < 0) from = 0;
      const bodyLineOffset = from > 0 ? shown.slice(0, from).split("\n").length - 1 : 0;
      const end = Math.min(shown.length, from + VIEW_CAP);
      return {
        text: shown.slice(from, end),
        hidden: shown.length - (end - from),
        startOffset: from,
        bodyLineOffset,
      };
    }
    const [head, sep, body] = splitMessage(shown);
    if (editable || all || body.length <= VIEW_CAP) {
      return { text: shown, hidden: 0, startOffset: 0, bodyLineOffset: 0 };
    }
    const headPlusSepLen = head.length + sep.length;
    const targetMatch =
      (activeRange && activeRange[0] >= headPlusSepLen ? activeRange : null) ??
      hitRanges.find(([s]) => s >= headPlusSepLen);
    const at = targetMatch ? targetMatch[0] - headPlusSepLen : -1;
    let from = at < VIEW_CAP / 2 ? 0 : body.lastIndexOf("\n", at - VIEW_CAP / 2) + 1;
    if (from < 0) from = 0;
    const bodyLineOffset = from > 0 ? body.slice(0, from).split("\n").length - 1 : 0;
    const end = Math.min(body.length, from + VIEW_CAP);
    return {
      text: head + sep + body.slice(from, end),
      hidden: body.length - (end - from),
      startOffset: from,
      bodyLineOffset,
    };
  }, [isPrettyBody, shown, editable, all, hitRanges, activeRange]);

  // Expand any collapsed Pretty block that contains a search hit before scrolling to it.
  const prettyBlocksMeta = useMemo(() => {
    if ((view !== "pretty" && !isPrettyBody) || editable) return null;
    if (isPrettyBody) {
      const body = slice.text;
      const bodyLines = body ? body.split("\n") : [];
      const lang: BodyLang = detectBodyLanguage(parts.head, body);
      const blocks = findFoldableBlocks(bodyLines, lang);
      const lineStarts: number[] = [];
      let cur = slice.startOffset;
      for (const line of bodyLines) {
        lineStarts.push(cur);
        cur += line.length + 1;
      }
      return { head: "", sep: "", body, bodyLines, lang, blocks, lineStarts };
    }
    const [head, sep, body] = splitMessage(slice.text);
    const bodyLines = body ? body.split("\n") : [];
    const lang: BodyLang = detectBodyLanguage(head, body);
    const blocks = findFoldableBlocks(bodyLines, lang);
    const baseOffset = head.length + sep.length + slice.startOffset;
    const lineStarts: number[] = [];
    let cur = baseOffset;
    for (const line of bodyLines) {
      lineStarts.push(cur);
      cur += line.length + 1;
    }
    return { head, sep, body, bodyLines, lang, blocks, lineStarts };
  }, [view, isPrettyBody, editable, parts.head, slice.text, slice.startOffset]);

  const revealPrettyOffset = useCallback(
    (charOffset: number) => {
      if (!prettyBlocksMeta) return;
      const { blocks, bodyLines, lineStarts } = prettyBlocksMeta;
      const toOpen: number[] = [];
      blocks.forEach((blk, startLine) => {
        if (!collapsedLines[startLine]) return;
        const startOff = (lineStarts[startLine] ?? 0) + (bodyLines[startLine]?.length ?? 0);
        const endOff = (lineStarts[blk.endLine] ?? 0) + (bodyLines[blk.endLine]?.length ?? 0);
        if (charOffset >= startOff && charOffset <= endOff) {
          toOpen.push(startLine);
        }
      });
      if (toOpen.length > 0) {
        setCollapsedLines((prev) => {
          const next = { ...prev };
          for (const ln of toOpen) delete next[ln];
          return next;
        });
      }
    },
    [prettyBlocksMeta, collapsedLines],
  );

  // Auto-scroll to active search match using DOM element position when rendered (accurate under wrap & folds).
  const scrollToOffset = useCallback((charOffset: number) => {
    const scroller = editable ? editor.current : readonlyPre.current;
    const host = editable ? back.current : readonlyPre.current;
    if (!scroller) return;
    const activeMark = host?.querySelector("mark.hit-active");
    if (activeMark && host) {
      const topInHost = activeMark.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
      scroller.scrollTop = Math.max(0, topInHost - scroller.clientHeight * 0.35);
    } else {
      const relOffset = Math.max(0, charOffset - slice.startOffset);
      const lineIdx = slice.text.slice(0, relOffset).split("\n").length - 1;
      const lineHeight = prefs.fontSize * 1.5;
      scroller.scrollTop = Math.max(0, lineIdx * lineHeight - scroller.clientHeight * 0.35);
    }
    if (gutter.current) gutter.current.scrollTop = scroller.scrollTop;
    if (back.current) back.current.scrollTop = scroller.scrollTop;
  }, [editable, slice.text, slice.startOffset, prefs.fontSize]);

  useEffect(() => {
    if (prefs.autoScrollMatch && activeRange && view !== "hex" && view !== "render") {
      revealPrettyOffset(activeRange[0]);
      requestAnimationFrame(() => scrollToOffset(activeRange[0]));
    }
  }, [prefs.autoScrollMatch, text, activeRange, view, scrollToOffset, revealPrettyOffset]);

  const jumpHit = (delta: -1 | 1) => {
    if (hitRanges.length === 0) return;
    const next = (safeActiveIdx + delta + hitRanges.length) % hitRanges.length;
    setActiveHit(next);
    const nextOff = hitRanges[next][0];
    revealPrettyOffset(nextOff);
    requestAnimationFrame(() => scrollToOffset(nextOff));
  };

  // Pretty & Pretty body collapsible + syntax-highlighted view (read-only panes)
  const prettyView = useMemo(() => {
    if ((view !== "pretty" && !isPrettyBody) || editable || !prettyBlocksMeta) return null;
    const { head, sep, bodyLines, lang, blocks } = prettyBlocksMeta;
    const visibleLineNums: number[] = [];
    const headRows: ReactNode[] = [];
    let baseLineNum = slice.bodyLineOffset;
    if (!isPrettyBody) {
      const headLines = head.split("\n");
      let at = 0;
      headLines.forEach((line, n) => {
        visibleLineNums.push(n + 1);
        headRows.push(
          <div key={`ph${n}`} className="pretty-head-line" data-gutter-row>
            {highlightHeadLine(line, n, at, hitRanges, activeRange, [], prefs.showWs, false)}
            {prefs.showWs && <span className="ws-eol" />}
          </div>,
        );
        at += line.length + 1;
      });
      if (sep) {
        visibleLineNums.push(headLines.length + 1);
        headRows.push(
          <div key="psep" className="pretty-head-line" data-gutter-row>
            {prefs.showWs ? <span className="ws-eol" /> : "\u00a0"}
          </div>,
        );
      }
      baseLineNum = headLines.length + (sep ? 1 : 0) + slice.bodyLineOffset;
    }

    let bodyCharAt = head.length + sep.length + slice.startOffset;
    const renderedLines: ReactNode[] = [];
    for (let i = 0; i < bodyLines.length; i++) {
      const lineStr = bodyLines[i];
      const lineStart = bodyCharAt;
      bodyCharAt += lineStr.length + 1;
      const block = blocks.get(i);
      const isFolded = Boolean(block && collapsedLines[i]);
      visibleLineNums.push(baseLineNum + i + 1);

      const tokens = tokenizeBodyLine(lineStr, lang);
      let tokOffset = lineStart;
      const lineNodes: ReactNode[] = [];
      tokens.forEach((tok, ti) => {
        const chunk = marks(tok.text, hitRanges, activeRange, `p${i}_${ti}`, tokOffset, [], prefs.showWs, false);
        tokOffset += tok.text.length;
        lineNodes.push(
          tok.cls ? (
            <span key={ti} className={tok.cls}>
              {chunk}
            </span>
          ) : (
            <span key={ti}>{chunk}</span>
          ),
        );
      });

      renderedLines.push(
        <div key={i} className="pretty-line" data-gutter-row>
          {block ? (
            <button
              type="button"
              className="pretty-fold-btn"
              onClick={() => setCollapsedLines((prev) => ({ ...prev, [i]: !prev[i] }))}
              title={isFolded ? "Expand block" : "Collapse block"}
              aria-expanded={!isFolded}
            >
              {isFolded ? "▸" : "▾"}
            </button>
          ) : (
            <span className="pretty-fold-spacer" />
          )}
          <span className="pretty-line-code">
            {lineNodes}
            {prefs.showWs && <span className="ws-eol" />}
            {isFolded && block && (
              <button
                type="button"
                className="pretty-collapsed-pill"
                onClick={() => setCollapsedLines((prev) => ({ ...prev, [i]: false }))}
              >
                {block.summary}
              </button>
            )}
          </span>
        </div>,
      );

      if (isFolded && block) {
        for (let skip = i + 1; skip <= block.endLine; skip++) {
          bodyCharAt += (bodyLines[skip]?.length ?? 0) + 1;
        }
        i = block.endLine;
      }
    }

    return { headRows, renderedLines, visibleLineNums };
  }, [view, isPrettyBody, editable, prettyBlocksMeta, slice.bodyLineOffset, slice.startOffset, hitRanges, activeRange, prefs.showWs, collapsedLines]);

  const foldableCount = prettyBlocksMeta?.blocks.size ?? 0;
  const allFolded = useMemo(() => {
    if (!prettyBlocksMeta || prettyBlocksMeta.blocks.size === 0) return false;
    for (const lineIdx of prettyBlocksMeta.blocks.keys()) {
      if (!collapsedLines[lineIdx]) return false;
    }
    return true;
  }, [prettyBlocksMeta, collapsedLines]);
  const toggleFoldAll = () => {
    if (!prettyBlocksMeta || prettyBlocksMeta.blocks.size === 0) return;
    if (allFolded) {
      setCollapsedLines({});
    } else {
      const next: Record<number, boolean> = {};
      for (const lineIdx of prettyBlocksMeta.blocks.keys()) next[lineIdx] = true;
      setCollapsedLines(next);
    }
  };

  const bodyRanges = useMemo(() => {
    if (!isPrettyBody || !p.ranges?.length) return undefined;
    const shift = parts.head.length + parts.sep.length;
    return p.ranges
      .map(([s, e]): Range => [Math.max(0, s - shift), Math.max(0, e - shift)])
      .filter(([s, e]) => s < e);
  }, [isPrettyBody, p.ranges, parts.head.length, parts.sep.length]);

  const rawRanges = (view === "raw" || (view === "pretty" && editable)) && slice.text === shown ? p.ranges : undefined;
  const rawNodes = useMemo(
    () =>
      view === "hex"
        ? [hexdump(bytes)]
        : view === "raw"
          ? highlight(slice.text, hitRanges, activeRange, rawRanges, prefs.showWs, editable, slice.startOffset)
          : view === "pretty" && editable
            ? highlightPrettyEditable(slice.text, hitRanges, activeRange, rawRanges, prefs.showWs, true, slice.startOffset)
            : isPrettyBody && editable
              ? highlightPrettyBodyEditable(slice.text, parts.head, hitRanges, activeRange, bodyRanges, prefs.showWs, true, slice.startOffset)
              : [],
    [view, isPrettyBody, slice.text, slice.startOffset, parts.head, bytes, hitRanges, activeRange, rawRanges, bodyRanges, prefs.showWs, editable],
  );

  const rawLines = useMemo(() => {
    if (view !== "raw" && !((view === "pretty" || isPrettyBody) && editable)) return [];
    return slice.text ? slice.text.split("\n") : [""];
  }, [view, isPrettyBody, editable, slice.text]);

  const lineNumbers = useMemo(() => {
    if (view === "hex" || view === "render") return [];
    if (isPrettyBody && !editable && !parts.body) return [];
    if ((view === "pretty" || isPrettyBody) && !editable && prettyView) return prettyView.visibleLineNums;
    if (isPrettyBody && editable) return Array.from({ length: rawLines.length }, (_, i) => i + 1);
    if (slice.bodyLineOffset <= 0) {
      return Array.from({ length: rawLines.length }, (_, i) => i + 1);
    }
    const [head, sep] = splitMessage(slice.text);
    const headCount = head.split("\n").length + (sep ? 1 : 0);
    return rawLines.map((_, i) => (i < headCount ? i + 1 : i + 1 + slice.bodyLineOffset));
  }, [view, isPrettyBody, editable, parts.body, prettyView, rawLines, slice.bodyLineOffset, slice.text]);

  // Synchronize backdrop scrollbar padding & wrapped visual line heights with the gutter.
  const syncEditorGeometry = useCallback(() => {
    const scroller = editable ? editor.current : readonlyPre.current;
    if (editable && editor.current && back.current) {
      const sbW = Math.max(0, editor.current.offsetWidth - editor.current.clientWidth);
      const sbH = Math.max(0, editor.current.offsetHeight - editor.current.clientHeight);
      back.current.style.paddingRight = `${10 + sbW}px`;
      back.current.style.paddingBottom = `${8 + sbH}px`;
    }
    if (gutter.current && scroller) {
      const sbH = Math.max(0, scroller.offsetHeight - scroller.clientHeight);
      gutter.current.style.paddingBottom = `${8 + sbH}px`;
      gutter.current.scrollTop = scroller.scrollTop;
    }

    if (!prefs.wrap || (view !== "raw" && view !== "pretty" && !isPrettyBody)) {
      setGutterHeights((prev) => (prev === null ? null : null));
      return;
    }

    let nextHeights: number[] | null = null;
    if ((view === "pretty" || isPrettyBody) && !editable && readonlyPre.current) {
      const rows = readonlyPre.current.querySelectorAll("[data-gutter-row]");
      nextHeights = Array.from(rows, (el) => el.getBoundingClientRect().height);
    } else if ((view === "raw" || ((view === "pretty" || isPrettyBody) && editable)) && scroller && measureRef.current && rawLines.length <= WRAP_MEASURE_LINE_CAP) {
      const mEl = measureRef.current;
      mEl.style.width = `${scroller.clientWidth}px`;
      nextHeights = Array.from(mEl.children, (el) => el.getBoundingClientRect().height);
    }

    setGutterHeights((prev) => {
      if (prev === nextHeights) return prev;
      if (prev && nextHeights && prev.length === nextHeights.length && prev.every((v, i) => Math.abs(v - nextHeights![i]) < 0.25)) {
        return prev;
      }
      return nextHeights;
    });
  }, [editable, prefs.wrap, view, isPrettyBody, rawLines.length]);

  useLayoutEffect(() => {
    syncEditorGeometry();
  }, [syncEditorGeometry, slice.text, prefs.fontSize, prettyView]);

  useEffect(() => {
    const wrap = codeWrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncEditorGeometry());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [syncEditorGeometry]);

  const updateTextareaSelection = () => {
    const el = editor.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const selected = start < end ? el.value.slice(start, end) : "";
    const info: SelectionInfo = {
      text: selected,
      start,
      end,
      chars: selected.length,
      bytes: selected ? utf8Enc.encode(selected).length : 0,
    };
    setSelectionInfo(info);
    p.onSelectionChange?.(info);
  };

  const updateReadonlySelection = () => {
    const domSel = window.getSelection();
    const pre = readonlyPre.current;
    const inside =
      domSel &&
      domSel.rangeCount > 0 &&
      pre &&
      domSel.anchorNode &&
      domSel.focusNode &&
      pre.contains(domSel.anchorNode) &&
      pre.contains(domSel.focusNode);
    const sel = inside ? domSel.toString() : "";
    const info: SelectionInfo = {
      text: sel,
      start: 0,
      end: 0,
      chars: sel.length,
      bytes: sel ? utf8Enc.encode(sel).length : 0,
    };
    setSelectionInfo(info);
    p.onSelectionChange?.(info);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = editor.current;
    const hasEdSel = editable && el && el.selectionStart < el.selectionEnd;
    const domSel = window.getSelection();
    const pre = readonlyPre.current;
    const insideRo =
      domSel &&
      domSel.rangeCount > 0 &&
      pre &&
      domSel.anchorNode &&
      domSel.focusNode &&
      pre.contains(domSel.anchorNode) &&
      pre.contains(domSel.focusNode);
    const sel = editable
      ? (el && el.selectionStart < el.selectionEnd ? el.value.slice(el.selectionStart, el.selectionEnd) : "")
      : (insideRo ? domSel.toString() : "");

    const endpointItems = p.contextMenu?.({ selection: sel, text, isResponse }) ?? [];
    const additions: MenuEntry[] = [];

    // Browser actions (when not already supplied by the parent view)
    const browserAdditions: MenuEntry[] = [];
    if (!isResponse && text.trim()) {
      const reqUrl = extractRequestUrl(text, p.target);
      if (reqUrl && /^https?:\/\//i.test(reqUrl)) {
        browserAdditions.push({
          label: "Request in browser",
          action: () => void openUrlInBrowser(reqUrl, p.onToast),
        });
      }
    }
    if (isResponse && text.trim()) {
      browserAdditions.push({
        label: "Open response in browser",
        action: () => setResponsePreviewOpen(true),
      });
    }
    if (browserAdditions.length > 0) {
      additions.push(...browserAdditions, "-");
    }

    // Copy, Codec/Diff & File actions
    if (sel) {
      additions.push({
        label: "Copy selection",
        shortcut: "Ctrl+C",
        action: () => copyText(sel, p.onToast, "Selection copied"),
      });
    }
    if (text.trim()) {
      additions.push({
        label: "Copy prettified",
        shortcut: "Ctrl+Alt+C",
        action: () => copyText(prettyFormatMessage(text), p.onToast, "Prettified message copied"),
      });
    }
    additions.push({
      label: "Copy entire message",
      action: () => copyText(text, p.onToast, "Message copied"),
    });
    const copyMoreChildren: MenuEntry[] = [];
    if (!isResponse && text.trim()) {
      const reqUrl = extractRequestUrl(text, p.target);
      if (reqUrl) {
        copyMoreChildren.push({
          label: "Copy URL",
          action: () => copyText(reqUrl, p.onToast, "URL copied"),
        });
      }
    }
    if (parts.head) {
      copyMoreChildren.push({ label: "Copy headers", action: () => copyText(parts.head, p.onToast, "Headers copied") });
    }
    if (parts.body) {
      copyMoreChildren.push({
        label: "Copy body",
        action: () => copyText(isPrettyBody && !editable ? shown : parts.body, p.onToast, "Body copied"),
      });
    }
    if (!isResponse && text.trim()) {
      if (copyMoreChildren.length > 0) copyMoreChildren.push("-");
      copyMoreChildren.push(
        { label: "Copy as fetch()", tag: "JS", action: () => copyText(toFetchSnippet(text, p.target), p.onToast, "fetch() copied") },
        { label: "Copy as Python requests", tag: "Py", action: () => copyText(toPythonRequestsSnippet(text, p.target), p.onToast, "Python snippet copied") },
        { label: "Copy as HTTPie", action: () => copyText(toHttpieSnippet(text, p.target), p.onToast, "HTTPie command copied") },
      );
    }
    if (copyMoreChildren.length > 0) {
      additions.push({ label: "Copy snippet", children: copyMoreChildren });
    }
    if (sel) {
      additions.push({
        label: "Save selected text to file…",
        action: () => {
          downloadTextFile("selection.txt", sel);
          p.onToast?.("Saved selection to file", "info");
        },
      });
    }
    if (text.trim()) {
      additions.push({
        label: "Save item…",
        action: () => {
          const reqUrl = !isResponse ? extractRequestUrl(text, p.target) : p.target;
          const fname = defaultItemFilename(reqUrl, isResponse ? "response.http" : "request.http");
          downloadTextFile(fname, buildSaveItemContent(text));
          p.onToast?.(`Saved ${fname}`, "info");
        },
      });
    }
    if (editable && p.onChange) {
      additions.push({
        label: "Paste text from file…",
        action: () => void pasteFromFile(),
      });
    }

    if (p.onSendToDecoder || p.onSendToComparer) {
      const sendCodecDiffChildren: MenuEntry[] = [];
      if (p.onSendToDecoder) {
        sendCodecDiffChildren.push({
          label: sel ? "Send selection to Codec" : "Send message to Codec",
          action: () => p.onSendToDecoder!(sel || text),
        });
      }
      if (p.onSendToComparer) {
        sendCodecDiffChildren.push({
          label: sel ? "Send selection to Diff" : "Send message to Diff",
          action: () => p.onSendToComparer!(sel || text),
        });
      }
      additions.push({ label: "Send to", children: sendCodecDiffChildren });
    }

    // Editable Transform & Request actions
    if (editable && p.onChange) {
      const noSelHint = hasEdSel ? undefined : "Select text in the editor first";
      additions.push(
        "-",
        {
          label: "Insert OOB Collaborator payload",
          action: () => void insertOobPayload(),
        },
        {
          label: "Encode / Decode",
          children: [
            {
              label: "Encode selection",
              disabled: !hasEdSel,
              hint: noSelHint,
              children: [
                { label: "URL (%XX)", action: () => transformSelection(encodeAll) },
                { label: "URL (encodeURIComponent)", action: () => transformSelection((s) => encodeCodec("url", s)) },
                { label: "Base64", action: () => transformSelection((s) => encodeCodec("base64", s)) },
                { label: "Base64URL", action: () => transformSelection((s) => encodeCodec("base64url", s)) },
                { label: "Hex", action: () => transformSelection((s) => encodeCodec("hex", s)) },
                { label: "ASCII Hex (\\xXX)", action: () => transformSelection((s) => encodeCodec("ascii-hex", s)) },
                { label: "HTML entities", action: () => transformSelection((s) => encodeCodec("html", s)) },
                { label: "Unicode escapes (\\uXXXX)", action: () => transformSelection((s) => encodeCodec("unicode", s)) },
                { label: "Gzip → Base64", action: () => void transformSelectionAsync(gzipEncodeBase64) },
              ],
            },
            {
              label: "Decode selection",
              disabled: !hasEdSel,
              hint: noSelHint,
              children: [
                { label: "URL", action: () => transformSelection((s) => decode(s, true)) },
                { label: "Base64", action: () => transformSelection((s) => decodeCodec("base64", s)) },
                { label: "Base64URL", action: () => transformSelection((s) => decodeCodec("base64url", s)) },
                { label: "Hex", action: () => transformSelection((s) => decodeCodec("hex", s)) },
                { label: "ASCII Hex (\\xXX)", action: () => transformSelection((s) => decodeCodec("ascii-hex", s)) },
                { label: "HTML entities", action: () => transformSelection((s) => decodeCodec("html", s)) },
                { label: "Unicode escapes", action: () => transformSelection((s) => decodeCodec("unicode", s)) },
                { label: "Gunzip (from Base64/raw)", action: () => void transformSelectionAsync(gzipDecodeFromText) },
              ],
            },
            {
              label: "Hash selection",
              disabled: !hasEdSel,
              hint: noSelHint,
              children: [
                { label: "MD5 (in-place)", action: () => transformSelection(md5Hex) },
                { label: "SHA-1 (in-place)", action: () => void transformSelectionAsync((s) => digestHex("SHA-1", s)) },
                { label: "SHA-256 (in-place)", action: () => void transformSelectionAsync((s) => digestHex("SHA-256", s)) },
                { label: "SHA-512 (in-place)", action: () => void transformSelectionAsync((s) => digestHex("SHA-512", s)) },
              ],
            },
            "-",
            {
              label: "URL-encode as you type",
              toggle: {
                checked: urlEncodeAsYouType,
                onToggle: () => {
                  setUrlEncodeAsYouType((prev) => {
                    const next = !prev;
                    p.onToast?.(
                      next ? "URL-encode as you type enabled" : "URL-encode as you type disabled",
                      "info",
                    );
                    return next;
                  });
                },
              },
            },
          ],
        },
      );

      if (p.allowRequestTools !== false && !isResponse) {
        additions.push(
          "-",
          {
            label: "Change request method (GET ↔ POST)",
            action: () => p.onChange!(withBody(toggleRequestMethod(text), p.value)),
          },
          {
            label: "Convert body format",
            children: [
              { label: "application/x-www-form-urlencoded", action: () => p.onChange!(withBody(convertBodyFormat(text, "urlencoded"), p.value)) },
              { label: "application/json", action: () => p.onChange!(withBody(convertBodyFormat(text, "json"), p.value)) },
              { label: "multipart/form-data", action: () => p.onChange!(withBody(convertBodyFormat(text, "multipart"), p.value)) },
            ],
          },
          {
            label: "Update Content-Length",
            action: () => p.onChange!(withBody(updateContentLengthHeader(text), p.value)),
          },
          {
            label: "Paste host / URL as request…",
            action: () => {
              setPasteUrlVal("");
              setPasteUrlOpen(true);
            },
          },
        );
      }
    }

    // Edit actions (Cut / Copy / Paste / Search for selection)
    const editItems: MenuEntry[] = [];
    if (p.onChange && !editable) {
      editItems.push({
        label: "Switch to Pretty mode to edit",
        hint: "Hex view is read-only",
        action: () => setMode("pretty"),
      });
    } else if (editable && p.onChange) {
      editItems.push(
        { label: "Cut", shortcut: "Ctrl+X", disabled: !hasEdSel, action: cutSelection },
        { label: "Copy", shortcut: "Ctrl+C", disabled: !sel, action: () => copyText(sel, p.onToast, "Copied") },
        { label: "Paste", shortcut: "Ctrl+V", action: () => void pasteFromClipboard() },
      );
    }
    if (sel) {
      editItems.push({
        label: "Search for selection",
        action: () => {
          setQuery(sel);
          setSearchOpen(true);
        },
      });
    }
    if (editItems.length > 0) {
      additions.push("-", ...editItems);
    }

    openMenu(e, mergeCategoryMenus(endpointItems, additions));
  };

  const applyPasteUrl = () => {
    const parsed = requestFromUrl(pasteUrlVal);
    if (!parsed) {
      p.onToast?.("Enter a valid http:// or https:// URL", "error");
      return;
    }
    p.onChange?.(parsed.request);
    p.onTargetFromUrl?.(parsed.target);
    setPasteUrlOpen(false);
    p.onToast?.(`Loaded ${parsed.target}`, "info");
  };

  const fontStyle = { fontSize: `${prefs.fontSize}px` };

  return (
    <div className="msg">
      <div className="msg-bar">
        <span className="msg-title">{p.title}</span>
        <div className="seg">
          {(isResponse ? ["pretty", "pretty-body", "raw", "hex", "render"] : ["pretty", "pretty-body", "raw", "hex"]).map((m) => (
            <button key={m} className={view === m ? "on" : ""} onClick={() => setMode(m as Mode)}>
              {m === "raw" ? "Raw" : m === "pretty" ? "Pretty" : m === "pretty-body" ? "Pretty body" : m === "hex" ? "Hex" : "Render"}
            </button>
          ))}
        </div>
        {isPrettyBody && (
          <div className="seg" aria-label="Pretty body quick actions">
            <button
              type="button"
              disabled={!shown}
              onClick={() => copyText(shown, p.onToast, "Body copied")}
              title="Copy formatted body to clipboard"
            >
              Copy body
            </button>
            {!editable && foldableCount > 0 && (
              <button
                type="button"
                onClick={toggleFoldAll}
                title={allFolded ? "Expand all folded blocks" : "Collapse all foldable blocks"}
              >
                {allFolded ? "Unfold all" : "Fold all"}
              </button>
            )}
          </div>
        )}

        <div className="toolbar-end">
          {editable && urlEncodeAsYouType && (
            <button
              type="button"
              className="btn small"
              onClick={() => setUrlEncodeAsYouType(false)}
              title="URL-encode as you type is ON — click to turn off"
            >
              %XX typing ON
            </button>
          )}
          {p.extra}
          <button
            type="button"
            className={`icon-btn tiny msg-search-btn${isSearchVisible ? " active-accent" : ""}`}
            onClick={() => {
              if (isSearchVisible) {
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
                setTimeout(() => {
                  searchInputRef.current?.focus();
                  searchInputRef.current?.select();
                }, 20);
              }
            }}
            title={isSearchVisible ? "Close search (keeps typed query)" : "Search message (⌘/Ctrl+F)"}
            aria-label="Search message"
            aria-expanded={isSearchVisible}
          >
            ⌕
          </button>
          {view !== "hex" && view !== "render" && (
            <div className="seg msg-editor-toggles" aria-label="Editor display toggles">
              <button
                type="button"
                className={prefs.wrap ? "on" : ""}
                onClick={() => updatePrefs({ wrap: !prefs.wrap })}
                title={prefs.wrap ? "Word wrap is ON (click for horizontal scroll)" : "Word wrap is OFF (click to wrap lines)"}
                aria-pressed={prefs.wrap}
              >
                ↩
              </button>
              <button
                type="button"
                className={prefs.showWs ? "on" : ""}
                onClick={() => updatePrefs({ showWs: !prefs.showWs })}
                title="Show non-printable and whitespace characters (spaces, tabs, CR/LF)"
                aria-pressed={prefs.showWs}
              >
                \n
              </button>
              <button
                ref={optionsBtnRef}
                type="button"
                className={showOptionsMenu ? "on" : ""}
                onClick={() => setShowOptionsMenu((v) => !v)}
                title="Editor display and formatting options"
                aria-expanded={showOptionsMenu}
                aria-label="Editor options"
              >
                ≡
              </button>
              <AnchoredPopover
                open={showOptionsMenu}
                anchorRef={optionsBtnRef}
                onClose={() => setShowOptionsMenu(false)}
                className="editor-opts-popover"
                ariaLabel="Editor options"
              >
                <div className="popover-head">
                  <span>Editor Options</span>
                  <button type="button" className="icon-btn tiny" onClick={() => setShowOptionsMenu(false)} aria-label="Close">×</button>
                </div>
                <div className="popover-section">
                  <div className="popover-field-row">
                    <span className="label">Font size</span>
                    <div className="seg">
                      {[11, 12, 13, 14, 15].map((sz) => (
                        <button key={sz} type="button" className={prefs.fontSize === sz ? "on" : ""} onClick={() => updatePrefs({ fontSize: sz })}>
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="check popover-check">
                    <input type="checkbox" checked={prefs.wrap} onChange={(e) => updatePrefs({ wrap: e.target.checked })} />
                    Word wrap lines
                  </label>
                  <label className="check popover-check">
                    <input type="checkbox" checked={prefs.showWs} onChange={(e) => updatePrefs({ showWs: e.target.checked })} />
                    Show whitespace / non-printable chars
                  </label>
                  <label className="check popover-check">
                    <input type="checkbox" checked={prefs.autoScrollMatch} onChange={(e) => updatePrefs({ autoScrollMatch: e.target.checked })} />
                    Auto-scroll to first search match
                  </label>
                </div>
                {editable && p.onChange && (
                  <div className="popover-section">
                    <div className="popover-section-title">Quick Message Actions</div>
                    <div className="col gap-xs">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          p.onChange!(withBody(prettyFormatMessage(text, true), p.value));
                          setShowOptionsMenu(false);
                        }}
                      >
                        Format / Pretty-print body
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          const hasCrlf = /\r\n/.test(p.value);
                          p.onChange!(hasCrlf ? p.value.replace(/\r\n/g, "\n") : p.value.replace(/\n/g, "\r\n"));
                          setShowOptionsMenu(false);
                        }}
                      >
                        Toggle CRLF ↔ LF line endings
                      </button>
                      {!isResponse && (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            p.onChange!(withBody(updateContentLengthHeader(text), p.value));
                            setShowOptionsMenu(false);
                          }}
                        >
                          Update Content-Length
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </AnchoredPopover>
            </div>
          )}
          {p.headerExtra}
        </div>
      </div>

      {p.onChange && view === "hex" && (
        <div className="readonly-mode-bar" role="status">
          <span className="muted">Hex view is read-only.</span>
          <button type="button" className="btn tiny" onClick={() => setMode("pretty")}>
            Switch to Pretty to edit
          </button>
        </div>
      )}

      <div className="msg-editor-shell">
        {lineNumbers.length > 0 && (
          <div className="msg-gutter mono" ref={gutter} style={fontStyle} aria-hidden>
            {lineNumbers.map((n, idx) => (
              <div
                key={idx}
                className="msg-gutter-line"
                style={gutterHeights?.[idx] ? { height: `${gutterHeights[idx]}px` } : undefined}
              >
                {n}
              </div>
            ))}
          </div>
        )}

        <div className="code-wrap" ref={codeWrapRef}>
          {prefs.wrap && (view === "raw" || ((view === "pretty" || isPrettyBody) && editable)) && rawLines.length <= WRAP_MEASURE_LINE_CAP && (
            <div
              ref={measureRef}
              className="code wrap-measure mono"
              style={fontStyle}
              aria-hidden
            >
              {rawLines.map((line, i) => (
                <div key={i}>{line || "\u200b"}</div>
              ))}
            </div>
          )}

          {view === "render" ? (
            <div className="render">
              {!text.trim() ? (
                <div className="blank">{p.placeholder || "No response yet."}</div>
              ) : tooBig ? (
                <div className="blank">
                  {(text.length / 1048576).toFixed(1)} MB response
                  <button className="btn small" onClick={() => setBig(true)}>
                    Render anyway
                  </button>
                </div>
              ) : rendered?.kind === "html" ? (
                <>
                  <div className="render-note muted">Scripts, forms and remote resources are blocked.</div>
                  <iframe title="Rendered response" sandbox="" srcDoc={rendered.srcdoc} referrerPolicy="no-referrer" />
                </>
              ) : rendered?.kind === "image" ? (
                <img alt="Response image" src={rendered.src} />
              ) : (
                <div className="blank">Can&apos;t render this content type ({rendered?.kind === "none" ? rendered.type : ""}).</div>
              )}
            </div>
          ) : editable ? (
            <>
              <pre
                className={`code backdrop${prefs.wrap ? "" : " no-wrap"}`}
                ref={back}
                style={fontStyle}
                aria-hidden
              >
                {rawNodes}
                {"\n"}
              </pre>
              <textarea
                ref={(el) => {
                  editor.current = el;
                  if (p.editorRef) p.editorRef.current = el;
                }}
                wrap={prefs.wrap ? "soft" : "off"}
                className={`code editor${prefs.wrap ? "" : " no-wrap"}`}
                style={fontStyle}
                onContextMenu={handleContextMenu}
                onSelect={updateTextareaSelection}
                onKeyUp={updateTextareaSelection}
                onMouseUp={updateTextareaSelection}
                onKeyDown={(e) => {
                  const chord = chordOf(e.nativeEvent, MAC);
                  if (chord === "Mod+F") {
                    e.preventDefault();
                    setSearchOpen(true);
                    setTimeout(() => {
                      searchInputRef.current?.focus();
                      searchInputRef.current?.select();
                    }, 20);
                    return;
                  }
                  const encode = matches("editor.urlEncode", chord, e.currentTarget, MAC);
                  if (encode || matches("editor.urlDecode", chord, e.currentTarget, MAC)) {
                    e.preventDefault();
                    transformSelection(encode ? encodeAll : (s) => decode(s, true));
                    return;
                  }
                  if (urlEncodeAsYouType && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
                    const encoded = urlEncodeKeyChar(e.key);
                    if (encoded) {
                      e.preventDefault();
                      insertTextAtCursor(encoded);
                    }
                  }
                }}
                spellCheck={false}
                value={isPrettyBody ? parts.body : text}
                placeholder={isPrettyBody && text.trim() && !parts.body ? "Empty body — type here to add a body (headers stay intact)" : p.placeholder}
                onChange={(e) => commitEditorValue(e.target.value)}
                onScroll={(e) => {
                  if (back.current) {
                    back.current.scrollTop = e.currentTarget.scrollTop;
                    back.current.scrollLeft = e.currentTarget.scrollLeft;
                  }
                  if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
                }}
              />
            </>
          ) : isPrettyBody && !editable && text.trim() && !parts.body ? (
            <div className="pretty-empty-body">
              <span className="muted">No body in this {isResponse ? "response" : "request"}.</span>
              <button type="button" className="btn small" onClick={() => setMode("pretty")}>
                Show headers (Pretty)
              </button>
            </div>
          ) : (view === "pretty" || isPrettyBody) && prettyView ? (
            <pre
              ref={readonlyPre}
              className={`code pretty-code${prefs.wrap ? "" : " no-wrap"}`}
              style={fontStyle}
              onContextMenu={handleContextMenu}
              onMouseUp={updateReadonlySelection}
              onKeyUp={updateReadonlySelection}
              onScroll={(e) => {
                if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
              }}
            >
              {text ? (
                <>
                  {prettyView.headRows}
                  {prettyView.renderedLines}
                </>
              ) : (
                <span className="muted">{p.placeholder}</span>
              )}
            </pre>
          ) : (
            <pre
              ref={readonlyPre}
              className={`code${prefs.wrap ? "" : " no-wrap"}`}
              style={fontStyle}
              onContextMenu={handleContextMenu}
              onMouseUp={updateReadonlySelection}
              onKeyUp={updateReadonlySelection}
              onScroll={(e) => {
                if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
              }}
            >
              {text ? rawNodes : <span className="muted">{p.placeholder}</span>}
            </pre>
          )}
        </div>
      </div>

      {isSearchVisible && (
        <div className="msg-foot">
          <div className="search-box">
            <input
              ref={searchInputRef}
              className={`search${searchResult.error ? " search-err" : ""}`}
              placeholder={regexMode ? "Regex search…" : "Search…"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setQuery("");
                  setSearchOpen(false);
                  editor.current?.focus();
                  return;
                }
                if (e.key === "Enter" && hitRanges.length > 0) {
                  e.preventDefault();
                  jumpHit(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <div className="seg">
              <button type="button" disabled={hitRanges.length === 0} onClick={() => jumpHit(-1)} title="Previous match (Shift+Enter)" aria-label="Previous match">
                ←
              </button>
              <button type="button" disabled={hitRanges.length === 0} onClick={() => jumpHit(1)} title="Next match (Enter)" aria-label="Next match">
                →
              </button>
            </div>
            <button
              ref={searchSetBtnRef}
              type="button"
              className={`icon-btn tiny${caseSensitive || regexMode ? " active-accent" : ""}`}
              onClick={() => setShowSearchSettings((v) => !v)}
              title="Search settings (case sensitivity, regex, auto-scroll)"
              aria-label="Search settings"
              aria-expanded={showSearchSettings}
            >
              ⚙
            </button>
            <AnchoredPopover
              open={showSearchSettings}
              anchorRef={searchSetBtnRef}
              onClose={() => setShowSearchSettings(false)}
              preferSide="top"
              className="search-opts-popover"
              ariaLabel="Search settings"
            >
              <label className="check popover-check">
                <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
                Case sensitive
              </label>
              <label className="check popover-check">
                <input type="checkbox" checked={regexMode} onChange={(e) => setRegexMode(e.target.checked)} />
                Regex mode
              </label>
              <label className="check popover-check">
                <input type="checkbox" checked={prefs.autoScrollMatch} onChange={(e) => updatePrefs({ autoScrollMatch: e.target.checked })} />
                Auto-scroll to match on response
              </label>
            </AnchoredPopover>
            <button
              ref={searchHelpBtnRef}
              type="button"
              className="icon-btn tiny"
              onClick={() => setShowSearchHelp((v) => !v)}
              title="Search help"
              aria-label="Search help"
              aria-expanded={showSearchHelp}
            >
              ?
            </button>
            <AnchoredPopover
              open={showSearchHelp}
              anchorRef={searchHelpBtnRef}
              onClose={() => setShowSearchHelp(false)}
              preferSide="top"
              className="search-help-popover"
              ariaLabel="Search help"
            >
              <div className="popover-section-title">Search Tips</div>
              <p className="muted small">Use <strong>Enter</strong> / <strong>Shift+Enter</strong> or arrows to jump matches.</p>
              <p className="muted small">Enable <strong>Regex mode</strong> in ⚙ to search patterns such as <code>token=[a-z0-9]+</code> or <code>HTTP/\d\.\d (4|5)\d\d</code>.</p>
            </AnchoredPopover>
            <button
              type="button"
              className="icon-btn tiny search-close-btn"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              title="Close search (Esc)"
              aria-label="Close search"
            >
              ×
            </button>
          </div>

          <span className={`muted${searchResult.error ? " error" : ""}`} title={searchResult.error ?? undefined}>
            {searchResult.error
              ? "Invalid regex"
              : query
              ? hitRanges.length > 0
                ? `${safeActiveIdx + 1} of ${hitRanges.length} matches`
                : "0 matches"
              : `${bytes.length} bytes`}
          </span>

          {selectionInfo.chars > 0 && (
            <span className="chip sel-chip" title={`Selected ${selectionInfo.chars} characters (${selectionInfo.bytes} UTF-8 bytes)`}>
              Sel: {selectionInfo.chars}c / {selectionInfo.bytes}B
            </span>
          )}

          {slice.hidden > 0 && view !== "hex" && (
            <button className="link small" onClick={() => setAll(true)} title="Long messages make the whole window slow">
              {Math.round(slice.hidden / 1024)} KB not shown · Show all
            </button>
          )}
        </div>
      )}

      {pasteUrlOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Paste URL as request" onMouseDown={() => setPasteUrlOpen(false)}>
          <div className="modal-box" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <span>Paste URL as Request</span>
              <button type="button" className="icon-btn tiny" onClick={() => setPasteUrlOpen(false)} aria-label="Close">×</button>
            </div>
            <div className="modal-body">
              <label className="label" htmlFor="paste-url-input">Full URL (https://host:port/path?query)</label>
              <input
                id="paste-url-input"
                className="input mono"
                autoFocus
                placeholder="https://example.com/api/v1/items?id=1"
                value={pasteUrlVal}
                onChange={(e) => setPasteUrlVal(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && applyPasteUrl()}
              />
            </div>
            <div className="modal-foot">
              <button type="button" className="btn small" onClick={() => setPasteUrlOpen(false)}>Cancel</button>
              <button type="button" className="btn primary small" onClick={applyPasteUrl}>Load Request</button>
            </div>
          </div>
        </div>
      )}

      {responsePreviewOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Response browser preview"
          onMouseDown={() => setResponsePreviewOpen(false)}
        >
          <div
            className="modal-box"
            style={{ width: "min(960px, 90vw)", height: "min(78vh, 720px)", display: "flex", flexDirection: "column" }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <span>Response Preview (Sandboxed)</span>
              <button type="button" className="icon-btn tiny" onClick={() => setResponsePreviewOpen(false)} aria-label="Close">×</button>
            </div>
            <div className="modal-body" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: 0 }}>
              {(() => {
                const preview = text.trim() ? renderable(normalizeHead(p.value)) : null;
                if (preview?.kind === "html") {
                  return (
                    <iframe
                      className="render"
                      sandbox=""
                      title="Sandboxed response preview"
                      srcDoc={preview.srcdoc}
                      style={{ width: "100%", height: "100%", border: 0, background: "#ffffff" }}
                    />
                  );
                }
                if (preview?.kind === "image") {
                  return (
                    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, overflow: "auto" }}>
                      <img src={preview.src} alt="Response preview" style={{ maxWidth: "100%", maxHeight: "100%" }} />
                    </div>
                  );
                }
                return (
                  <pre className="code" style={{ flex: 1, margin: 0, padding: 14, overflow: "auto" }}>
                    {parts.body || text}
                  </pre>
                );
              })()}
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  const fname = defaultItemFilename(p.target, "response.html");
                  downloadTextFile(fname, parts.body || text);
                  p.onToast?.(`Saved ${fname}`, "info");
                }}
              >
                Save response body…
              </button>
              <button type="button" className="btn primary small" onClick={() => setResponsePreviewOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <Menu menu={menu} close={closeMenu} />
    </div>
  );
}
