import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { browserResourceBinary } from "../../browser-resource-binary.js";
import { inspectWork, tuneWork } from "./commands.js";
import { HeavyWorkEnvironment } from "./environment.js";
import { WorkPressure, type HostLoad } from "./pressure.js";

const resources: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of resources.splice(0).toReversed()) cleanup();
});

function fixture() {
  const path = mkdtempSync(join(tmpdir(), "paseo-heavy-fixtures-"));
  resources.push(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("classifies full suites and builds while preserving targeted and informational commands", () => {
  const cwd = fixture();
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      scripts: { test: "vitest run", build: "npm run next-build", "next-build": "next build" },
    }),
  );
  expect(inspectWork("npm", ["test"], cwd)).toEqual({ heavy: true, tune: "vitest" });
  expect(inspectWork("npm", ["test", "--", "editor.test.ts"], cwd).heavy).toBe(false);
  expect(inspectWork("npm", ["run", "build"], cwd).heavy).toBe(true);
  expect(inspectWork("npx", ["--yes", "vitest@4", "run", "--pool=forks"], cwd).heavy).toBe(true);
  expect(inspectWork("vitest", ["run", "--testNamePattern", "editor"], cwd).heavy).toBe(false);
  expect(inspectWork("xcrun", ["simctl", "list", "devices"], cwd).heavy).toBe(false);
  expect(inspectWork("xcrun", ["--sdk", "iphonesimulator", "xcodebuild", "test"], cwd).heavy).toBe(
    true,
  );
  expect(inspectWork("playwright", ["test", "editor.spec.ts"], cwd).heavy).toBe(true);
  expect(inspectWork("playwright", ["test", "--list"], cwd).heavy).toBe(false);
  expect(inspectWork("next", ["dev"], cwd).heavy).toBe(false);

  const xcode = inspectWork("xcodebuild", ["test"], cwd);
  expect(tuneWork("xcodebuild", ["test"], xcode, {}).args).toEqual(["test", "-jobs", "4"]);
  expect(tuneWork("xcodebuild", ["test", "-jobs", "3"], xcode, {}).args).toEqual([
    "test",
    "-jobs",
    "3",
  ]);
  const vitest = inspectWork("vitest", ["run"], cwd);
  expect(tuneWork("vitest", ["run"], vitest, {}).args).toEqual(["run", "--maxWorkers=2"]);
  expect(tuneWork("npm", ["test"], vitest, {}).env.VITEST_MAX_WORKERS).toBe("2");
  expect(
    tuneWork("npx", ["vitest", "--maxWorkers", "3"], vitest, {}).env.VITEST_MAX_WORKERS,
  ).toBeUndefined();
});

test("waits for memory, CPU and growing swap to recover before starting", () => {
  const gate = new WorkPressure();
  const load = (
    total: number,
    idle: number,
    swapMiB: number,
    memory: HostLoad["memory"] = "normal",
  ) => ({ cpu: { total, idle }, memory, swapMiB });
  expect(gate.check(load(100, 50, 450))).toBeUndefined();
  expect(gate.check(load(200, 55, 450))).toBe("cpu");
  expect(gate.check(load(300, 80, 450))).toBe("cpu");
  expect(gate.check(load(400, 140, 540, "critical"))).toBe("memory");
  expect(gate.check(load(500, 220, 540, null))).toBe("memory");
  expect(gate.check(load(600, 300, 620))).toBe("swap");
  expect(gate.check(load(700, 380, 620))).toBe("swap");
  expect(gate.check(load(800, 460, 620))).toBeUndefined();
});

const processIsAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test.skipIf(process.platform !== "darwin")(
  "shares one slot across installations, discards a canceled turn, cleans its detached child and resumes after an error",
  async () => {
    const root = fixture();
    const cwdA = join(root, "first");
    const cwdB = join(root, "second");
    mkdirSync(cwdA);
    mkdirSync(cwdB);
    const updates = vi.fn();
    const slot = join(root, "queue");
    let memory: HostLoad["memory"] = "warning";
    const hostLoad = async () => ({ cpu: { total: 0, idle: 0 }, memory, swapMiB: 500 });
    const a = new HeavyWorkEnvironment(updates, slot, hostLoad);
    const b = new HeavyWorkEnvironment(updates, slot, hostLoad);
    resources.push(
      () => a.stop(),
      () => b.stop(),
    );
    const helper = join(root, "process-helper");
    const builtHelper = browserResourceBinary();
    const helperSource = fileURLToPath(
      new URL("../../../../native/browser-resource/main.c", import.meta.url),
    );
    if (existsSync(builtHelper)) {
      execFileSync("/bin/cp", [builtHelper, helper]);
    } else {
      execFileSync("/usr/bin/xcrun", ["clang", "-O2", helperSource, "-lproc", "-o", helper]);
    }
    const preload = join(root, "quiet-host.cjs");
    writeFileSync(
      preload,
      `
      const os = require("node:os");
      const cp = require("node:child_process");
      let idle = 0;
      os.cpus = () => [{times: {idle: ++idle, nice: 0, sys: 0, user: 0, irq: 0}}];
      const execFile = cp.execFile;
      const custom = require("node:util").promisify.custom;
      const denied = new Error("sysctl hidden by the sandbox");
      const fake = (file, ...args) => {
        if (file !== "/usr/sbin/sysctl") return execFile(file, ...args);
        queueMicrotask(() => args.at(-1)(denied, ""));
      };
      fake[custom] = (file, args, options) => file === "/usr/sbin/sysctl"
        ? Promise.reject(denied)
        : execFile[custom](file, args, options);
      cp.execFile = fake;
      require("node:module").syncBuiltinESMExports();
    `,
    );
    const invoke = (environment: HeavyWorkEnvironment, id: string, cwd: string, source: string) => {
      const env = environment.forAgent(id);
      const child = spawn(
        join(env.PASEO_HEAVY_BIN!, "paseo-heavy"),
        ["--", process.execPath, "-e", source],
        {
          cwd,
          env: {
            ...process.env,
            ...env,
            PASEO_HEAVY_PROCESS_HELPER: helper,
            NODE_OPTIONS: `--require="${preload}"`,
          },
          stdio: "ignore",
        },
      );
      const done = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      resources.push(() => {
        child.kill("SIGTERM");
      });
      return { child, done };
    };
    const pidFile = join(cwdA, "worker-pid");
    const launchDetached = `
      const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        detached: true, stdio: "ignore"
      });
      child.unref();
      require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
      setInterval(() => {}, 1000);
    `;
    const first = invoke(a, "first-agent", cwdA, launchDetached);
    await vi.waitFor(() => expect(updates).toHaveBeenCalledWith("first-agent", "memory"), {
      timeout: 5000,
    });
    expect(existsSync(pidFile)).toBe(false);
    memory = "normal";
    const pid = await vi.waitFor(
      () => {
        const candidate = Number(readFileSync(pidFile, "utf8"));
        expect(Number.isSafeInteger(candidate) && candidate > 1).toBe(true);
        expect(processIsAlive(candidate)).toBe(true);
        return candidate;
      },
      { timeout: 12_000 },
    );
    resources.push(() => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* Already released. */
      }
    });
    const canceled = invoke(b, "canceled-agent", cwdB, "process.exit(41)");
    await vi.waitFor(() => expect(updates).toHaveBeenCalledWith("canceled-agent", "busy"));
    canceled.child.kill("SIGTERM");
    expect(await canceled.done).toBe(143);
    const next = invoke(b, "second-agent", cwdB, "process.exit(17)");
    await vi.waitFor(() => expect(updates).toHaveBeenCalledWith("second-agent", "busy"));
    first.child.kill("SIGKILL");
    expect(await first.done).toBeNull();
    expect(await next.done).toBe(17);
    await vi.waitFor(() => expect(processIsAlive(pid)).toBe(false));
    const resumed = invoke(b, "resumed-agent", cwdB, "process.exit(0)");
    expect(await resumed.done).toBe(0);
    expect(updates).toHaveBeenCalledWith("second-agent", undefined);
  },
  30_000,
);
