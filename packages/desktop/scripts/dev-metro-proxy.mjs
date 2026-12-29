import http from "node:http";
import net from "node:net";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";

export async function allocateMetroPort() {
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

function rememberRegistration(peer, data) {
  try {
    const message = JSON.parse(data.toString());
    if (message.type === "register-entrypoints" && Array.isArray(message.entryPoints)) {
      for (const entry of message.entryPoints) {
        if (typeof entry === "string") peer.entryPoints.add(entry);
      }
    }
    if (message.type === "log-opt-in") peer.logOptIn = data;
  } catch {
    // Metro handles other messages.
  }
}

export async function createDevMetroProxy({ port, token, start, stop, idleMs = 600_000 }) {
  const peers = new Set();
  const sockets = new Set();
  const hmr = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  let upstreamPort = null;
  let transition;
  let timer;
  let lastActivity = Date.now();
  let requests = 0;
  let closed = false;

  function schedule() {
    clearTimeout(timer);
    if (closed || !upstreamPort || requests > 0) return;
    timer = setTimeout(
      () => {
        upstreamPort = null;
        for (const peer of peers) peer.target?.terminate();
        transition = stop().finally(() => {
          transition = undefined;
        });
        void transition.catch((error) => console.error(`[metro] ${error.message}`));
      },
      Math.max(0, idleMs - (Date.now() - lastActivity)),
    );
    timer.unref();
  }

  function connect(peer) {
    if (!upstreamPort || peer.target || peer.client.readyState !== WebSocket.OPEN) return;
    const target = new WebSocket(`ws://127.0.0.1:${upstreamPort}${peer.path}`);
    peer.target = target;
    target.on("error", () => target.terminate());
    target.on("close", () => {
      if (peer.target === target) peer.target = null;
    });
    target.on("open", () => {
      if (peer.entryPoints.size) {
        target.send(
          JSON.stringify({
            type: "register-entrypoints",
            entryPoints: [...peer.entryPoints],
          }),
        );
      }
      if (peer.logOptIn) target.send(peer.logOptIn);
    });
    target.on("message", (data, binary) => {
      if (peer.client.readyState === WebSocket.OPEN) peer.client.send(data, { binary });
    });
  }

  function wake() {
    if (closed) return Promise.reject(new Error("Metro proxy closed"));
    lastActivity = Date.now();
    if (upstreamPort) {
      schedule();
      return Promise.resolve();
    }
    if (transition) return transition.then(() => (upstreamPort ? undefined : wake()));
    transition = start()
      .then(async (value) => {
        if (closed) return;
        upstreamPort = value;
        // Metro's HMR registration refers to a graph established by the bundle request.
        // Warm those graphs for live tabs before replaying their registrations.
        const bundles = new Set();
        for (const peer of peers) for (const bundle of peer.bundles) bundles.add(bundle);
        for (const bundle of bundles) {
          if (closed) return undefined;
          try {
            const response = await fetch(`http://127.0.0.1:${value}${bundle}`, {
              signal: AbortSignal.timeout(120_000),
            });
            if (response.body) {
              for await (const _chunk of response.body) {
                // Drain the response to let Metro finish preparing the graph.
              }
            }
          } catch {
            // Metro will report an unavailable graph through its HMR connection.
          }
        }
        for (const peer of peers) connect(peer);
        schedule();
        return undefined;
      })
      .finally(() => {
        transition = undefined;
      });
    return transition;
  }

  async function forward(req, res) {
    if (req.url === "/.paseo-dev-activity") {
      if (req.method !== "POST" || req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(404).end();
        return;
      }
      await wake();
      res.writeHead(204).end();
      return;
    }
    if (req.headers["sec-fetch-mode"] === "navigate") await wake();
    if (transition && !upstreamPort) await transition;
    if (!upstreamPort) {
      res.writeHead(503, { "cache-control": "no-store" }).end();
      return;
    }
    requests++;
    schedule();
    const [pathname] = req.url.split("?");
    if (pathname.endsWith(".bundle")) {
      for (const peer of peers) peer.bundles.add(req.url);
      recentBundles.add(req.url);
      if (recentBundles.size > 16) recentBundles.delete(recentBundles.values().next().value);
    }
    const target = http.request(
      {
        hostname: "127.0.0.1",
        port: upstreamPort,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    res.once("close", () => {
      requests--;
      target.destroy();
      schedule();
    });
    target.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.pipe(target);
  }

  const recentBundles = new Set();
  const server = http.createServer((req, res) => {
    void forward(req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else res.writeHead(503, { "cache-control": "no-store" }).end("Metro indisponible. Réessaie.");
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (req, stream, head) => {
    if (!req.url?.startsWith("/") || req.url.startsWith("//")) {
      stream.destroy();
      return;
    }
    hmr.handleUpgrade(req, stream, head, (client) => {
      const peer = {
        client,
        path: req.url,
        bundles: new Set(recentBundles),
        entryPoints: new Set(),
        logOptIn: null,
        target: null,
      };
      peers.add(peer);
      client.on("error", () => client.terminate());
      client.on("close", () => {
        peers.delete(peer);
        peer.target?.terminate();
      });
      client.on("message", (data, binary) => {
        if (!binary) rememberRegistration(peer, data);
        if (peer.target?.readyState === WebSocket.OPEN) peer.target.send(data, { binary });
      });
      connect(peer);
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");

  return {
    wake,
    offline() {
      upstreamPort = null;
      clearTimeout(timer);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      hmr.close();
      server.close();
    },
  };
}
