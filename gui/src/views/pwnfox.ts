// PwnFox browser container highlighting (`X-Pwnfox-Color`): settings helpers for Settings › Proxy
// and color/tag helpers for Proxy › Traffic and Proxy › Intercept.

export interface PwnFoxSettings {
  enabled: boolean;
  strip_header: boolean;
}

export const DEFAULT_PWNFOX: PwnFoxSettings = { enabled: false, strip_header: true };

export const PWNFOX_COLORS = [
  "blue",
  "turquoise",
  "cyan",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
  "magenta",
  "gray",
  "grey",
] as const;

const COLOR_SET = new Set<string>(PWNFOX_COLORS);

/** Parses `proxy pwnfox show` / `set` output, filling in defaults for missing fields. */
export function pwnfoxFrom(data: unknown): PwnFoxSettings {
  const d = (data && typeof data === "object" ? data : {}) as { enabled?: unknown; strip_header?: unknown };
  return {
    enabled: d.enabled === true,
    strip_header: typeof d.strip_header === "boolean" ? d.strip_header : true,
  };
}

/** CLI arguments for `proxy pwnfox set`. */
export function pwnfoxSetArgs(patch: Partial<PwnFoxSettings>): string[] {
  const args = ["proxy", "pwnfox", "set"];
  if (patch.enabled !== undefined) args.push(`--enabled=${patch.enabled}`);
  if (patch.strip_header !== undefined) args.push(`--strip-header=${patch.strip_header}`);
  return args;
}

const TURQUOISE_ALIASES = new Set([
  "teal",
  "aqua",
  "turqoise",
  "torquoise",
  "turquois",
  "light_blue",
  "lightblue",
  "light-blue",
  "#00c79a",
  "#14b8a6",
  "#37adff",
]);

/** Normalizes a PwnFox color string if it is a supported color name; otherwise null. */
export function pwnfoxColor(color: string | null | undefined): string | null {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  if (COLOR_SET.has(c)) return c;
  if (TURQUOISE_ALIASES.has(c)) return "turquoise";
  return null;
}

/** Extracts the PwnFox color from a history row's `tags` (`pwnfox:<color>`), if present. */
export function pwnfoxColorFromTags(tags: string[] | null | undefined): string | null {
  for (const t of tags ?? []) {
    if (t.startsWith("pwnfox:")) {
      const c = pwnfoxColor(t.slice(7));
      if (c) return c;
    }
  }
  return null;
}

/** True for tags that solely represent row highlight, custom highlight title, or PwnFox container colors. */
export function isColorTag(tag: string): boolean {
  if (tag === "highlight") return true;
  if (tag.startsWith("hl-title:")) return true;
  if (tag.startsWith("pwnfox:")) return pwnfoxColor(tag.slice(7)) !== null;
  if (tag.startsWith("highlight:")) return pwnfoxColor(tag.slice(10)) !== null;
  return false;
}

/** Filters out row-color tags so the Traffic Notes column stays dedicated to user notes and operational tags. */
export function nonColorTags(tags: string[] | null | undefined): string[] {
  return (tags ?? []).filter((t) => !isColorTag(t));
}

/** Row CSS class combining manual highlight (`hl`) and PwnFox container tint (`pwnfox-<color>`). */
export function pwnfoxRowClass(color: string | null | undefined, highlighted = false): string | undefined {
  const c = pwnfoxColor(color);
  const parts: string[] = [];
  if (highlighted) parts.push("hl");
  if (c) parts.push(`pwnfox-${c}`);
  return parts.length ? parts.join(" ") : undefined;
}

/** Formats a history tag for display when tags are rendered explicitly. */
export function pwnfoxTagLabel(tag: string): { text: string; color: string | null; title?: string } {
  if (tag.startsWith("pwnfox:")) {
    const color = pwnfoxColor(tag.slice(7));
    if (color) {
      return {
        text: color,
        color,
        title: `PwnFox container: ${color} (filter: tag:${tag})`,
      };
    }
  }
  if (tag.startsWith("highlight:")) {
    const color = pwnfoxColor(tag.slice(10));
    if (color) {
      return {
        text: color,
        color,
        title: `Highlight: ${color} (filter: tag:${tag})`,
      };
    }
  }
  return { text: tag, color: null };
}
