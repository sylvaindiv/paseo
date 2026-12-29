import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, openSync, closeSync, unlinkSync, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { Socket } from "node:net";
import { basename, delimiter, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { inspectWork, tuneWork } from "./commands.js";
import { WorkLoadReader, WorkPressure, type WorkWaitReason } from "./pressure.js";

const run = promisify(execFile);
const signalExitCode = (signal: NodeJS.Signals | null) =>
  signal ? 128 + (osConstants.signals[signal] ?? 1) : 1;

function childExit(child: ChildProcess): Promise<number> {
  return new Promise((resolveExit, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolveExit(code ?? signalExitCode(signal)));
  });
}

function relaySignals(callback: (signal: NodeJS.Signals) => void): () => void {
  const handlers = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map((signal) => {
    const handler = () => callback(signal);
    process.on(signal, handler);
    return { signal, handler };
  });
  return () => {
    for (const { signal, handler } of handlers) process.off(signal, handler);
  };
}

function effectivePath() {
  const shim = process.env.PASEO_HEAVY_BIN;
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter((entry) => entry !== shim)
    .join(delimiter);
}

function resolveCommand(name: string) {
  if (name.includes("/")) return resolve(name);
  for (const directory of effectivePath().split(delimiter)) {
    const candidate = resolve(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Continue through PATH like the shell.
    }
  }
  throw new Error(`Commande introuvable ${name}`);
}

function statusPath(): string | undefined {
  const agent = process.env.PASEO_HEAVY_AGENT;
  const dir = process.env.PASEO_HEAVY_STATUS;
  if (dir && agent && /^[a-zA-Z0-9_-]+$/.test(agent))
    return join(dir, `${agent}.${process.pid}.wait`);
}

const waitMessages: Record<WorkWaitReason, string> = {
  busy: "En attente · une autre opération est en cours",
  cpu: "En attente · le Mac est très sollicité",
  memory: "En attente · mémoire sous pression",
  swap: "En attente · la mémoire utilisée sur le disque augmente",
};

function workStatus() {
  const file = statusPath();
  let current: WorkWaitReason | undefined;
  return (reason: WorkWaitReason | undefined) => {
    if (current === reason) return;
    if (reason) process.stderr.write(`Paseo · ${waitMessages[reason]}\n`);
    current = reason;
    if (file) {
      try {
        if (reason) writeFileSync(file, reason, { mode: 0o600 });
        else unlinkSync(file);
      } catch {
        // The command still queues if a provider sandbox blocks the UI side-channel.
      }
    }
  };
}

async function acquireSlot(
  fd: number,
  signal: AbortSignal,
  waiting: (reason: WorkWaitReason) => void,
) {
  const attempt = (binary: string, args: string[]) =>
    childExit(
      spawn(binary, args, {
        stdio: ["ignore", "ignore", "inherit", fd],
        signal,
      }),
    );
  const tryLock = () => attempt("/usr/bin/lockf", ["-s", "-t", "0", "3"]);
  const first = await tryLock();
  if (first === 0) return;
  if (first !== 75) throw new Error("Impossible de réserver un tour");
  waiting("busy");
  const helper = process.env.PASEO_HEAVY_PROCESS_HELPER;
  if (helper) {
    // macOS lockf's descriptor mode busy-waits without a timeout.
    if ((await attempt(helper, ["lock-work"])) === 0) return;
  }
  for (;;) {
    await delay(800, undefined, { signal });
    const result = await tryLock();
    if (result === 0) return;
    if (result !== 75) throw new Error("Impossible de réserver un tour");
  }
}

async function awaitHost(
  signal: AbortSignal,
  waiting: (reason: WorkWaitReason) => void,
  load: WorkLoadReader,
) {
  const pressure = new WorkPressure();
  const first = pressure.check(await load.read(signal));
  if (first) waiting(first);
  await delay(350, undefined, { signal });
  for (;;) {
    signal.throwIfAborted();
    const reason = pressure.check(await load.read(signal));
    if (!reason) return;
    waiting(reason);
    await delay(2000, undefined, { signal });
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals | 0) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function endOwnedProcesses(pid: number | undefined, token: string) {
  const helper = process.env.PASEO_HEAVY_PROCESS_HELPER;
  if (pid) signalGroup(pid, "SIGTERM");
  const stop = async (signal: "SIGTERM" | "SIGKILL") => {
    if (!helper) return;
    try {
      return (
        (await run(helper, ["end-work", token, signal], { timeout: 3500 })).stdout.trim() === "1"
      );
    } catch (error) {
      process.stderr.write(
        `Paseo · nettoyage incomplet (${(error as NodeJS.ErrnoException).code ?? "échec"})\n`,
      );
    }
  };
  if ((await stop("SIGTERM")) || (pid && signalGroup(pid, 0))) await delay(500);
  if (pid) signalGroup(pid, "SIGKILL");
  await stop("SIGKILL");
}

async function withSimulator(
  source: string | null,
  operation: (uuid: string | undefined) => Promise<number>,
) {
  if (!source) return operation(undefined);
  const name = `Paseo test ${randomUUID()}`;
  const simctl = (...args: string[]) =>
    run("/usr/bin/xcrun", ["simctl", ...args], { timeout: 45_000 });
  let uuid: string | undefined;
  async function cleanup() {
    try {
      if (!uuid || !/^[\da-f-]{36}$/i.test(uuid)) {
        const { stdout } = await simctl("list", "devices", "--json");
        const list = JSON.parse(stdout) as {
          devices: Record<string, Array<{ name: string; udid: string }>>;
        };
        uuid = Object.values(list.devices)
          .flat()
          .find((device) => device.name === name)?.udid;
      }
      if (uuid) {
        await simctl("shutdown", uuid).catch(() => undefined);
        await simctl("delete", uuid);
      }
    } catch (error) {
      process.stderr.write(
        `Paseo · impossible de supprimer le simulateur de test ${uuid ?? name}\n`,
      );
      throw error;
    }
  }
  let result: number;
  try {
    uuid = (await simctl("clone", source, name)).stdout.trim();
    if (!/^[\da-f-]{36}$/i.test(uuid)) throw new Error("Le simulateur de test n’a pas été créé");
    result = await operation(uuid);
  } catch (error) {
    await cleanup().catch(() => undefined);
    throw error;
  }
  await cleanup();
  return result;
}

async function worker(command: string, args: string[], simulator: string | null) {
  const controller = new AbortController();
  const cancel = (signal: NodeJS.Signals) => controller.abort(signalExitCode(signal));
  const stopRelaying = relaySignals(cancel);
  const parent = new Socket({ fd: 3, readable: true, writable: false });
  parent.on("error", () => cancel("SIGTERM"));
  parent.on("end", () => cancel("SIGTERM"));
  parent.resume();
  const status = workStatus();
  const load = new WorkLoadReader(statusPath());
  let slot: number | undefined;
  try {
    slot = openSync(process.env.PASEO_HEAVY_LOCK!, "r");
    await acquireSlot(slot, controller.signal, status);
    await awaitHost(controller.signal, status, load);
    load.stop();
    status(undefined);
    return await withSimulator(simulator, async (uuid) => {
      controller.signal.throwIfAborted();
      const token = randomUUID();
      const env: NodeJS.ProcessEnv = { ...commandEnvironment(), PASEO_HEAVY_WORK_TOKEN: token };
      if (uuid) env.PASEO_SIMULATOR_UDID = uuid;
      const child = spawn(
        command,
        uuid ? args.map((arg) => arg.replaceAll("{simulator}", uuid)) : args,
        {
          stdio: "inherit",
          detached: true,
          env,
        },
      );
      const exit = childExit(child);
      let cancelWork: () => void = () => {};
      const interrupted = new Promise<number>((resolveCancel) => {
        cancelWork = () => resolveCancel(controller.signal.reason as number);
        controller.signal.addEventListener("abort", cancelWork, { once: true });
        if (controller.signal.aborted) cancelWork();
      });
      try {
        return await Promise.race([exit, interrupted]);
      } finally {
        controller.signal.removeEventListener("abort", cancelWork);
        await endOwnedProcesses(child.pid, token);
        if (child.exitCode === null && child.signalCode === null) {
          await Promise.race([exit.catch(() => undefined), delay(1000)]);
        }
      }
    });
  } catch (error) {
    if (controller.signal.aborted) return controller.signal.reason as number;
    throw error;
  } finally {
    status(undefined);
    load.stop();
    if (slot !== undefined) closeSync(slot);
    stopRelaying();
    parent.destroy();
  }
}

async function launch(name: string, args: string[]) {
  let simulator: string | null = null;
  const explicit = name === "paseo-heavy";
  let command = name;
  if (explicit) {
    if (args[0] === "simulator") {
      simulator = args[1] ?? "";
      if (!/^[\da-f-]{36}$/i.test(simulator) || args[2] !== "--") {
        throw new Error("Utilisation · paseo-heavy simulator <UDID> -- <commande>");
      }
      args = args.slice(3);
    } else if (args[0] === "--") {
      args = args.slice(1);
    }
    const next = args.shift();
    if (!next) throw new Error("Utilisation · paseo-heavy -- <commande>");
    command = next;
  }
  const work = inspectWork(command, args, process.cwd());
  const resolved = resolveCommand(command);
  const managed = explicit || work.heavy;
  if (!managed || process.env.PASEO_HEAVY_WORK_TOKEN) {
    const options = tuneWork(command, args, work, commandEnvironment());
    const child = spawn(resolved, options.args, { stdio: "inherit", env: options.env });
    const restore = relaySignals((signal) => child.kill(signal));
    try {
      return await childExit(child);
    } finally {
      restore();
    }
  }
  const options = tuneWork(command, args, work, process.env);
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      ...entryArguments,
      "--worker",
      resolved,
      simulator ?? "",
      ...options.args,
    ],
    {
      stdio: ["inherit", "inherit", "inherit", "pipe"],
      detached: true,
      env: options.env,
    },
  );
  const restore = relaySignals((signal) => child.kill(signal));
  try {
    return await childExit(child);
  } finally {
    restore();
    child.stdio[3]?.destroy();
  }
}

function commandEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (process.versions.electron) delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

const entryArguments = process.argv.slice(
  1,
  process.argv[1]?.endsWith("heavy-work-entry.cjs") ? 3 : 2,
);
const [name, ...args] = process.argv.slice(1 + entryArguments.length);
try {
  process.exitCode =
    name === "--worker"
      ? await worker(args[0]!, args.slice(2), args[1] || null)
      : await launch(basename(name ?? "paseo-heavy"), args);
} catch (error) {
  process.stderr.write(`Paseo · ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
