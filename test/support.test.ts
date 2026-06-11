import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { MonotonicClock } from "../src/clock.js";
import { resolveWorkerId } from "../src/worker-id.js";

describe("MonotonicClock", () => {
  test("never goes backwards across many reads", () => {
    const clock = new MonotonicClock();
    let prev = clock.nowMs();
    for (let i = 0; i < 10_000; i++) {
      const now = clock.nowMs();
      assert.ok(now >= prev);
      prev = now;
    }
  });

  test("stays anchored close to the wall clock at start", () => {
    const clock = new MonotonicClock();
    const diff = clock.nowMs() - BigInt(Date.now());
    assert.ok(diff >= -5n && diff <= 5n, `drift at start was ${diff}ms`);
  });
});

describe("resolveWorkerId", () => {
  test("uses WORKER_ID env var when present", () => {
    const res = resolveWorkerId({ WORKER_ID: "42" });
    assert.equal(res.workerId, 42);
    assert.equal(res.source, "env");
  });

  test("rejects out-of-range or non-integer env values", () => {
    assert.throws(() => resolveWorkerId({ WORKER_ID: "1024" }), RangeError);
    assert.throws(() => resolveWorkerId({ WORKER_ID: "-1" }), RangeError);
    assert.throws(() => resolveWorkerId({ WORKER_ID: "abc" }), RangeError);
    assert.throws(() => resolveWorkerId({ WORKER_ID: "1.5" }), RangeError);
  });

  test("falls back to an IP-derived ID within valid range", () => {
    const res = resolveWorkerId({});
    assert.equal(res.source, "ip-fallback");
    assert.ok(res.workerId >= 0 && res.workerId <= 1023);
  });
});
