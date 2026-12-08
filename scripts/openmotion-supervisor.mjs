import { chmod, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// launchd owns the only supervisor for this socket and starts it on demand.
const [installFile, socketPath] = process.argv.slice(2);
const { appRoot, dataDirectory } = JSON.parse(await readFile(installFile, "utf8"));
process.env.MOTION_DATA_DIR = dataDirectory;
const { configureNativeEnvironment } = await import(
  pathToFileURL(join(appRoot, "scripts/npm-runtime.mjs"))
);
await configureNativeEnvironment(appRoot);
const { editorRequest, ensureEditor, readEditor } = await import(
  pathToFileURL(join(appRoot, "editor-runtime.ts"))
);
const idleMs = Number(process.env.PASEO_OPENMOTION_IDLE_MS ?? 60 * 60 * 1000);
const retryMs = Number(process.env.PASEO_OPENMOTION_RETRY_MS ?? 60 * 1000);
let timer;
let activeEditor;
let ready = false;
let queue = Promise.resolve();
let closing = false;

function serialize(operation) {
  const result = queue.then(operation);
  queue = result.catch((error) => console.error(error.message));
  return result;
}

function arm(delayMs = idleMs) {
  clearTimeout(timer);
  const ticket = setTimeout(() => {
    void serialize(() => stopWhenIdle(ticket)).catch(() => undefined);
  }, delayMs);
  timer = ticket;
}

async function stopWhenIdle(ticket) {
  if (timer !== ticket) return;
  try {
    const editor = await readEditor(dataDirectory);
    if (editor && editor.instanceId === activeEditor?.instanceId) {
      await editorRequest(editor, "/editor-api/shutdown", {}, 5000);
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if ((await readEditor(dataDirectory))?.instanceId !== editor.instanceId) break;
        await delay(100);
      }
      if ((await readEditor(dataDirectory))?.instanceId === editor.instanceId) {
        arm(retryMs);
        return;
      }
    }
    closing = true;
    server.close();
  } catch (error) {
    if (error.status !== 409) console.error(error.message);
    arm(retryMs);
  }
}

const server = createServer((request, response) => {
  if (closing || request.method !== "POST") {
    response.writeHead(closing ? 503 : 405).end();
    return;
  }
  if (request.url === "/activity") {
    if (activeEditor && request.headers.origin === new URL(activeEditor.endpoint).origin) arm();
    response.writeHead(204).end();
    return;
  }
  if (request.url !== "/open") {
    response.writeHead(404).end();
    return;
  }
  if (activeEditor) arm();
  void serialize(async () => {
    if (closing) {
      response.writeHead(503).end();
      return;
    }
    const editor = await ensureEditor(dataDirectory);
    const restarted = activeEditor?.instanceId !== editor.instanceId;
    activeEditor = editor;
    arm();
    if (restarted || !ready) {
      ready = false;
      const preview = await editorRequest(editor, "/editor-api/preview", {}, 60_000);
      if (!preview.editorReady) throw new Error("OpenMotion studio is not ready");
      ready = true;
    }
    const url = new URL("/?templates=1", editor.endpoint);
    const check = await fetch(url, { signal: AbortSignal.timeout(5000) });
    await check.body?.cancel();
    if (!check.ok) throw new Error(`OpenMotion returned HTTP ${check.status}`);
    arm();
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ url: url.href, restarted }));
  }).catch(() => response.writeHead(502).end());
});

// A crash can leave a stale socket. launchd serializes job instances before we remove it.
await chmod(dirname(socketPath), 0o700);
await rm(socketPath, { force: true });
server.listen(socketPath, () => arm());
