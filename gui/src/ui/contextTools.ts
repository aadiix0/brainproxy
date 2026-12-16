// Pure TypeScript helpers and reusable CLI-backed actions for Burp-style context menu tools:
// URL-encode-as-you-type, host/scope regex helpers, file save/load, OOB payload fetch,
// passive scan trigger, managed browser handoff, and Site Map focus dispatch.

import { run } from "../api.ts";
import { dispatchScopeChanged } from "../views/scopeMatcher.ts";

export const SHOW_SITE_MAP_FOCUS = "brainproxy:sitemap:focus";

export interface SiteMapFocusDetail {
  url?: string;
  host?: string;
  historyId?: number;
}

export function dispatchFocusSiteMap(detail: SiteMapFocusDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<SiteMapFocusDetail>(SHOW_SITE_MAP_FOCUS, { detail }));
}

/** Extracts a bare hostname from an http(s)/ws(s) URL or host[:port] string. */
export function hostFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(normalized);
    return u.hostname || null;
  } catch {
    return null;
  }
}

/** Escapes a hostname into an exact anchored regex suitable for `scope add --include/--exclude`. */
export function escapeRegexHost(host: string): string {
  const escaped = host.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `^${escaped}$`;
}

const UNRESERVED_URL_CHAR = /^[A-Za-z0-9\-_.~]$/;

/**
 * Encodes a single typed character as uppercase `%XX` UTF-8 bytes when URL-encode-as-you-type
 * is enabled. Returns `null` for plain unreserved characters (`A-Z`, `a-z`, `0-9`, `-`, `_`, `.`, `~`)
 * so ordinary typing stays readable.
 */
export function urlEncodeKeyChar(ch: string): string | null {
  if (!ch || ch.length === 0) return null;
  if (ch.length === 1 && UNRESERVED_URL_CHAR.test(ch)) return null;
  const bytes = new TextEncoder().encode(ch);
  let out = "";
  for (const b of bytes) {
    out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/** Formats a single request or request/response pair into a clean raw text file for `Save item…`. */
export function buildSaveItemContent(requestText: string, responseText?: string): string {
  const req = requestText.replace(/\r\n/g, "\n");
  const resp = (responseText ?? "").replace(/\r\n/g, "\n").trim();
  if (!resp) return req;
  return `=== REQUEST ===\n${req}\n\n=== RESPONSE ===\n${resp}\n`;
}

/** Builds a safe default filename from a URL and suffix (e.g. `example.com-api-item.http`). */
export function defaultItemFilename(url?: string, suffix = "item.http"): string {
  const host = hostFromUrl(url);
  if (!host) return suffix;
  const safeHost = host.replace(/[^a-zA-Z0-9._-]+/g, "_");
  return `${safeHost}-${suffix}`;
}

/** Triggers a local text file download without opening popups. */
export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

/** Opens a local file picker and resolves to the chosen text file's contents, or null if canceled. */
export function pickTextFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".txt,.http,.json,.xml,.html,.js,.csv,.log,*/*";
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(val);
    };
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      file.text().then(
        (txt) => finish(txt),
        () => finish(null),
      );
    };
    input.oncancel = () => finish(null);
    input.style.display = "none";
    document.body.appendChild(input);
    input.click();
  });
}

type ToastFn = (msg: string, kind?: "info" | "error") => void;

/** Runs `scan passive` over pending captures and notifies the user with a concise summary. */
export async function runPassiveScan(toast?: ToastFn): Promise<void> {
  try {
    const res = await run<{ scanned?: number; new_findings?: number }>(["scan", "passive"]);
    const scanned = res?.scanned ?? 0;
    const found = res?.new_findings ?? 0;
    toast?.(
      found > 0
        ? `Passive scan: ${found} new finding${found === 1 ? "" : "s"} (${scanned} capture${scanned === 1 ? "" : "s"} scanned)`
        : `Passive scan complete (${scanned} capture${scanned === 1 ? "" : "s"} scanned, no new findings)`,
      "info",
    );
  } catch (err: any) {
    toast?.(err?.message ?? "Passive scan failed", "error");
  }
}

/** Launches the URL in brainproxy's managed proxy browser (`browser open <url>`). */
export async function openUrlInBrowser(url: string | undefined, toast?: ToastFn): Promise<void> {
  const clean = (url ?? "").trim();
  if (!clean || !/^https?:\/\//i.test(clean)) {
    toast?.("A valid http:// or https:// URL is required", "error");
    return;
  }
  try {
    await run(["browser", "open", clean]);
    toast?.(`Opened ${clean} in proxy browser`, "info");
  } catch (err: any) {
    toast?.(err?.message ?? "Could not open URL in proxy browser", "error");
  }
}

/** Opens the response URL in the managed proxy browser, or downloads the response body if no URL is present. */
export async function openResponseInBrowser(
  rawResponse: string,
  url: string | undefined,
  toast?: ToastFn,
): Promise<void> {
  const clean = (url ?? "").trim();
  if (clean && /^https?:\/\//i.test(clean)) {
    return openUrlInBrowser(clean, toast);
  }
  const idx = rawResponse.search(/\r?\n\r?\n/);
  const body = idx >= 0 ? rawResponse.slice(idx).replace(/^\r?\n\r?\n/, "") : rawResponse;
  downloadTextFile(defaultItemFilename(url, "response.html"), body);
  toast?.("Saved response body as HTML file", "info");
}

/** Adds or excludes the host of `urlOrHost` in the active project's proxy scope. */
export async function updateHostScope(
  urlOrHost: string | undefined,
  mode: "include" | "exclude",
  toast?: ToastFn,
): Promise<void> {
  const host = hostFromUrl(urlOrHost);
  if (!host) {
    toast?.("Could not determine host for scope rule", "error");
    return;
  }
  const pattern = escapeRegexHost(host);
  try {
    await run(["scope", "add", mode === "include" ? "--include" : "--exclude", pattern]);
    dispatchScopeChanged();
    toast?.(
      mode === "include" ? `Added ${host} to proxy scope` : `Excluded ${host} from proxy scope`,
      "info",
    );
  } catch (err: any) {
    toast?.(err?.message ?? "Failed to update scope", "error");
  }
}

/** Generates a single manual OOB / Collaborator payload from the running listener (`oob payload`). */
export async function fetchOobPayload(
  target?: string,
  toast?: ToastFn,
): Promise<{ text: string; token?: string } | null> {
  try {
    const args = ["oob", "payload", "--count", "1"];
    if (target && /^https?:\/\//i.test(target.trim())) {
      args.push("--target", target.trim());
    }
    const data = await run<any>(args);
    const first = Array.isArray(data?.payloads) ? data.payloads[0] : data;
    const text: string = first?.host || first?.url || "";
    if (!text) {
      toast?.("OOB listener returned no payload — start the OOB listener first", "error");
      return null;
    }
    return { text, token: first?.token };
  } catch (err: any) {
    toast?.(
      err?.message ?? "Start the OOB listener (OOB tab) before inserting a Collaborator payload",
      "error",
    );
    return null;
  }
}
