import { randomUUID } from "node:crypto";
import http from "node:http";
import type net from "node:net";
import { Transform } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";

const IDLE_MS = 10 * 60_000;

interface Worker {
  port: number;
  stop(): Promise<void>;
}
export type PreviewState = "active" | "sleeping" | "starting" | "stopped";

export async function createManagedPreviewGateway(options: {
  port: number;
  alwaysActive: boolean;
  start(exited: () => void): Promise<Worker>;
  onState(state: PreviewState): void;
  idleMs?: number;
  onUnexpectedExit?(): void;
  canSleep?(): boolean;
}) {
  const marker = `/.paseo-preview-${randomUUID()}`;
  let worker: Worker | null = null;
  let transition: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let state: PreviewState = "starting";
  let closed = false;
  let closing: Promise<void> | undefined;
  let lastActivity = Date.now();
  let activeRequests = 0;
  let alwaysActive = options.alwaysActive;
  const idleMs = options.idleMs ?? IDLE_MS;
  const connections = new Set<net.Socket>();
  const hmrServer = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const hotConnections = new Map<WebSocket, WebSocket>();

  function publish(value: PreviewState) {
    state = value;
    options.onState(value);
  }

  function schedule(minimumDelay = 0) {
    if (timer) clearTimeout(timer);
    timer = null;
    if (closed || alwaysActive || !worker || activeRequests > 0) return;
    timer = setTimeout(
      () => {
        timer = null;
        const previous = worker;
        if (!previous) return;
        if (options.canSleep?.() === false) {
          schedule(5_000);
          return;
        }
        worker = null;
        publish("sleeping");
        for (const connection of hotConnections.values()) connection.terminate();
        transition = previous.stop().finally(() => {
          transition = null;
        });
        void transition.catch(() => {
          void close();
        });
      },
      Math.max(minimumDelay, idleMs - (Date.now() - lastActivity)),
    );
    timer.unref();
  }

  function wake(): Promise<void> {
    if (closed) return Promise.reject(new Error("Preview stopped"));
    lastActivity = Date.now();
    if (worker) {
      schedule();
      return Promise.resolve();
    }
    if (transition) return transition.then(() => wake());
    publish("starting");
    transition = options
      .start(() => {
        worker = null;
        if (!closed && state === "active") options.onUnexpectedExit?.();
      })
      .then(async (started) => {
        if (closed) return started.stop();
        worker = started;
        publish("active");
        schedule();
        return undefined;
      })
      .catch((error: unknown) => {
        if (!closed) publish("stopped");
        throw error;
      })
      .finally(() => {
        transition = null;
      });
    return transition;
  }

  function retain() {
    activeRequests++;
    schedule();
    let retained = true;
    return () => {
      if (!retained) return;
      retained = false;
      activeRequests--;
      schedule();
    };
  }

  function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    void forward(req, res).catch(() => {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(503, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(
        '<!doctype html><meta charset="utf-8"><p>Impossible de démarrer le serveur.</p><a href="">Réessayer</a>',
      );
    });
  }

  async function forward(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.url === marker && req.method === "GET") {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      res.end(`document.currentScript?.remove();
let last = 0;
for (const name of ["pointerdown", "keydown", "input", "wheel", "pointermove"]) {
  window.addEventListener(name, event => {
    if (!event.isTrusted || Date.now() - last < 1000) return;
    last = Date.now();
    fetch(${JSON.stringify(marker)}, { method: "POST", cache: "no-store" }).catch(() => {});
  }, { capture: true, passive: true });
}`);
      return;
    }
    if (req.url === marker && req.method === "POST") {
      if (req.headers["sec-fetch-site"] !== "same-origin") {
        res.writeHead(403).end();
        return;
      }
      await wake();
      res.writeHead(204).end();
      return;
    }
    const navigation =
      req.headers["sec-fetch-mode"] === "navigate" &&
      (req.headers["sec-fetch-user"] === "?1" || req.headers["sec-fetch-site"] !== "same-origin");
    if (navigation) await wake();
    else if (state === "starting" && transition) await transition;
    if (!worker || res.destroyed) {
      res.writeHead(503, { "cache-control": "no-store" }).end();
      return;
    }
    const release = retain();
    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port: worker.port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, "accept-encoding": "identity" },
      },
      (response) => {
        response.once("close", release);
        if (res.destroyed) {
          response.resume();
          return;
        }
        res.once("close", () => response.resume());
        const headers = { ...response.headers };
        const html =
          req.method === "GET" &&
          response.statusCode === 200 &&
          headers["content-type"]?.startsWith("text/html") &&
          (!headers["content-encoding"] || headers["content-encoding"] === "identity");
        if (html) {
          delete headers["content-length"];
          delete headers.etag;
        }
        res.writeHead(response.statusCode ?? 502, headers);
        response.on("error", () => res.destroy());
        if (!html) {
          response.pipe(res);
          return;
        }
        let injected = false;
        response
          .pipe(
            new Transform({
              transform(chunk: Buffer, _encoding, callback) {
                if (injected) {
                  callback(null, chunk);
                  return;
                }
                injected = true;
                const doctype =
                  /^<!doctype[^>]*>/i.exec(chunk.subarray(0, 256).toString())?.[0] ?? "";
                const offset = Buffer.byteLength(doctype);
                this.push(chunk.subarray(0, offset));
                this.push(`<script src="${marker}"></script>`);
                callback(null, chunk.subarray(offset));
              },
            }),
          )
          .pipe(res);
      },
    );
    upstream.on("error", () => {
      release();
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.once("aborted", () => upstream.destroy());
    req.pipe(upstream);
  }

  const server = http.createServer(handleRequest);
  function trackSocket(socket: net.Socket) {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
  }
  server.on("connection", trackSocket);
  server.on("upgrade", (req, stream, head) => {
    const port = worker?.port;
    if (!port) {
      stream.destroy();
      return;
    }
    const hmr =
      req.headers["sec-websocket-protocol"] === "vite-hmr" ||
      req.url?.split("?")[0]?.endsWith("/_next/webpack-hmr");
    if (hmr && req.url && /^\/(?![\\/])/.test(req.url)) {
      // A framework may reload the document when its development socket closes.
      // Keep that browser socket open until the user actually navigates away.
      hmrServer.handleUpgrade(req, stream, head, (client) => {
        const headers = { host: req.headers.host, origin: req.headers.origin };
        const target = new WebSocket(
          `ws://127.0.0.1:${port}${req.url}`,
          req.headers["sec-websocket-protocol"]?.split(",").map((value) => value.trim()),
          {
            headers: Object.fromEntries(
              Object.entries(headers).filter(([, value]) => value !== undefined),
            ),
          },
        );
        hotConnections.set(client, target);
        target.on("error", () => target.terminate());
        target.on("message", (data, binary) => {
          if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
        });
        client.on("error", () => client.terminate());
        client.on("message", (data, binary) => {
          if (target.readyState === WebSocket.OPEN) target.send(data, { binary });
        });
        client.once("close", () => {
          hotConnections.delete(client);
          target.terminate();
        });
      });
      return;
    }
    const release = retain();
    stream.once("close", release);
    const upstream = http.request({
      hostname: "127.0.0.1",
      port,
      path: req.url,
      headers: req.headers,
    });
    upstream.on("upgrade", (response, target, targetHead) => {
      stream.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n`);
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        stream.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`);
      }
      stream.write("\r\n");
      if (targetHead.length) stream.write(targetHead);
      if (head.length) target.write(head);
      stream.pipe(target).pipe(stream);
      target.once("close", () => stream.destroy());
      target.on("error", () => stream.destroy());
      stream.once("close", () => target.destroy());
    });
    upstream.on("response", (response) => {
      response.resume();
      stream.destroy();
    });
    upstream.on("error", () => stream.destroy());
    stream.on("error", () => upstream.destroy());
    upstream.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", resolve);
  });
  server.unref();
  const ipv6 = http.createServer(handleRequest);
  ipv6.on("connection", trackSocket);
  ipv6.on("upgrade", (req, stream, head) => server.emit("upgrade", req, stream, head));
  try {
    await new Promise<void>((resolve, reject) => {
      ipv6.once("error", reject);
      ipv6.listen(options.port, "::1", resolve);
    });
    ipv6.unref();
  } catch (error) {
    if (!["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      server.close();
      throw error;
    }
  }

  function close(): Promise<void> {
    closing ??= closeGateway();
    return closing;
  }

  async function closeGateway() {
    closed = true;
    if (timer) clearTimeout(timer);
    for (const socket of connections) socket.destroy();
    hmrServer.close();
    server.close();
    ipv6.close();
    await transition?.catch(() => undefined);
    const previous = worker;
    worker = null;
    await previous?.stop();
  }

  return {
    wake,
    close,
    setAlwaysActive(value: boolean) {
      alwaysActive = value;
      if (value) return wake();
      lastActivity = Date.now();
      schedule();
      return Promise.resolve();
    },
  };
}
