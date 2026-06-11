import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { createServer } from "../src/server.js";
import { SnowflakeGenerator } from "../src/snowflake.js";

let server: http.Server;
let baseUrl: string;

before(async () => {
  server = createServer(new SnowflakeGenerator(9), {
    workerId: 9,
    workerIdSource: "test",
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => server.close());

describe("HTTP API", () => {
  test("GET /ids returns one string ID by default", async () => {
    const res = await fetch(`${baseUrl}/ids`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ids.length, 1);
    assert.equal(typeof body.ids[0], "string");
  });

  test("GET /ids?count=100 returns 100 unique IDs", async () => {
    const res = await fetch(`${baseUrl}/ids?count=100`);
    const body = await res.json();
    assert.equal(new Set(body.ids).size, 100);
  });

  test("rejects invalid counts with 400", async () => {
    for (const count of ["0", "4097", "-1", "abc", "2.5"]) {
      const res = await fetch(`${baseUrl}/ids?count=${count}`);
      assert.equal(res.status, 400, `count=${count} should be rejected`);
    }
  });

  test("GET /decode round-trips a freshly generated ID", async () => {
    const { ids } = await (await fetch(`${baseUrl}/ids`)).json();
    const res = await fetch(`${baseUrl}/decode/${ids[0]}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.workerId, 9);
    assert.equal(typeof body.iso, "string");
  });

  test("GET /health reports worker metadata", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    assert.equal(body.status, "ok");
    assert.equal(body.workerId, 9);
    assert.ok(body.idsServed >= 1);
  });

  test("unknown routes return 404, non-GET returns 405", async () => {
    assert.equal((await fetch(`${baseUrl}/nope`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/ids`, { method: "POST" })).status, 405);
  });
});
