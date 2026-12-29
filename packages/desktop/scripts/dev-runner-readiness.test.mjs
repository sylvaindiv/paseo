import http from "node:http";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { allocateMetroPort, createDevMetroProxy } from "./dev-metro-proxy.mjs";
import { expect, test } from "vitest";
import { waitForMetro } from "./dev-runner-readiness.mjs";

async function startMetroStatusServer(responses) {
  let lastResponse = null;
  let nextResponse = 0;
  const server = http.createServer((request, response) => {
    const reply = responses[Math.min(nextResponse++, responses.length - 1)];
    lastResponse = { path: request.url, ...reply };
    response.writeHead(reply.status);
    response.end(reply.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    lastResponse: () => lastResponse,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test("Metro readiness rejects an unrelated listener before accepting the packager status", async () => {
  const metro = await startMetroStatusServer([
    { status: 503, body: "packager-status:running" },
    { status: 200, body: "unrelated HTTP server" },
    { status: 200, body: "packager-status:running" },
  ]);
  try {
    await waitForMetro(metro.url, 2_000);
    expect(metro.lastResponse()).toEqual({
      path: "/status",
      status: 200,
      body: "packager-status:running",
    });
  } finally {
    await metro.close();
  }
});

test("an open Metro client survives an idle stop and registers with the next Metro process", async () => {
  const port = await allocateMetroPort();
  let worker;
  let starts = 0;
  let stops = 0;
  const proxy = await createDevMetroProxy({
    port,
    token: "test-activity-token",
    idleMs: 200,
    async start() {
      const generation = ++starts;
      const server = http.createServer((_req, res) => res.end("bundle"));
      const sockets = new WebSocketServer({ server });
      sockets.on("connection", (peer) => {
        peer.on("message", (data) => {
          peer.send(
            JSON.stringify({ generation, entryPoints: JSON.parse(data.toString()).entryPoints }),
          );
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      worker = { server, sockets };
      return server.address().port;
    },
    async stop() {
      if (!worker) return;
      for (const peer of worker.sockets.clients) peer.terminate();
      worker.sockets.close();
      worker.server.closeAllConnections();
      await new Promise((resolve) => worker.server.close(resolve));
      worker = undefined;
      stops++;
    },
  });
  let client;
  try {
    await proxy.wake();
    client = new WebSocket(`ws://127.0.0.1:${port}/hot`);
    await once(client, "open");
    const first = once(client, "message");
    client.send(JSON.stringify({ type: "register-entrypoints", entryPoints: ["/index.bundle"] }));
    expect(JSON.parse(String((await first)[0]))).toEqual({
      generation: 1,
      entryPoints: ["/index.bundle"],
    });
    const second = once(client, "message");
    client.send(JSON.stringify({ type: "register-entrypoints", entryPoints: ["/lazy.bundle"] }));
    expect(JSON.parse(String((await second)[0]))).toEqual({
      generation: 1,
      entryPoints: ["/lazy.bundle"],
    });
    await expect.poll(() => stops).toBe(1);
    expect(client.readyState).toBe(WebSocket.OPEN);
    expect((await fetch(`http://127.0.0.1:${port}/status`)).status).toBe(503);
    expect(starts).toBe(1);
    const replay = once(client, "message");
    const activity = {
      method: "POST",
      headers: { authorization: "Bearer test-activity-token" },
    };
    const [a, b] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/.paseo-dev-activity`, activity),
      fetch(`http://127.0.0.1:${port}/.paseo-dev-activity`, activity),
    ]);
    expect([a.status, b.status]).toEqual([204, 204]);
    expect(JSON.parse(String((await replay)[0]))).toEqual({
      generation: 2,
      entryPoints: ["/index.bundle", "/lazy.bundle"],
    });
    expect(starts).toBe(2);
  } finally {
    client?.terminate();
    proxy.close();
    if (worker) {
      worker.sockets.close();
      worker.server.closeAllConnections();
      worker.server.close();
    }
  }
});
