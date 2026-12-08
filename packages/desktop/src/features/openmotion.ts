import { execFile } from "node:child_process";
import { request } from "node:http";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { WebContents } from "electron";

const socketPath = join(homedir(), "Applis/Perso/openmotion/.paseo/control.sock");
const job = `gui/${userInfo().uid}/sh.paseo.openmotion`;
let activityTimer: ReturnType<typeof setTimeout> | undefined;
let opening: Promise<Studio> | undefined;

interface Studio {
  url: string;
  restarted: boolean;
}

function send(path: "/open" | "/activity", origin?: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: "POST",
        agent: false,
        headers: origin ? { Origin: origin } : undefined,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 4096) req.destroy(new Error("Invalid OpenMotion response"));
        });
        res.on("error", reject);
        res.on("end", () => {
          if (res.statusCode === 200 || res.statusCode === 204) resolve(body);
          else if (res.statusCode === 503) resolve(null);
          else reject(new Error(`OpenMotion returned HTTP ${res.statusCode}`));
        });
      },
    );
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve(null);
      else reject(error);
    });
    req.setTimeout(75_000, () => req.destroy(new Error("OpenMotion timed out")));
    req.end();
  });
}

async function startStudio(): Promise<Studio> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const result = await send("/open");
    if (result !== null) {
      const { url, restarted }: Studio = JSON.parse(result);
      const address = new URL(url);
      if (
        address.protocol !== "http:" ||
        address.hostname !== "127.0.0.1" ||
        !address.port ||
        address.username ||
        address.password ||
        typeof restarted !== "boolean"
      ) {
        throw new Error("Invalid OpenMotion URL");
      }
      return { url, restarted };
    }
    if (attempt % 10 === 0) {
      await promisify(execFile)("/bin/launchctl", ["kickstart", job], { timeout: 5000 });
    }
    await delay(200);
  }
  throw new Error("OpenMotion could not start");
}

export function openOpenMotion(): Promise<Studio> {
  opening ??= startStudio().finally(() => {
    opening = undefined;
  });
  return opening;
}

export function isOpenMotionLink(url: string): boolean {
  return /^(paseo|paseo-local):\/\/openmotion\/?$/.test(url);
}

export function observeOpenMotionActivity(contents: WebContents): void {
  const noteActivity = () => {
    const origin = contents.getURL().match(/^http:\/\/127\.0\.0\.1:\d+(?=\/)/)?.[0];
    if (!origin || activityTimer) return;
    activityTimer = setTimeout(() => {
      activityTimer = undefined;
      void send("/activity", origin).catch(() => undefined);
    }, 500);
  };
  contents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown") noteActivity();
  });
  contents.on("before-mouse-event", (_event, input) => {
    if (input.type === "mouseDown" || input.type === "mouseWheel") noteActivity();
  });
}
