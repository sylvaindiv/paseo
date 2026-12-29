import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserResourceBinary } from "../../browser-resource-binary.js";
import { managedCommands } from "./commands.js";
import { hostLoadFile, readHostLoad, type HostLoad, type WorkWaitReason } from "./pressure.js";

function escapeShell(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const waitReasons = new Set<WorkWaitReason>(["busy", "cpu", "memory", "swap"]);

export class HeavyWorkEnvironment {
  private readonly dir: string;
  private readonly bin: string;
  private readonly status: string;
  private readonly lock: string;
  private readonly watcher: FSWatcher;
  private readonly waiting = new Map<string, WorkWaitReason>();
  private timer: NodeJS.Timeout | undefined;
  private sampling = false;
  private lastSampleAt = 0;
  private stopped = false;

  constructor(
    private readonly onWaiting: (agentId: string, reason: WorkWaitReason | undefined) => void,
    lockDirectory = join(userInfo().homedir, ".paseo-heavy-work"),
    private readonly sampleLoad: () => Promise<HostLoad> = readHostLoad,
  ) {
    this.dir = mkdtempSync(join(tmpdir(), "paseo-heavy-"));
    this.bin = join(this.dir, "bin");
    this.status = join(this.dir, "status");
    this.lock = join(lockDirectory, "slot");
    try {
      mkdirSync(lockDirectory, { recursive: true, mode: 0o700 });
      closeSync(openSync(this.lock, "a", 0o600));
      mkdirSync(this.bin, { mode: 0o700 });
      mkdirSync(this.status, { mode: 0o700 });
      const source = import.meta.url.endsWith(".ts");
      const runner = fileURLToPath(
        new URL(source ? "./runner.ts" : "./runner.js", import.meta.url),
      );
      const entry = fileURLToPath(new URL("./heavy-work-entry.cjs", import.meta.url)).replace(
        /\.asar\//,
        ".asar.unpacked/",
      );
      const prefix = source
        ? [process.execPath, "--import", import.meta.resolve("tsx"), runner]
        : [process.execPath, entry, runner];
      const electron = process.versions.electron ? "export ELECTRON_RUN_AS_NODE=1\n" : "";
      for (const command of managedCommands) {
        const script =
          "#!/bin/sh\n" +
          electron +
          "exec " +
          [...prefix, command].map(escapeShell).join(" ") +
          ' "$@"\n';
        writeFileSync(join(this.bin, command), script, { mode: 0o700 });
      }
      this.watcher = watch(this.status, { persistent: false }, () => this.refresh());
    } catch (error) {
      rmSync(this.dir, { recursive: true, force: true });
      throw error;
    }
  }

  forAgent(agentId: string): Record<string, string> {
    const helper = browserResourceBinary();
    return {
      PASEO_HEAVY_BIN: this.bin,
      PASEO_HEAVY_STATUS: this.status,
      PASEO_HEAVY_AGENT: Buffer.from(agentId).toString("base64url"),
      PASEO_HEAVY_LOCK: this.lock,
      ...(existsSync(helper) ? { PASEO_HEAVY_PROCESS_HELPER: helper } : {}),
    };
  }

  stop() {
    this.stopped = true;
    this.watcher.close();
    clearTimeout(this.timer);
    rmSync(this.dir, { recursive: true, force: true });
  }

  private async sample() {
    if (this.sampling || Date.now() - this.lastSampleAt < 900) return;
    this.sampling = true;
    try {
      const load = await this.sampleLoad();
      if (this.stopped) return;
      this.lastSampleAt = Date.now();
      const path = join(this.dir, hostLoadFile);
      const temporaryPath = path + ".tmp";
      writeFileSync(temporaryPath, JSON.stringify({ at: this.lastSampleAt, load }), {
        mode: 0o600,
      });
      renameSync(temporaryPath, path);
    } catch {
      // The worker still has its local measurements.
    } finally {
      this.sampling = false;
    }
  }

  private refresh() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const next = new Map<string, WorkWaitReason>();
    let sampleRequested = false;
    for (const file of readdirSync(this.status)) {
      const match = /^([a-zA-Z0-9_-]+)\.(\d+)\.(wait|load)$/.exec(file);
      if (!match) continue;
      const path = join(this.status, file);
      try {
        if (!alive(Number(match[2]))) {
          rmSync(path, { force: true });
          continue;
        }
        if (match[3] === "load") {
          sampleRequested = true;
          continue;
        }
        const reason = readFileSync(path, "utf8") as WorkWaitReason;
        if (!waitReasons.has(reason)) continue;
        const id = Buffer.from(match[1]!, "base64url").toString();
        if (!next.has(id) || reason !== "busy") next.set(id, reason);
      } catch {
        // A worker can finish between enumerating and reading its status.
      }
    }
    for (const id of this.waiting.keys()) {
      if (!next.has(id)) this.onWaiting(id, undefined);
    }
    for (const [id, reason] of next) {
      if (this.waiting.get(id) !== reason) this.onWaiting(id, reason);
    }
    this.waiting.clear();
    for (const [id, reason] of next) this.waiting.set(id, reason);
    if (sampleRequested) void this.sample();
    if (next.size || sampleRequested) {
      this.timer = setTimeout(() => this.refresh(), sampleRequested ? 1000 : 3000);
      this.timer.unref();
    }
  }
}
