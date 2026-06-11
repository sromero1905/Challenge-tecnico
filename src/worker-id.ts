import os from "node:os";
import { MAX_WORKER_ID } from "./snowflake.js";

export interface WorkerIdResolution {
  workerId: number;
  source: "env" | "ip-fallback";
  detail: string;
}

export function resolveWorkerId(
  env: NodeJS.ProcessEnv = process.env,
): WorkerIdResolution {
  const raw = env.WORKER_ID;

  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > Number(MAX_WORKER_ID)) {
      throw new RangeError(
        `WORKER_ID must be an integer between 0 and ${MAX_WORKER_ID}, got "${raw}"`,
      );
    }
    return { workerId: parsed, source: "env", detail: `WORKER_ID=${raw}` };
  }

  const ip = firstExternalIPv4();
  if (ip === undefined) {
    throw new Error(
      "WORKER_ID is not set and no external IPv4 interface was found to derive it from. " +
        "Set the WORKER_ID environment variable explicitly.",
    );
  }

  const octets = ip.split(".").map(Number);
  const workerId = ((octets[2] & 0b11) << 8) | octets[3];
  return {
    workerId,
    source: "ip-fallback",
    detail: `derived from ${ip} (last 10 bits)`,
  };
}

function firstExternalIPv4(): string | undefined {
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const iface of interfaces ?? []) {
      if (iface.family === "IPv4" && !iface.internal) {
        return iface.address;
      }
    }
  }
  return undefined;
}
