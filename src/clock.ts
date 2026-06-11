
export interface Clock {
  nowMs(): bigint;
}

export class MonotonicClock implements Clock {
  private readonly anchorWallMs: bigint;
  private readonly anchorHrNs: bigint;

  constructor() {
    this.anchorWallMs = BigInt(Date.now());
    this.anchorHrNs = process.hrtime.bigint();
  }

  nowMs(): bigint {
    const elapsedNs = process.hrtime.bigint() - this.anchorHrNs;
    return this.anchorWallMs + elapsedNs / 1_000_000n;
  }
}
