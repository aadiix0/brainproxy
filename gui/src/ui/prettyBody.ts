// Pure helpers for splitting, formatting, and reassembling body-only HTTP views ("Pretty body").

import { prettyFormatMessage } from "../views/httpMessage.ts";

const HTTP_START_RE = /^(?:HTTP\/\d(?:\.\d)?\s+\d{3}\b|[A-Z][A-Z0-9_-]{1,15}\s+\S+\s+HTTP\/\d(?:\.\d)?)/;

export interface MessageParts {
  head: string;
  sep: string;
  body: string;
  hasSeparator: boolean;
  isHttpMessage: boolean;
}

/**
 * Splits a normalized (\n) HTTP message into head, separator, and body.
 * Non-HTTP payloads (such as WebSocket frames or SSE data) treat the entire string as body.
 */
export function extractMessageParts(normalized: string): MessageParts {
  const sepIdx = normalized.indexOf("\n\n");
  if (sepIdx >= 0) {
    const head = normalized.slice(0, sepIdx);
    const body = normalized.slice(sepIdx + 2);
    return {
      head,
      sep: "\n\n",
      body,
      hasSeparator: true,
      isHttpMessage: HTTP_START_RE.test(head),
    };
  }
  if (HTTP_START_RE.test(normalized)) {
    return {
      head: normalized,
      sep: "",
      body: "",
      hasSeparator: false,
      isHttpMessage: true,
    };
  }
  return {
    head: "",
    sep: "",
    body: normalized,
    hasSeparator: false,
    isHttpMessage: false,
  };
}

/** Replaces only the body portion of a normalized HTTP message while keeping its head intact. */
export function replaceMessageBody(normalized: string, nextBody: string): string {
  const parts = extractMessageParts(normalized);
  if (!parts.isHttpMessage && !parts.hasSeparator) {
    return nextBody;
  }
  if (parts.hasSeparator) {
    return `${parts.head}${parts.sep}${nextBody}`;
  }
  return nextBody.length > 0 ? `${parts.head}\n\n${nextBody}` : parts.head;
}

/** Formats only the body of a normalized HTTP message (or standalone payload) using prettyFormatMessage. */
export function formatPrettyBody(normalized: string, force = false): string {
  const parts = extractMessageParts(normalized);
  if (!parts.body) return "";
  if (parts.isHttpMessage || parts.hasSeparator) {
    const formatted = prettyFormatMessage(normalized, force);
    return extractMessageParts(formatted).body;
  }
  const wrapped = `POST / HTTP/1.1\n\n${normalized}`;
  return extractMessageParts(prettyFormatMessage(wrapped, force)).body;
}
