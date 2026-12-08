// Pure markdown/rich-note formatting helpers for Replay Notes: inserts styles, wraps
// selections, and parses notes into structured blocks & inline spans without HTML injection.

export type NoteStyle = "normal" | "h1" | "h2" | "h3" | "code";

export interface InlineSegment {
  kind: "text" | "bold" | "italic" | "strike" | "code" | "link";
  text: string;
  href?: string;
}

export interface NoteBlock {
  kind: "heading" | "paragraph" | "ul" | "ol" | "code";
  level?: 1 | 2 | 3;
  lines?: string[];
  text?: string;
}

export function wrapSelectionText(
  value: string,
  start: number,
  end: number,
  prefix: string,
  suffix = prefix,
  placeholder = "text",
): { next: string; selStart: number; selEnd: number } {
  const s = Math.max(0, Math.min(start, value.length));
  const e = Math.max(s, Math.min(end, value.length));
  const chosen = value.slice(s, e) || placeholder;
  const next = value.slice(0, s) + prefix + chosen + suffix + value.slice(e);
  return {
    next,
    selStart: s + prefix.length,
    selEnd: s + prefix.length + chosen.length,
  };
}

export function detectLineStyle(value: string, cursor: number): NoteStyle {
  const pos = Math.max(0, Math.min(cursor, value.length));
  const before = value.slice(0, pos).replace(/\r\n/g, "\n");
  const fenceMatches = before.match(/^```/gm);
  if (fenceMatches && fenceMatches.length % 2 === 1) return "code";
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEndRaw = value.replace(/\r\n/g, "\n").indexOf("\n", before.length);
  const line = value.replace(/\r\n/g, "\n").slice(lineStart, lineEndRaw < 0 ? undefined : lineEndRaw);
  if (/^###\s+/.test(line)) return "h3";
  if (/^##\s+/.test(line)) return "h2";
  if (/^#\s+/.test(line)) return "h1";
  return "normal";
}

export function applyLinePrefix(
  value: string,
  start: number,
  end: number,
  mode: "ul" | "ol" | NoteStyle,
): { next: string; selStart: number; selEnd: number } {
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEndRaw = value.indexOf("\n", end);
  const lineEnd = lineEndRaw < 0 ? value.length : lineEndRaw;
  const segment = value.slice(lineStart, lineEnd);

  if (mode === "code") {
    const wrapped = segment.startsWith("```") ? segment : `\`\`\`\n${segment}\n\`\`\``;
    const next = value.slice(0, lineStart) + wrapped + value.slice(lineEnd);
    return { next, selStart: lineStart, selEnd: lineStart + wrapped.length };
  }

  const lines = segment.split("\n").map((line, i) => {
    const clean = line.replace(/^(#{1,3}\s+|- |\d+\.\s+)/, "");
    if (mode === "normal") return clean;
    if (mode === "h1") return `# ${clean}`;
    if (mode === "h2") return `## ${clean}`;
    if (mode === "h3") return `### ${clean}`;
    if (mode === "ul") return `- ${clean}`;
    return `${i + 1}. ${clean}`;
  });
  const replaced = lines.join("\n");
  const next = value.slice(0, lineStart) + replaced + value.slice(lineEnd);
  return { next, selStart: lineStart, selEnd: lineStart + replaced.length };
}

export function safeLinkHref(rawUrl: string): string | null {
  const t = rawUrl.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t) || t.startsWith("/")) return t;
  return null;
}

export function parseInlineNote(text: string): InlineSegment[] {
  const out: InlineSegment[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]\n]+)\]\(([^)\n]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    const tok = m[0];
    if (tok.startsWith("`")) out.push({ kind: "code", text: tok.slice(1, -1) });
    else if (tok.startsWith("**")) out.push({ kind: "bold", text: tok.slice(2, -2) });
    else if (tok.startsWith("~~")) out.push({ kind: "strike", text: tok.slice(2, -2) });
    else if (tok.startsWith("*")) out.push({ kind: "italic", text: tok.slice(1, -1) });
    else if (m[2] && m[3]) {
      const safe = safeLinkHref(m[3]);
      if (safe) out.push({ kind: "link", text: m[2], href: safe });
      else out.push({ kind: "text", text: `${m[2]} (${m[3]})` });
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export function parseNoteBlocks(markdown: string): NoteBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: NoteBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({ kind: "code", text: codeLines.join("\n") });
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push({ kind: "heading", level: h[1].length as 1 | 2 | 3, text: h[2] });
      i++;
      continue;
    }
    if (/^-\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^-\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^-\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ul", lines: items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ol", lines: items });
      continue;
    }
    if (line.trim()) {
      blocks.push({ kind: "paragraph", text: line });
    }
    i++;
  }
  return blocks;
}
