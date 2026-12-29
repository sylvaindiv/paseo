import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { execFile } from "node:child_process";
import { cpus } from "node:os";
import { promisify } from "node:util";
import { readMacMemoryPressure, type MacMemoryPressure } from "../agent-launch-pressure.js";

export type WorkWaitReason = "busy" | "cpu" | "memory" | "swap";
const run = promisify(execFile);

export interface HostLoad {
  cpu: { idle: number; total: number };
  memory: MacMemoryPressure | null;
  swapMiB: number | null;
}

export async function readHostLoad(): Promise<HostLoad> {
  const cpu = cpus().reduce(
    ({ idle, total }, { times }) => ({
      idle: idle + times.idle,
      total: total + times.user + times.nice + times.sys + times.idle + times.irq,
    }),
    { idle: 0, total: 0 },
  );
  const [memory, swap] = await Promise.all([
    readMacMemoryPressure(),
    run("/usr/sbin/sysctl", ["-n", "vm.swapusage"], { timeout: 1000 }).catch(() => null),
  ]);
  const used = swap?.stdout.match(/\bused\s*=\s*(\d+(?:\.\d+)?)\s*([KMG])/);
  const factor = { K: 1 / 1024, M: 1, G: 1024 };
  return {
    cpu,
    memory,
    swapMiB: used ? Number(used[1]) * factor[used[2] as keyof typeof factor] : null,
  };
}

export const hostLoadFile = "host-load.json";
const hostSampleMaxAgeMs = 3500;

function readSharedLoad(path: string): HostLoad | undefined {
  try {
    const cached = JSON.parse(readFileSync(path, "utf8")) as { at: number; load: HostLoad };
    if (Date.now() - cached.at <= hostSampleMaxAgeMs) return cached.load;
  } catch {
    // The sample may not have been published yet.
  }
}

export class WorkLoadReader {
  private requested = false;
  private readonly requestFile: string | undefined;
  private readonly sampleFile: string | undefined;

  constructor(statusPath: string | undefined) {
    if (!statusPath) return;
    this.requestFile = statusPath.replace(/\.wait$/, ".load");
    this.sampleFile = join(dirname(dirname(statusPath)), hostLoadFile);
  }

  async read(signal: AbortSignal): Promise<HostLoad> {
    const local = await readHostLoad();
    if (!this.requestFile || !this.sampleFile || (local.memory !== null && local.swapMiB !== null))
      return local;
    let shared = readSharedLoad(this.sampleFile);
    if (!this.requested) {
      try {
        writeFileSync(this.requestFile, "", { mode: 0o600 });
      } catch {
        return local;
      }
      this.requested = true;
      // Sandboxed shells cannot read every sysctl. Give the daemon a chance to publish.
      for (let attempt = 0; !shared && attempt < 8; attempt++) {
        await delay(125, undefined, { signal });
        shared = readSharedLoad(this.sampleFile);
      }
    }
    return {
      ...local,
      memory: local.memory ?? shared?.memory ?? null,
      swapMiB: local.swapMiB ?? shared?.swapMiB ?? null,
    };
  }

  stop() {
    if (!this.requested || !this.requestFile) return;
    this.requested = false;
    try {
      rmSync(this.requestFile, { force: true });
    } catch {
      // The daemon removes requests after the worker exits.
    }
  }
}

export class WorkPressure {
  private memory: MacMemoryPressure | null = null;
  private swapRecovering = false;
  private swapStableSamples = 0;
  private previous: HostLoad | undefined;
  private cpuRecovering = false;

  check(now: HostLoad): WorkWaitReason | undefined {
    const before = this.previous;
    this.previous = now;
    this.memory = now.memory ?? this.memory;
    if (before && now.swapMiB !== null && before.swapMiB !== null) {
      const growth = now.swapMiB - before.swapMiB;
      if (growth >= 64) {
        this.swapRecovering = true;
        this.swapStableSamples = 0;
      } else if (this.swapRecovering && ++this.swapStableSamples >= 2) {
        this.swapRecovering = false;
      }
    }
    if (before && now.cpu.total > before.cpu.total) {
      const ratio = 1 - (now.cpu.idle - before.cpu.idle) / (now.cpu.total - before.cpu.total);
      this.cpuRecovering = ratio >= (this.cpuRecovering ? 0.72 : 0.8);
    }
    if (this.memory === "warning" || this.memory === "critical") return "memory";
    if (this.swapRecovering) return "swap";
    if (this.cpuRecovering) return "cpu";
    return undefined;
  }
}
