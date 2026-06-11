import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  SnowflakeGenerator,
  decodeId,
  CUSTOM_EPOCH,
  MAX_SEQUENCE,
  ClockRegressionError,
} from "../src/snowflake.js";
import type { Clock } from "../src/clock.js";


class FakeClock implements Clock {
  private reads = 0;
  constructor(
    public currentMs: bigint,
    private autoAdvanceAfter = Infinity,
  ) {}

  nowMs(): bigint {
    this.reads++;
    if (this.reads > this.autoAdvanceAfter) {
      this.currentMs += 1n;
      this.reads = 0;
    }
    return this.currentMs;
  }
}

const T0 = CUSTOM_EPOCH + 1_000_000n;

describe("uniqueness and ordering", () => {
  test("100k IDs from one worker are all unique", () => {
    const gen = new SnowflakeGenerator(7);
    const ids = gen.nextIds(100_000);
    assert.equal(new Set(ids).size, ids.length);
  });

  test("IDs are strictly increasing (k-sortable)", () => {
    const gen = new SnowflakeGenerator(7);
    let prev = -1n;
    for (let i = 0; i < 50_000; i++) {
      const id = BigInt(gen.nextId());
      assert.ok(id > prev, `id ${id} should be > previous ${prev}`);
      prev = id;
    }
  });

  test("two workers on identical frozen clocks never collide", () => {
    const genA = new SnowflakeGenerator(1, new FakeClock(T0));
    const genB = new SnowflakeGenerator(2, new FakeClock(T0));
    const ids = new Set<string>();
    for (let i = 0; i < 1_000; i++) {
      ids.add(genA.nextId());
      ids.add(genB.nextId());
    }
    assert.equal(ids.size, 2_000);
  });
});

describe("sequence behavior within one millisecond", () => {
  test("sequence increments while the clock is frozen", () => {
    const gen = new SnowflakeGenerator(0, new FakeClock(T0));
    const first = decodeId(gen.nextId());
    const second = decodeId(gen.nextId());
    assert.equal(first.sequence, 0n);
    assert.equal(second.sequence, 1n);
    assert.equal(first.timestampMs, second.timestampMs);
  });

  test("after 4096 IDs in one ms, it waits for the next ms and resets", () => {
    // El reloj queda congelado para agotar la secuencia y luego avanza para que
    // el spin-wait pueda salir.
    const clock = new FakeClock(T0, 5_000);
    const gen = new SnowflakeGenerator(0, clock);

    const batch = gen.nextIds(Number(MAX_SEQUENCE) + 1);
    const last = decodeId(batch[batch.length - 1]);
    assert.equal(last.sequence, MAX_SEQUENCE);

    const overflowed = decodeId(gen.nextId());
    assert.equal(overflowed.sequence, 0n);
    assert.ok(overflowed.timestampMs > last.timestampMs);
  });
});

describe("clock safety", () => {
  test("a backwards clock jump throws instead of risking duplicates", () => {
    const clock = new FakeClock(T0);
    const gen = new SnowflakeGenerator(0, clock);
    gen.nextId();
    clock.currentMs = T0 - 10n; 
    assert.throws(() => gen.nextId(), ClockRegressionError);
  });
});

describe("encoding", () => {
  test("decode round-trips timestamp, workerId and sequence", () => {
    const clock = new FakeClock(T0);
    const gen = new SnowflakeGenerator(513, clock);
    gen.nextId();
    const decoded = decodeId(gen.nextId());
    assert.deepEqual(decoded, {
      timestampMs: T0,
      workerId: 513n,
      sequence: 1n,
    });
  });

  test("IDs exceed Number.MAX_SAFE_INTEGER — strings are not optional", () => {
    const gen = new SnowflakeGenerator(0);
    const id = gen.nextId();
    assert.equal(typeof id, "string");
    assert.ok(BigInt(id) > BigInt(Number.MAX_SAFE_INTEGER));
    assert.notEqual(String(Number(id)), id);
  });

  test("decodeId rejects garbage", () => {
    assert.throws(() => decodeId("not-an-id"), RangeError);
    assert.throws(() => decodeId("-5"), RangeError);
  });
});

describe("validation", () => {
  test("worker ID outside [0, 1023] is rejected", () => {
    assert.throws(() => new SnowflakeGenerator(-1), RangeError);
    assert.throws(() => new SnowflakeGenerator(1024), RangeError);
    new SnowflakeGenerator(0);
    new SnowflakeGenerator(1023);
  });

  test("nextIds rejects non-positive counts", () => {
    const gen = new SnowflakeGenerator(0);
    assert.throws(() => gen.nextIds(0), RangeError);
    assert.throws(() => gen.nextIds(1.5), RangeError);
  });
});
