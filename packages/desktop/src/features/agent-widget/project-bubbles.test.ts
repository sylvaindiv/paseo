import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, rename, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { expect, test, vi } from "vitest";
import { connectProjectBubbles } from "./project-bubbles.js";

test.skipIf(process.platform !== "darwin")(
  "recovers from a refused bubble connection and resumes receiving messages",
  async () => {
    const serverId = randomUUID();
    const hash = createHash("sha256").update(serverId).digest("hex").slice(0, 32);
    const directory = `/tmp/paseo-bubbles-${process.getuid?.()}`;
    const endpoint = `${directory}/${hash}.sock`;
    const initialEndpoint = `${endpoint}.initial`;
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const placement = { type: "placement", covered: [], projectId: null, frame: null };
    const listener = createServer((socket) => {
      socket.end(`${JSON.stringify(placement)}\n{"type":"open","agentId":"agent-1"}\n`);
    });
    let bridge: ReturnType<typeof connectProjectBubbles> | undefined;
    try {
      listener.listen(initialEndpoint);
      await once(listener, "listening");
      // Move the socket before closing so Node's unlink leaves a real stale endpoint.
      await rename(initialEndpoint, endpoint);
      listener.close();
      await once(listener, "close");

      const callbacks = { ready: vi.fn(), placement: vi.fn(), open: vi.fn() };
      bridge = connectProjectBubbles(serverId, callbacks);
      await vi.waitFor(() => expect(callbacks.placement).toHaveBeenCalledWith(null));
      expect(callbacks.ready).not.toHaveBeenCalled();

      await rm(endpoint);
      listener.listen(endpoint);
      await once(listener, "listening");
      await vi.waitFor(() => expect(callbacks.open).toHaveBeenCalledWith("agent-1"), {
        timeout: 2000,
      });
      expect(callbacks.ready).toHaveBeenCalledTimes(1);
      expect(callbacks.placement).toHaveBeenNthCalledWith(2, placement);
    } finally {
      bridge?.close();
      if (listener.listening) {
        listener.close();
        await once(listener, "close");
      }
      await rm(endpoint, { force: true });
    }
  },
);
