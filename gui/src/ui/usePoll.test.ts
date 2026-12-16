import { test } from "node:test";
import assert from "node:assert/strict";
import { inOrder, serializePoll } from "./usePoll.ts";

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

test("a slow older poll doesn't undo a newer answer", async () => {
  const got: string[] = [];
  const accept = inOrder<string>((v) => got.push(v));
  const older = deferred<string>();
  const newer = deferred<string>();
  accept(older.promise);
  accept(newer.promise);
  // A job's status: the newer poll sees it completed, then the older one lands saying running.
  newer.resolve("completed");
  await settle();
  older.resolve("running");
  await settle();
  assert.deepEqual(got, ["completed"]);
});

test("polls that settle in order are all applied, and a failed one changes nothing", async () => {
  const got: number[] = [];
  const accept = inOrder<number>((v) => got.push(v));
  const a = deferred<number>();
  const b = deferred<number>();
  const c = deferred<number>();
  accept(a.promise);
  accept(b.promise);
  accept(c.promise);
  a.resolve(1);
  await settle();
  c.reject(new Error("busy"));
  await settle();
  // The newest failed, so the one before it is still the latest answer.
  b.resolve(2);
  await settle();
  assert.deepEqual(got, [1, 2]);
});

test("serializePoll never overlaps scheduled ticks while a slow poll is in flight", async () => {
  let active = 0;
  let maxConcurrent = 0;
  let calls = 0;
  const first = deferred<number>();
  const got: number[] = [];
  const accept = inOrder<number>((v) => got.push(v));
  const gate = serializePoll(async () => {
    calls++;
    active++;
    maxConcurrent = Math.max(maxConcurrent, active);
    try {
      return await first.promise;
    } finally {
      active--;
    }
  }, accept);

  const p1 = gate.trigger(false);
  // Fire 10 scheduled ticks while the first is still running: none may overlap.
  for (let i = 0; i < 10; i++) {
    await gate.trigger(false);
  }
  assert.equal(calls, 1);
  assert.equal(maxConcurrent, 1);
  assert.equal(gate.isInFlight(), true);

  first.resolve(42);
  await p1;
  await settle();
  assert.equal(calls, 1);
  assert.equal(gate.isInFlight(), false);
  assert.deepEqual(got, [42]);
});

test("serializePoll runs a single follow-up when manual refresh is called while in flight", async () => {
  let calls = 0;
  const d1 = deferred<number>();
  const d2 = deferred<number>();
  const got: number[] = [];
  const accept = inOrder<number>((v) => got.push(v));
  const gate = serializePoll(async () => {
    calls++;
    return calls === 1 ? d1.promise : d2.promise;
  }, accept);

  const p1 = gate.trigger(false);
  // Multiple manual refreshes while in flight coalesce into one follow-up call,
  // and resolve only after that follow-up completes.
  let manualDone = false;
  const m1 = gate.trigger(true).then(() => {
    manualDone = true;
  });
  const m2 = gate.trigger(true);
  const m3 = gate.trigger(true);
  assert.equal(calls, 1);

  d1.resolve(1);
  await settle();
  assert.equal(calls, 2);
  assert.equal(manualDone, false);

  d2.resolve(2);
  await Promise.all([p1, m1, m2, m3]);
  await settle();
  assert.equal(manualDone, true);
  assert.equal(calls, 2);
  assert.deepEqual(got, [1, 2]);
});
