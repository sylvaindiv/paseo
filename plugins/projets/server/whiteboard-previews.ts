import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { capture } from "../shared/whiteboard.js";

const exec = promisify(execFile);
const descriptor = z.object({ port: z.number().int().min(1).max(65535), token: z.string().uuid() });
type Preview = z.infer<typeof capture>;
interface CaptureJob {
  running?: Promise<void>;
  failed?: { revision: string; at: number };
}
const jobs = new Map<string, CaptureJob>();
let captureQueue: Promise<void> = Promise.resolve();

export async function activePreview(folder: string) {
  try {
    const { port, token } = descriptor.parse(
      JSON.parse(await readFile(join(folder, "service.json"), "utf8")),
    );
    const origin = `http://127.0.0.1:${port}`;
    const response = await fetch(`${origin}/__paseo_board_preview`, {
      signal: AbortSignal.timeout(1200),
      redirect: "error",
    });
    if (!response.ok) return;
    const { revision } = (await response.json()) as { revision?: unknown };
    if (typeof revision === "string" && revision.startsWith(`${token}:`)) {
      return { origin, revision };
    }
  } catch {
    // A stopped or replaced service leaves the last successful captures readable.
  }
}

async function readCapture(file: string, fallback?: string): Promise<Preview | undefined> {
  try {
    return capture.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    if (!fallback) return;
    try {
      const [info, png] = await Promise.all([stat(fallback), readFile(fallback)]);
      return {
        revision: "archive",
        at: info.mtime.toISOString(),
        image: `data:image/png;base64,${png.toString("base64")}`,
      };
    } catch {
      return;
    }
  }
}

async function capturePage(
  target: { url: string; revision: string; branch: string },
  file: string,
) {
  const { url, revision, branch } = target;
  const session = `wp-${randomUUID().slice(0, 8)}`;
  const temporary = `${file}.${session}`;
  const image = `${temporary}.jpeg`;
  const installed = join(homedir(), ".local", "bin", "agent-browser");
  const browser = await access(installed).then(
    () => installed,
    () => "agent-browser",
  );
  const args = ["--session", session, "--allowed-domains", "127.0.0.1"];
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), redirect: "error" });
    const html = response.headers.get("content-type")?.includes("text/html");
    await response.body?.cancel();
    if (!response.ok || !html) throw new Error(`Page indisponible (${response.status})`);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(browser, [...args, "batch", "--bail"], {
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 24000,
        env: {
          ...process.env,
          AGENT_BROWSER_DEFAULT_TIMEOUT: "6500",
          AGENT_BROWSER_SCREENSHOT_FORMAT: "jpeg",
          AGENT_BROWSER_SCREENSHOT_QUALITY: "74",
        },
      });
      let output = "";
      const log = (chunk: Buffer) => {
        output = (output + chunk).slice(-2000);
      };
      child.stdout.on("data", log);
      child.stderr.on("data", log);
      child.stdin.on("error", reject);
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(output.trim() || `Capture interrompue (${code})`));
      });
      child.stdin.end(
        JSON.stringify([
          ["set", "viewport", "960", "600"],
          ["open", url],
          ["wait", "main"],
          ["screenshot", image],
        ]),
      );
    });

    const pixels = await readFile(image);
    await writeFile(
      temporary,
      JSON.stringify({
        revision,
        branch,
        at: new Date().toISOString(),
        image: `data:image/jpeg;base64,${pixels.toString("base64")}`,
      }),
    );
    await rename(temporary, file);
  } finally {
    await exec(browser, [...args, "close"], { timeout: 6000 }).catch(() => undefined);
    await Promise.all([rm(image, { force: true }), rm(temporary, { force: true })]);
  }
}

export async function pagePreview(
  file: string,
  fallback: string | undefined,
  target: { url: string; revision: string; branch: string } | undefined,
  retry: boolean,
) {
  const preview = await readCapture(file, fallback);
  if (!target || preview?.revision === target.revision) {
    return { preview };
  }

  const job = jobs.get(file) ?? {};
  const failedRecently =
    job.failed?.revision === target.revision && Date.now() - job.failed.at < 30000;
  if (!job.running && (!failedRecently || retry)) {
    job.failed = undefined;
    jobs.set(file, job);
    job.running = captureQueue
      .then(() => capturePage(target, file))
      .then(() => {
        jobs.delete(file);
        return undefined;
      })
      .catch((error: unknown) => {
        console.warn("Capture du tableau blanc", target.url, error);
        job.failed = { revision: target.revision, at: Date.now() };
        job.running = undefined;
      });
    captureQueue = job.running;
  }
  return {
    preview,
    refreshing: Boolean(job.running),
    previewError: job.failed?.revision === target.revision,
  };
}
