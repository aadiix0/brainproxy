// Replay's per-tab send options: a toggle with the active ones as chips for the tab's
// toolbar, the WebSocket row, and the Send Settings popover for HTTP/WS Replay.

import type { RefObject } from "react";
import { useApp, type RepeaterTab } from "../store";
import { AnchoredPopover } from "../ui/AnchoredPopover";
import {
  DEFAULT_MAX_EVENTS,
  DEFAULT_OPTIONS,
  DEFAULT_STREAM_WAIT,
  DEFAULT_TIMEOUT,
  REDIRECT_POLICIES,
  optionLabels,
  sendsAsTyped,
  withDefaults,
  type RedirectPolicy,
  type ReplayOptions,
  type TabKind,
} from "./replayOptions";

/** The tab's options, and a setter that keeps them in the tab (so they survive tab switches). */
export function useSendOptions(tab: RepeaterTab): [ReplayOptions, (patch: Partial<ReplayOptions>) => void] {
  const { setRepeater } = useApp();
  const set = (patch: Partial<ReplayOptions>) =>
    setRepeater((ts) => ts.map((x) => (x.key === tab.key ? { ...x, options: { ...withDefaults(x.options), ...patch } } : x)));
  return [withDefaults(tab.options), set];
}

/** "Options" plus a chip for each option that isn't the default, so a changed send isn't a surprise. */
export function OptionsToggle({ options, kind, open, onToggle, controls }: { options: ReplayOptions; kind: TabKind; open: boolean; onToggle: () => void; controls: string }) {
  return (
    <>
      <button className="btn small" onClick={onToggle} aria-expanded={open} aria-controls={controls} title={open ? "Hide the send options" : "Show the send options"}>
        Options {open ? "▴" : "▾"}
      </button>
      {optionLabels(options, kind).map((l) => (
        <span key={l} className="chip" title="Not the default; change it under Options">
          {l}
        </span>
      ))}
    </>
  );
}

const same = (a: ReplayOptions, b: ReplayOptions) => (Object.keys(a) as (keyof ReplayOptions)[]).every((k) => a[k] === b[k]);

export function OptionsRow({ id, options, set, kind, binary }: { id: string; options: ReplayOptions; set: (patch: Partial<ReplayOptions>) => void; kind: TabKind; binary?: boolean }) {
  // The environment is chosen in the tab's toolbar, not here.
  const reset = { ...DEFAULT_OPTIONS, environment: options.environment };
  return (
    <div className="toolbar" id={id} role="group" aria-label="Send options">
      {kind === "http" && (
        <label className="check" title="Send over HTTP/2: ALPN h2 for https, prior knowledge for http. The request line can stay HTTP/1.1.">
          <input type="checkbox" checked={options.http2} onChange={(e) => set({ http2: e.target.checked })} /> HTTP/2
        </label>
      )}
      {kind === "http" && (
        <label
          className="check"
          title="Send over HTTP/3 (QUIC) to an https target that offers it, on its own UDP port or the endpoint its Alt-Svc header named (which must be in scope too). Otherwise it goes over TCP, and a note says why. A request line ending in HTTP/3 does the same."
        >
          <input type="checkbox" checked={options.http3} onChange={(e) => set({ http3: e.target.checked })} /> HTTP/3
        </label>
      )}
      {kind === "http" && (
        <label
          className="check"
          title={
            options.http2 || options.http3
              ? "HTTP/1 only: HTTP/2 and HTTP/3 rebuild the request into frames, so it can't be sent as typed. Turn them off to use it."
              : "Send the request exactly as it is in the editor, for request smuggling and other malformed requests: " +
                "Content-Length isn't updated, auto URL-encode is skipped, and no blank line is added after the headers. " +
                "The head's line breaks go out as CRLF; the body goes out as the editor holds it (see CRLF body)."
          }
        >
          <input type="checkbox" checked={sendsAsTyped(options)} disabled={options.http2 || options.http3} onChange={(e) => set({ verbatim: e.target.checked })} /> Send as typed
        </label>
      )}
      {kind === "http" && !binary && (
        <label
          className="check"
          title={
            "Send every line break in the body as CRLF, for chunked bodies typed by hand. " +
            "The editor can't hold a CR, so without this a body you typed has bare LF line breaks (one sent from Traffic keeps its own)."
          }
        >
          <input type="checkbox" checked={options.crlfBody} onChange={(e) => set({ crlfBody: e.target.checked })} /> CRLF body
        </label>
      )}
      <label className="label" htmlFor={`${id}-sni`} title="The TLS server name (SNI) to send instead of the target's host">
        SNI
      </label>
      <input id={`${id}-sni`} className="input mono" style={{ width: 180 }} placeholder="the target's host" spellCheck={false} value={options.sni} onChange={(e) => set({ sni: e.target.value })} />
      <label className="label" htmlFor={`${id}-timeout`} title="Seconds the request may take">
        Timeout
      </label>
      <input id={`${id}-timeout`} className="input" inputMode="decimal" style={{ width: 56 }} placeholder={String(DEFAULT_TIMEOUT)} value={options.timeout} onChange={(e) => set({ timeout: e.target.value })} />
      <span className="muted">s</span>
      <label className="check" title="Check the server's certificate and refuse an invalid one (off by default, as with most intercepting tools)">
        <input type="checkbox" checked={options.verifyTls} onChange={(e) => set({ verifyTls: e.target.checked })} /> Verify TLS
      </label>
      <label className="check" title={kind === "http" ? "Keep the request and response out of history: its row has only the time, target, method and path" : "Keep the connection and its messages out of history: only the handshake gets a row, with the time, target and path"}>
        <input type="checkbox" checked={options.noStore} onChange={(e) => set({ noStore: e.target.checked })} /> Don't record
      </label>
      <span className="grow" />
      <button className="btn small" disabled={same(options, reset)} onClick={() => set(reset)}>
        Reset
      </button>
    </div>
  );
}

const REDIRECT_LABELS: Record<RedirectPolicy, string> = {
  never: "Never",
  onsite: "On-site only",
  inscope: "In-scope only",
  always: "Always (scope checked)",
};

export function SendSettingsPopover({
  id,
  open,
  anchorRef,
  kind = "http",
  options,
  set,
  authProfiles = [],
  binary,
  onClose,
}: {
  id: string;
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  kind?: TabKind;
  options: ReplayOptions;
  set: (patch: Partial<ReplayOptions>) => void;
  authProfiles?: string[];
  binary?: boolean;
  onClose: () => void;
}) {
  const reset = { ...DEFAULT_OPTIONS, environment: options.environment };
  const typed = sendsAsTyped(options);
  const profileChoices = options.auth.trim() && !authProfiles.includes(options.auth.trim()) ? [options.auth.trim(), ...authProfiles] : authProfiles;

  return (
    <AnchoredPopover
      id={id}
      open={open}
      anchorRef={anchorRef}
      onClose={onClose}
      className="send-settings-popover"
      ariaLabel="Send settings"
    >
      <div className="popover-head">
        <span>Send Settings</span>
        <div className="row gap">
          <button type="button" className="btn small" disabled={same(options, reset)} onClick={() => set(reset)}>
            Reset
          </button>
          <button type="button" className="icon-btn tiny" onClick={onClose} aria-label="Close send settings">
            ×
          </button>
        </div>
      </div>

      {kind === "http" && (
        <div className="popover-section">
          <div className="popover-section-title">Request Framing &amp; Headers</div>
          <label className="check popover-check" title="Automatically recalculate and update the Content-Length header to match the request body before sending.">
            <input
              type="checkbox"
              checked={!typed && !options.noUpdateLength}
              disabled={typed}
              onChange={(e) => set({ noUpdateLength: !e.target.checked })}
            />
            Update Content-Length automatically
          </label>
          <label className="check popover-check" title="Before sending, percent-encode unsafe characters in the request line and form bodies (saved per tab).">
            <input
              type="checkbox"
              checked={options.autoEncode && !typed}
              disabled={typed}
              onChange={(e) => set({ autoEncode: e.target.checked })}
            />
            Auto URL-encode before send
          </label>
          <label className="check popover-check" title="Remove Connection / Keep-Alive hop headers before sending (useful for HTTP/1.1 keep-alive / smuggling tests).">
            <input
              type="checkbox"
              checked={!typed && options.stripConnection}
              disabled={typed}
              onChange={(e) => set({ stripConnection: e.target.checked })}
            />
            Strip Connection header
          </label>
          <label className="check popover-check" title="Send the request bytes verbatim over HTTP/1 (skips Content-Length updates and auto URL-encoding).">
            <input
              type="checkbox"
              checked={typed}
              disabled={options.http2 || options.http3}
              onChange={(e) => set({ verbatim: e.target.checked })}
            />
            Send as typed (verbatim HTTP/1)
          </label>
          {!binary && (
            <label className="check popover-check" title="Send every line break in the body as CRLF (useful for hand-typed chunked bodies).">
              <input type="checkbox" checked={options.crlfBody} onChange={(e) => set({ crlfBody: e.target.checked })} />
              Normalize body line breaks to CRLF
            </label>
          )}
          <label className="check popover-check" title="Permit a Host header or absolute URL naming a host outside the target scope (--host-header-test).">
            <input type="checkbox" checked={options.hostHeaderTest} onChange={(e) => set({ hostHeaderTest: e.target.checked })} />
            Host-header test (--host-header-test)
          </label>
          <div className="popover-field-row">
            <label className="label" htmlFor={`${id}-remove-headers`}>Strip headers</label>
            <input
              id={`${id}-remove-headers`}
              className="input mono"
              placeholder="e.g. Referer, Accept-Encoding"
              spellCheck={false}
              value={options.removeHeaders}
              onChange={(e) => set({ removeHeaders: e.target.value })}
            />
          </div>
        </div>
      )}

      {kind === "ws" && (
        <div className="popover-section">
          <div className="popover-section-title">Handshake Headers</div>
          <label className="check popover-check" title="Permit a Host header naming a host outside the target scope (--host-header-test).">
            <input type="checkbox" checked={options.hostHeaderTest} onChange={(e) => set({ hostHeaderTest: e.target.checked })} />
            Host-header test (--host-header-test)
          </label>
          <div className="popover-field-row">
            <label className="label" htmlFor={`${id}-remove-headers`}>Strip headers</label>
            <input
              id={`${id}-remove-headers`}
              className="input mono"
              placeholder="e.g. Origin, Cookie"
              spellCheck={false}
              value={options.removeHeaders}
              onChange={(e) => set({ removeHeaders: e.target.value })}
            />
          </div>
        </div>
      )}

      {kind === "http" && (
        <div className="popover-section">
          <div className="popover-section-title">Redirections, Encoding &amp; SSE Streams</div>
          <div className="popover-field-row">
            <label className="label" htmlFor={`${id}-redirects`}>Follow redirects</label>
            <select
              id={`${id}-redirects`}
              className="input"
              value={options.followRedirects}
              onChange={(e) => set({ followRedirects: e.target.value as RedirectPolicy })}
            >
              {REDIRECT_POLICIES.map((p) => (
                <option key={p} value={p}>
                  {REDIRECT_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
          <label className="check popover-check" title="Carry Set-Cookie headers forward across followed 3xx redirects.">
            <input
              type="checkbox"
              checked={options.followRedirects !== "never" && options.redirectCookies}
              disabled={options.followRedirects === "never"}
              onChange={(e) => set({ redirectCookies: e.target.checked })}
            />
            Process cookies in redirections
          </label>
          <label className="check popover-check" title="Automatically decompress gzip, deflate, brotli, or zstd response bodies for inspection.">
            <input
              type="checkbox"
              checked={!options.rawEncoding}
              onChange={(e) => set({ rawEncoding: !e.target.checked })}
            />
            Unpack gzip / deflate / br response bodies
          </label>
          <div className="popover-field-row">
            <label className="label" htmlFor={`${id}-stream-wait`} title="Seconds to capture a text/event-stream response">SSE wait (s)</label>
            <input
              id={`${id}-stream-wait`}
              className="input mono"
              inputMode="decimal"
              placeholder={String(DEFAULT_STREAM_WAIT)}
              value={options.streamWait}
              onChange={(e) => set({ streamWait: e.target.value })}
            />
            <label className="label" htmlFor={`${id}-max-events`} title="Stop reading SSE once N events arrive">Max events</label>
            <input
              id={`${id}-max-events`}
              className="input mono"
              inputMode="numeric"
              placeholder={String(DEFAULT_MAX_EVENTS)}
              value={options.maxEvents}
              onChange={(e) => set({ maxEvents: e.target.value })}
            />
          </div>
        </div>
      )}

      <div className="popover-section">
        <div className="popover-section-title">Authentication, Protocol &amp; TLS</div>
        <div className="popover-field-row">
          <label className="label" htmlFor={`${id}-auth`}>Auth profile</label>
          <select
            id={`${id}-auth`}
            className="input"
            value={options.auth}
            onChange={(e) => set({ auth: e.target.value })}
          >
            <option value="">None</option>
            {profileChoices.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        {kind === "http" && (
          <div className="row gap">
            <label className="check" title="Use HTTP/2 (ALPN h2 for HTTPS, prior knowledge h2c for HTTP).">
              <input
                type="checkbox"
                checked={options.http2}
                onChange={(e) => set({ http2: e.target.checked, ...(e.target.checked ? { http3: false } : {}) })}
              />
              HTTP/2 (ALPN h2)
            </label>
            <label className="check" title="Attempt HTTP/3 over QUIC (HTTPS targets only; falls back to TCP if unavailable).">
              <input
                type="checkbox"
                checked={options.http3}
                onChange={(e) => set({ http3: e.target.checked, ...(e.target.checked ? { http2: false } : {}) })}
              />
              HTTP/3 (QUIC)
            </label>
          </div>
        )}
        <div className="popover-field-row">
          <label className="label" htmlFor={`${id}-sni`}>TLS SNI</label>
          <input
            id={`${id}-sni`}
            className="input mono"
            placeholder="Target host"
            spellCheck={false}
            value={options.sni}
            onChange={(e) => set({ sni: e.target.value })}
          />
        </div>
        <div className="popover-field-row">
          <label className="label" htmlFor={`${id}-timeout`}>Timeout (s)</label>
          <input
            id={`${id}-timeout`}
            className="input mono"
            inputMode="decimal"
            placeholder={String(DEFAULT_TIMEOUT)}
            value={options.timeout}
            onChange={(e) => set({ timeout: e.target.value })}
          />
        </div>
        <div className="row gap">
          <label className="check">
            <input type="checkbox" checked={options.verifyTls} onChange={(e) => set({ verifyTls: e.target.checked })} />
            Verify TLS certificate
          </label>
          <label className="check">
            <input type="checkbox" checked={options.noStore} onChange={(e) => set({ noStore: e.target.checked })} />
            Don&apos;t record in history
          </label>
        </div>
      </div>
    </AnchoredPopover>
  );
}
