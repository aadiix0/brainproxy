// Standard RFC 9110 / IANA HTTP status reason phrases and semantic tone classification.
// Used by Replay's response formatter (to fill blank HTTP/2 reason phrases) and footer pill.

export type HttpStatusTone = "1xx" | "2xx" | "3xx" | "4xx" | "5xx" | "other";

export const HTTP_REASON_PHRASES: Readonly<Record<number, string>> = {
  100: "Continue",
  101: "Switching Protocols",
  102: "Processing",
  103: "Early Hints",

  200: "OK",
  201: "Created",
  202: "Accepted",
  203: "Non-Authoritative Information",
  204: "No Content",
  205: "Reset Content",
  206: "Partial Content",
  207: "Multi-Status",
  208: "Already Reported",
  226: "IM Used",

  300: "Multiple Choices",
  301: "Moved Permanently",
  302: "Found",
  303: "See Other",
  304: "Not Modified",
  305: "Use Proxy",
  307: "Temporary Redirect",
  308: "Permanent Redirect",

  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  406: "Not Acceptable",
  407: "Proxy Authentication Required",
  408: "Request Timeout",
  409: "Conflict",
  410: "Gone",
  411: "Length Required",
  412: "Precondition Failed",
  413: "Content Too Large",
  414: "URI Too Long",
  415: "Unsupported Media Type",
  416: "Range Not Satisfiable",
  417: "Expectation Failed",
  418: "I'm a Teapot",
  421: "Misdirected Request",
  422: "Unprocessable Content",
  423: "Locked",
  424: "Failed Dependency",
  425: "Too Early",
  426: "Upgrade Required",
  428: "Precondition Required",
  429: "Too Many Requests",
  431: "Request Header Fields Too Large",
  451: "Unavailable For Legal Reasons",

  500: "Internal Server Error",
  501: "Not Implemented",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
  506: "Variant Also Negotiates",
  507: "Insufficient Storage",
  508: "Loop Detected",
  510: "Not Extended",
  511: "Network Authentication Required",
};

/** Returns the server's reason phrase when present, or the standard RFC phrase for `status`. */
export function resolveHttpReason(status: number, rawReason?: string | null): string {
  const clean = (rawReason ?? "").trim();
  if (clean) return clean;
  return HTTP_REASON_PHRASES[status] ?? "";
}

/** Formats a status code and reason phrase for display, e.g. "200 OK" or "401 Unauthorized". */
export function formatHttpStatus(status: number, rawReason?: string | null): string {
  const reason = resolveHttpReason(status, rawReason);
  return reason ? `${status} ${reason}` : String(status);
}

/** Maps a numeric HTTP status code to its semantic color tier. */
export function httpStatusTone(status: number): HttpStatusTone {
  if (status >= 100 && status < 200) return "1xx";
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}
