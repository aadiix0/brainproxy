import { useEffect, useRef, useState } from "react";

/**
 * Calls `apply` with each promise's value, except one that settles after a later call's value was
 * applied: polls can overlap, and a slow older one must not undo a newer answer. A failed poll
 * changes nothing, so an older one still out is then the latest answer and is applied when it lands.
 */
export function inOrder<T>(apply: (value: T) => void): (p: Promise<T>) => void {
  let issued = 0;
  let applied = 0;
  return (p) => {
    const n = ++issued;
    p.then(
      (v) => {
        if (n < applied) return;
        applied = n;
        apply(v);
      },
      () => {},
    );
  };
}

/**
 * Serializes calls to an async loader so at most one invocation runs at a time.
 * Scheduled ticks (`manual = false`) are skipped while a call is already in flight,
 * preventing slow CLI/SQLite polls from piling up into hundreds of concurrent child processes.
 * Explicit refreshes (`manual = true`) queue a single follow-up run after the active call settles.
 */
export function serializePoll<T>(
  load: () => Promise<T>,
  onValue: (p: Promise<T>) => void,
): { trigger: (manual?: boolean) => Promise<void>; isInFlight: () => boolean } {
  let inFlight = false;
  let queued = false;
  let queuedWaiters: (() => void)[] = [];
  const trigger = async (manual = false): Promise<void> => {
    if (inFlight) {
      if (manual) {
        queued = true;
        await new Promise<void>((resolve) => queuedWaiters.push(resolve));
      }
      return;
    }
    inFlight = true;
    try {
      for (;;) {
        const waiters = queuedWaiters;
        queuedWaiters = [];
        queued = false;
        let p: Promise<T>;
        try {
          p = load();
        } catch (e) {
          p = Promise.reject(e);
        }
        onValue(p);
        await p.catch(() => {});
        for (const resolve of waiters) resolve();
        if (!queued) break;
      }
    } finally {
      inFlight = false;
      for (const resolve of queuedWaiters) resolve();
      queuedWaiters = [];
    }
  };
  return { trigger, isInFlight: () => inFlight };
}

export type PollRefresh = (() => void) & { wait: () => Promise<void> };

/**
 * Calls `load` now and every `ms` after the previous call settles while the window is visible.
 * Never spawns overlapping concurrent calls; returns `[data, refreshNow]`.
 */
export function usePoll<T>(load: () => Promise<T>, ms: number, enabled = true): [T | null, PollRefresh] {
  const [data, setData] = useState<T | null>(null);
  const loader = useRef(load);
  loader.current = load;
  const [accept] = useState(() => inOrder<T>(setData));
  const [gate] = useState(() => serializePoll<T>(() => loader.current(), accept));

  const [refresh] = useState<PollRefresh>(() => {
    const fn = (() => {
      void gate.trigger(true);
    }) as PollRefresh;
    fn.wait = () => gate.trigger(true);
    return fn;
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearTimer = () => {
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (!alive || document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        timer = null;
        void runTick();
      }, ms);
    };

    const runTick = async () => {
      if (!alive || document.visibilityState !== "visible") return;
      await gate.trigger(false);
      scheduleNext();
    };

    const onVisibility = () => {
      if (!alive) return;
      if (document.visibilityState === "visible") {
        clearTimer();
        void runTick();
      } else {
        clearTimer();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") {
      void runTick();
    }
    return () => {
      alive = false;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ms, enabled, gate]);

  return [data, refresh];
}
