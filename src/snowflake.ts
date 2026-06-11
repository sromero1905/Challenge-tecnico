/**
 * Generador de IDs únicos estilo Snowflake.
 *
 * Estructura del ID de 64 bits:
 *   | 1 bit (sin usar) | 41 bits timestamp | 10 bits worker ID | 12 bits secuencia |
 *
 * Toda la aritmética usa BigInt: el `number` de JavaScript solo es seguro hasta
 * 2^53 - 1, así que los IDs salen del módulo como strings, nunca como números.
 */

import { Clock, MonotonicClock } from "./clock.js";

const TIMESTAMP_BITS = 41n;
const WORKER_ID_BITS = 10n;
const SEQUENCE_BITS = 12n;

export const MAX_WORKER_ID = (1n << WORKER_ID_BITS) - 1n;
export const MAX_SEQUENCE = (1n << SEQUENCE_BITS) - 1n;
const MAX_TIMESTAMP = (1n << TIMESTAMP_BITS) - 1n;

/** Época propia: 2025-01-01T00:00:00Z. Da ~69 años de rango desde esa fecha. */
export const CUSTOM_EPOCH = 1735689600000n;

export class ClockRegressionError extends Error {
  constructor(lastMs: bigint, nowMs: bigint) {
    super(
      `Clock moved backwards: last timestamp was ${lastMs}ms, now reads ${nowMs}ms. ` +
        `Refusing to generate IDs to avoid duplicates.`,
    );
    this.name = "ClockRegressionError";
  }
}

export class EpochExhaustedError extends Error {
  constructor() {
    super("Timestamp no longer fits in 41 bits — the custom epoch has been exhausted.");
    this.name = "EpochExhaustedError";
  }
}

export interface DecodedId {
  timestampMs: bigint;
  workerId: bigint;
  sequence: bigint;
}

export class SnowflakeGenerator {
  private readonly workerId: bigint;
  private readonly clock: Clock;
  private lastTimestamp = -1n;
  private sequence = 0n;

  constructor(workerId: number | bigint, clock: Clock = new MonotonicClock()) {
    const id = BigInt(workerId);
    if (id < 0n || id > MAX_WORKER_ID) {
      throw new RangeError(
        `workerId must be between 0 and ${MAX_WORKER_ID}, got ${id}`,
      );
    }
    this.workerId = id;
    this.clock = clock;
  }

  /**
   * Genera el siguiente ID único como string decimal.
   *
   * Por qué no hay colisiones: distintos workers no chocan porque el worker ID
   * forma parte del ID; un mismo worker tampoco, porque dentro de un mismo
   * milisegundo la secuencia se incrementa y, si se desborda (4096 IDs en un ms),
   * espera al siguiente ms. Node es mono-hilo, así que no hacen falta locks.
   */
  nextId(): string {
    let now = this.clock.nowMs();

    if (now < this.lastTimestamp) {
      throw new ClockRegressionError(this.lastTimestamp, now);
    }

    if (now === this.lastTimestamp) {
      this.sequence = (this.sequence + 1n) & MAX_SEQUENCE;
      if (this.sequence === 0n) {
        now = this.waitForNextMillisecond(now);
      }
    } else {
      this.sequence = 0n;
    }

    this.lastTimestamp = now;

    const elapsed = now - CUSTOM_EPOCH;
    if (elapsed > MAX_TIMESTAMP) {
      throw new EpochExhaustedError();
    }

    const id =
      (elapsed << (WORKER_ID_BITS + SEQUENCE_BITS)) |
      (this.workerId << SEQUENCE_BITS) |
      this.sequence;

    return id.toString();
  }

  nextIds(count: number): string[] {
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError(`count must be a positive integer, got ${count}`);
    }
    const ids = new Array<string>(count);
    for (let i = 0; i < count; i++) {
      ids[i] = this.nextId();
    }
    return ids;
  }

  private waitForNextMillisecond(current: bigint): bigint {
    let now = this.clock.nowMs();
    while (now <= current) {
      now = this.clock.nowMs();
    }
    return now;
  }
}

export function decodeId(id: string): DecodedId {
  let value: bigint;
  try {
    value = BigInt(id);
  } catch {
    throw new RangeError(`"${id}" is not a valid ID`);
  }
  if (value < 0n) {
    throw new RangeError(`"${id}" is not a valid ID`);
  }
  return {
    timestampMs: (value >> (WORKER_ID_BITS + SEQUENCE_BITS)) + CUSTOM_EPOCH,
    workerId: (value >> SEQUENCE_BITS) & MAX_WORKER_ID,
    sequence: value & MAX_SEQUENCE,
  };
}
