/**
 * Capa HTTP mínima sobre el generador (node:http puro: el servicio son tres rutas).
 *
 * Los IDs SIEMPRE son strings en el JSON: devolverlos como números los
 * corrompería en cualquier parser estándar (superan 2^53).
 */

import http from "node:http";
import { pathToFileURL } from "node:url";
import { SnowflakeGenerator, decodeId } from "./snowflake.js";
import { resolveWorkerId } from "./worker-id.js";

const MAX_BATCH = 4096;

export function createServer(
  generator: SnowflakeGenerator,
  meta: { workerId: number; workerIdSource: string },
): http.Server {
  const startedAt = Date.now();
  let idsServed = 0;

  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    const reply = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (req.method !== "GET") {
      return reply(405, { error: "only GET is supported" });
    }

    try {
      if (url.pathname === "/ids") {
        const rawCount = url.searchParams.get("count") ?? "1";
        const count = Number(rawCount);
        if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) {
          return reply(400, {
            error: `count must be an integer between 1 and ${MAX_BATCH}`,
          });
        }
        const ids = generator.nextIds(count);
        idsServed += count;
        return reply(200, { ids });
      }

      const decodeMatch = url.pathname.match(/^\/decode\/(\d+)$/);
      if (decodeMatch) {
        const decoded = decodeId(decodeMatch[1]);
        return reply(200, {
          id: decodeMatch[1],
          timestampMs: decoded.timestampMs.toString(),
          iso: new Date(Number(decoded.timestampMs)).toISOString(),
          workerId: Number(decoded.workerId),
          sequence: Number(decoded.sequence),
        });
      }

      if (url.pathname === "/health") {
        return reply(200, {
          status: "ok",
          workerId: meta.workerId,
          workerIdSource: meta.workerIdSource,
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          idsServed,
        });
      }

      return reply(404, { error: "not found" });
    } catch (err) {
      if (err instanceof RangeError) {
        return reply(400, { error: err.message });
      }
      console.error(err);
      return reply(500, { error: "internal error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const resolution = resolveWorkerId();
  const generator = new SnowflakeGenerator(resolution.workerId);
  const port = Number(process.env.PORT ?? 3000);

  const server = createServer(generator, {
    workerId: resolution.workerId,
    workerIdSource: `${resolution.source} (${resolution.detail})`,
  });

  server.listen(port, () => {
    console.log(
      `id-generator listening on :${port} | workerId=${resolution.workerId} (${resolution.source}: ${resolution.detail})`,
    );
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
