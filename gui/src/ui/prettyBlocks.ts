// Pure syntax tokenizing, language detection, and collapsible block detection for HttpView Pretty mode.

export type BodyLang = "json" | "xml" | "css" | "js" | "multipart" | "urlencoded" | "plain";

export interface PrettyToken {
  text: string;
  cls?: string;
}

export interface FoldableBlock {
  startLine: number;
  endLine: number;
  summary: string;
}

export function detectBodyLanguage(head: string, body: string): BodyLang {
  const ct = /^content-type:\s*([^\r\n]+)/im.exec(head)?.[1]?.toLowerCase() ?? "";
  const trimmed = body.trim();
  if (ct.includes("json") || (trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    return "json";
  }
  if (ct.includes("xml") || ct.includes("html") || /^<!doctype|^<[A-Za-z_]/i.test(trimmed)) {
    return "xml";
  }
  if (ct.includes("text/css")) return "css";
  if (ct.includes("javascript") || ct.includes("ecmascript")) return "js";
  if (ct.includes("multipart/form-data")) return "multipart";
  if (ct.includes("application/x-www-form-urlencoded")) return "urlencoded";
  return "plain";
}

export function findFoldableBlocks(lines: string[], lang: BodyLang): Map<number, FoldableBlock> {
  const blocks = new Map<number, FoldableBlock>();
  if (lang === "json" || lang === "js" || lang === "css") {
    const stack: { line: number; ch: "{" | "[" }[] = [];
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trimEnd();
      const last = t[t.length - 1];
      if (last === "{" || last === "[") {
        stack.push({ line: i, ch: last });
      } else if (/^\s*[}\]],?$/.test(t) && stack.length > 0) {
        const open = stack.pop()!;
        if (i - open.line >= 2) {
          blocks.set(open.line, {
            startLine: open.line,
            endLine: i,
            summary: open.ch === "{" ? `{ … ${i - open.line} lines }` : `[ … ${i - open.line} lines ]`,
          });
        }
      }
    }
  } else if (lang === "xml") {
    const stack: { line: number; tag: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      const closeOnly = /^<\/([A-Za-z_][\w:.-]*)>/.exec(t);
      if (closeOnly) {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].tag === closeOnly[1]) {
            const open = stack.splice(k, 1)[0];
            if (i - open.line >= 2) {
              blocks.set(open.line, {
                startLine: open.line,
                endLine: i,
                summary: `<${open.tag}> … ${i - open.line} lines </${open.tag}>`,
              });
            }
            break;
          }
        }
        continue;
      }
      const openOnly = /^<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>$/.exec(t);
      if (openOnly && !t.endsWith("/>")) {
        stack.push({ line: i, tag: openOnly[1] });
      }
    }
  } else if (lang === "multipart") {
    let start = -1;
    let partName = "";
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (t.startsWith("--")) {
        if (start >= 0 && i - start >= 3) {
          blocks.set(start, {
            startLine: start,
            endLine: i - 1,
            summary: partName ? `part "${partName}" (${i - start} lines)` : `part (${i - start} lines)`,
          });
        }
        start = t.endsWith("--") ? -1 : i;
        partName = "";
      } else if (start >= 0 && !partName) {
        const nm = /name="([^"]+)"/i.exec(t);
        if (nm) partName = nm[1];
      }
    }
  }
  return blocks;
}

export function tokenizeBodyLine(line: string, lang: BodyLang): PrettyToken[] {
  if (!line) return [{ text: "" }];

  if (lang === "multipart") {
    if (line.startsWith("--")) return [{ text: line, cls: "tok-boundary" }];
    const hdr = /^([A-Za-z0-9-]+)(:\s*)(.*)$/.exec(line);
    if (hdr) {
      return [
        { text: hdr[1], cls: "h-name" },
        { text: hdr[2] },
        { text: hdr[3], cls: "h-value" },
      ];
    }
  }

  if (lang === "urlencoded") {
    const eq = line.indexOf(" = ");
    if (eq > 0) {
      return [
        { text: line.slice(0, eq), cls: "tok-key" },
        { text: " = ", cls: "tok-punct" },
        { text: line.slice(eq + 3), cls: "tok-str" },
      ];
    }
    const tokens: PrettyToken[] = [];
    const parts = line.split("&");
    parts.forEach((part, idx) => {
      if (idx > 0) tokens.push({ text: "&", cls: "tok-punct" });
      const i = part.indexOf("=");
      if (i > 0) {
        tokens.push({ text: part.slice(0, i), cls: "tok-key" });
        tokens.push({ text: "=", cls: "tok-punct" });
        if (i + 1 < part.length) tokens.push({ text: part.slice(i + 1), cls: "tok-str" });
      } else if (part) {
        tokens.push({ text: part, cls: "tok-key" });
      }
    });
    return tokens.length ? tokens : [{ text: line }];
  }

  if (lang === "json") {
    const tokens: PrettyToken[] = [];
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:]/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) tokens.push({ text: line.slice(last, m.index) });
      if (m[1]) {
        tokens.push({ text: m[1], cls: m[2] ? "tok-key" : "tok-str" });
        if (m[2]) tokens.push({ text: m[2], cls: "tok-punct" });
      } else if (m[3]) {
        tokens.push({ text: m[3], cls: "tok-bool" });
      } else if (/^-?\d/.test(m[0])) {
        tokens.push({ text: m[0], cls: "tok-num" });
      } else {
        tokens.push({ text: m[0], cls: "tok-punct" });
      }
      last = m.index + m[0].length;
    }
    if (last < line.length) tokens.push({ text: line.slice(last) });
    return tokens;
  }

  if (lang === "xml") {
    const tokens: PrettyToken[] = [];
    const re = /<!--[\s\S]*?-->|<\/?[A-Za-z_][\w:.-]*|\/?>|[A-Za-z_:][\w:.-]*(?=\s*=)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) tokens.push({ text: line.slice(last, m.index) });
      const tok = m[0];
      if (tok.startsWith("<!--")) tokens.push({ text: tok, cls: "tok-comment" });
      else if (tok.startsWith("<") || tok === ">" || tok === "/>") tokens.push({ text: tok, cls: "tok-tag" });
      else if (tok.startsWith('"') || tok.startsWith("'")) tokens.push({ text: tok, cls: "tok-str" });
      else tokens.push({ text: tok, cls: "tok-key" });
      last = m.index + tok.length;
    }
    if (last < line.length) tokens.push({ text: line.slice(last) });
    return tokens;
  }

  if (lang === "css" || lang === "js") {
    const tokens: PrettyToken[] = [];
    const re = /\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|async|await|true|false|null|undefined|important)\b|-?\d+(?:\.\d+)?(?:px|em|rem|%|ms|s)?/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) tokens.push({ text: line.slice(last, m.index) });
      const tok = m[0];
      if (tok.startsWith("//") || tok.startsWith("/*")) tokens.push({ text: tok, cls: "tok-comment" });
      else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) tokens.push({ text: tok, cls: "tok-str" });
      else if (/^-?\d/.test(tok)) tokens.push({ text: tok, cls: "tok-num" });
      else tokens.push({ text: tok, cls: "tok-bool" });
      last = m.index + tok.length;
    }
    if (last < line.length) tokens.push({ text: line.slice(last) });
    return tokens;
  }

  return [{ text: line }];
}
