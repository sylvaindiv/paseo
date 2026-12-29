#!/usr/bin/env node
import path from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { allocateMetroPort, createDevMetroProxy } from "./dev-metro-proxy.mjs";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  createElectronSpawnOptions,
  registerDevRunnerShutdownSignals,
  resolveChildKillTarget,
} from "./dev-runner-config.mjs";

import { waitForMetro } from "./dev-runner-readiness.mjs";
import { resolveDevElectronArgs } from "./dev-runner-args.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, "..");
const rootDir = path.resolve(desktopDir, "../..");
const appDir = path.resolve(desktopDir, "../app");
const require = createRequire(import.meta.url);
const electron = require("electron");

const expoPort = Number(process.env.EXPO_PORT);
if (!Number.isInteger(expoPort) || expoPort <= 0) {
  console.error("[dev] EXPO_PORT must be set before running desktop dev");
  process.exit(1);
}

const expoDevUrl = process.env.EXPO_DEV_URL || `http://localhost:${expoPort}`;
const electronArgs = resolveDevElectronArgs(process.platform, process.argv.slice(2));
const colorEnv = {
  FORCE_COLOR: process.env.FORCE_COLOR || "1",
  npm_config_color: process.env.npm_config_color || "always",
};
const devMode = process.env.PASEO_DESKTOP_DEV_MODE;
const labelsByMode = new Map([
  ["local", "Dev · Local"],
  ["test", "Dev · Test"],
]);
const devBuildLabel =
  labelsByMode.get(devMode) ??
  execFileSync("git", ["branch", "--show-current"], {
    cwd: rootDir,
    encoding: "utf8",
  }).trim();

const children = new Map();
let stopping = false;
let exitCode = 0;
let metroProxy;

function prefixStream(name, stream, target) {
  let buffered = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffered += chunk;
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      target.write(line ? `[${name}] ${line}\n` : `[${name}]\n`);
    }
  });
  stream.on("end", () => {
    if (buffered) {
      target.write(`[${name}] ${buffered}\n`);
    }
  });
}

function spawnChild(name, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: rootDir,
    env: {
      ...process.env,
      ...colorEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });

  const managedChild = {
    process: child,
    detached: options.detached === true,
  };
  children.set(name, managedChild);
  prefixStream(name, child.stdout, process.stdout);
  prefixStream(name, child.stderr, process.stderr);

  child.on("error", (error) => {
    console.error(`[${name}] failed to start: ${error.message}`);
    if (name === "metro") return;
    exitCode = 1;
    stopAll("SIGTERM");
  });

  child.on("close", (code, signal) => {
    children.delete(name);
    if (name === "metro") {
      metroProxy?.offline();
      return;
    }
    if (!stopping) {
      if (code !== 0) {
        exitCode = code ?? 1;
        console.error(`[${name}] exited with ${signal ?? code}`);
      }
      stopAll("SIGTERM");
    }
  });

  return child;
}

function killChild({ process: child, detached }, signal) {
  if (!child.pid || child.killed) {
    return;
  }

  try {
    process.kill(resolveChildKillTarget(child.pid, detached), signal);
  } catch {
    // The child may have exited between the liveness check and the signal.
  }
}

function stopAll(signal) {
  if (stopping) {
    return;
  }

  stopping = true;
  metroProxy?.close();
  for (const child of children.values()) {
    killChild(child, signal);
  }

  const forceKill = setTimeout(() => {
    for (const child of children.values()) {
      killChild(child, "SIGKILL");
    }
  }, 2500);
  forceKill.unref();

  const finish = setInterval(() => {
    if (children.size === 0) {
      clearInterval(finish);
      process.exit(exitCode);
    }
  }, 50);
}

registerDevRunnerShutdownSignals({ signalSource: process, stop: stopAll });

async function stopMetro() {
  const child = children.get("metro");
  if (!child) return;
  const closed = once(child.process, "close");
  const force = setTimeout(() => killChild(child, "SIGKILL"), 2_500);
  killChild(child, "SIGTERM");
  try {
    await closed;
  } finally {
    clearTimeout(force);
  }
}

const metroToken = randomUUID();
try {
  metroProxy = await createDevMetroProxy({
    port: expoPort,
    token: metroToken,
    stop: stopMetro,
    idleMs:
      devMode === "test" && Number(process.env.PASEO_DEV_TEST_METRO_IDLE_MS) > 0
        ? Number(process.env.PASEO_DEV_TEST_METRO_IDLE_MS)
        : undefined,
    async start() {
      const metroPort = await allocateMetroPort();
      const child = spawnChild(
        "metro",
        "npx",
        ["expo", "start", "--localhost", "--port", String(metroPort)],
        {
          cwd: appDir,
          detached: true,
          env: {
            ...process.env,
            ...colorEnv,
            BROWSER: "none",
            APP_VARIANT: "development",
            EXPO_PACKAGER_PROXY_URL: expoDevUrl,
            EXPO_PUBLIC_PASEO_DEV_BUILD_LABEL: devBuildLabel,
            EXPO_PUBLIC_PASEO_DEV_MODE: devMode ?? "",
            PASEO_WEB_PLATFORM: "electron",
          },
        },
      );
      const startup = new AbortController();
      const onClose = () => startup.abort(new Error("Metro s’est arrêté."));
      child.once("close", onClose);
      try {
        await waitForMetro(`http://127.0.0.1:${metroPort}`, 60_000, startup.signal);
        return metroPort;
      } catch (error) {
        await stopMetro();
        throw error;
      } finally {
        child.off("close", onClose);
      }
    },
  });
  await metroProxy.wake();
} catch (error) {
  console.error(`[dev] ${error.message}`);
  exitCode = 1;
  stopAll("SIGTERM");
}

if (!stopping) {
  spawnChild(
    "electron",
    electron,
    [...electronArgs, desktopDir],
    createElectronSpawnOptions({
      env: { ...process.env, PASEO_DEV_METRO_ACTIVITY_TOKEN: metroToken },
      colorEnv,
      expoDevUrl,
      devBuildLabel,
    }),
  );
}
