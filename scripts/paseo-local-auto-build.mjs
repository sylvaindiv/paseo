#!/usr/bin/env node

import { openDeliveryQueue, pendingDeliveries, updateDelivery } from "./local-delivery-queue.mjs";
import { digest } from "./local-build-cache.mjs";
import { assertReleaseInventory } from "./local-release-inventory.mjs";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = resolve(join(import.meta.dirname, ".."));
const label = "sh.paseo.local-auto-build";

function paths(env) {
  const state = resolve(
    env.PASEO_LOCAL_BUILDER_HOME ??
      join(homedir(), "Library/Application Support/Paseo Local Builder"),
  );
  const launchAgents = resolve(
    env.PASEO_LOCAL_BUILDER_LAUNCH_AGENTS_DIR ?? join(homedir(), "Library/LaunchAgents"),
  );
  return {
    state,
    checkout: join(state, "checkout"),
    lock: join(state, "build.lock"),
    marker: join(state, "last-successful-commit"),
    activeMarker: join(state, "last-active-commit"),
    desktopStatus:
      env.PASEO_LOCAL_DESKTOP_STATUS ??
      join(homedir(), "Library/Application Support/Paseo Local/local-release-status.json"),
    workflowActivationMarker: join(state, "last-successful-workflow-activation-commit"),
    workflowReleases: join(state, "workflow-releases"),
    paseoHome: resolve(env.PASEO_LOCAL_BUILDER_PASEO_HOME ?? join(homedir(), ".paseo")),
    launchAgents,
    plist: join(launchAgents, `${label}.plist`),
    log: resolve(
      env.PASEO_LOCAL_BUILDER_LOG ?? join(homedir(), "Library/Logs/Paseo Local Builder.log"),
    ),
  };
}

function execute(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: options.env,
    cwd: options.cwd,
  });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim();
    throw new Error(`${command} ${args.join(" ")} failed: ${detail}`);
  }
  return result.stdout.trim();
}

function executeStreaming(command, args, options) {
  const result = spawnSync(command, args, { ...options, stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit ${result.status}`);
  }
}

function log(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${message}\n`);
}

function timedStep(step, action) {
  const started = performance.now();
  try {
    return action();
  } finally {
    log(`${step}: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }
}

function writeMarker(marker, commit) {
  const temporaryMarker = `${marker}.${process.pid}.tmp`;
  writeFileSync(temporaryMarker, `${commit}\n`);
  renameSync(temporaryMarker, marker);
}

function workflowSource(env) {
  const { paseoHome, workflowReleases } = paths(env);
  const configPath = join(paseoHome, "config.json");
  if (!existsSync(configPath)) return null;
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const plugin = config.plugins?.["paseo-workflow"];
  if (!plugin || config.pluginsEnabled !== true || plugin.enabled === false) return null;

  const source = join(paseoHome, "plugins/paseo-workflow-local");
  if (
    plugin.source !== "directory" ||
    typeof plugin.path !== "string" ||
    resolve(plugin.path) !== source
  ) {
    throw new Error(`paseo-workflow is configured outside the expected source: ${plugin.path}`);
  }
  return { source, backup: `${source}.before-workflow-releases`, workflowReleases };
}

function installWorkflowProtocol(checkout, snapshot, commit, env) {
  const scope = join(snapshot, "node_modules/@getpaseo");
  const destination = join(scope, "protocol");
  if (existsSync(destination)) return;

  const { ModuleKind, ScriptTarget, transpileModule } = createRequire(import.meta.url)(
    "typescript",
  );
  mkdirSync(scope, { recursive: true });
  const temporary = mkdtempSync(join(scope, ".protocol."));
  try {
    const exports = {};
    for (const name of ["agent-labels", "plan-handoff"]) {
      const source = execute("git", ["show", `${commit}:packages/protocol/src/${name}.ts`], {
        cwd: checkout,
        env,
      });
      const entry = `./${name}.mjs`;
      const { outputText } = transpileModule(source, {
        compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 },
      });
      writeFileSync(join(temporary, entry), outputText);
      exports[`./${name}`] = entry;
    }
    writeFileSync(join(temporary, "package.json"), JSON.stringify({ exports }));
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function workflowSnapshot(checkout, releases, commit, env) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error(`Invalid successful build commit: ${commit}`);
  execute("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: checkout, env });
  mkdirSync(releases, { recursive: true });
  const snapshot = join(releases, commit);
  if (!existsSync(snapshot)) {
    const temporary = mkdtempSync(join(releases, `.${commit}.`));
    try {
      const archive = spawnSync(
        "git",
        ["archive", "--format=tar", commit, "plugins/paseo-workflow"],
        {
          cwd: checkout,
          env,
        },
      );
      if (archive.status !== 0) {
        throw new Error(
          `git archive ${commit} failed: ${(archive.stderr || "").toString().trim()}`,
        );
      }
      const extracted = spawnSync("tar", ["-xf", "-", "-C", temporary, "--strip-components=2"], {
        input: archive.stdout,
        encoding: "utf8",
        env,
      });
      if (extracted.status !== 0) {
        throw new Error(`tar extraction failed: ${(extracted.stderr || "").trim()}`);
      }
      if (!existsSync(join(temporary, "paseo-plugin.json"))) {
        throw new Error(`Commit ${commit} has no plugins/paseo-workflow plugin manifest`);
      }
      installWorkflowProtocol(checkout, temporary, commit, env);
      renameSync(temporary, snapshot);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  const info = lstatSync(snapshot);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    !existsSync(join(snapshot, "paseo-plugin.json"))
  ) {
    throw new Error(`Invalid workflow snapshot: ${snapshot}`);
  }
  // Earlier snapshots contain only the plugin archive.
  installWorkflowProtocol(checkout, snapshot, commit, env);
  return snapshot;
}

function currentWorkflowTarget(source, releases) {
  if (!existsSync(source) && !lstatSync(source, { throwIfNoEntry: false })) return null;
  const info = lstatSync(source);
  if (!info.isSymbolicLink()) return null;
  const target = resolve(dirname(source), readlinkSync(source));
  const fromReleases = relative(releases, target);
  if (fromReleases === "" || fromReleases.startsWith("..") || fromReleases.includes("/")) {
    throw new Error(`Unexpected paseo-workflow symlink: ${source} -> ${target}`);
  }
  if (!lstatSync(target, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Workflow snapshot target is missing: ${target}`);
  }
  return target;
}

function pointWorkflowSource(source, backup, releases, snapshot, previousTarget) {
  if (!existsSync(source) && !lstatSync(source, { throwIfNoEntry: false }) && existsSync(backup)) {
    renameSync(backup, source);
  }
  const info = lstatSync(source, { throwIfNoEntry: false });
  if (!info) throw new Error(`Configured workflow source is missing: ${source}`);

  if (!info.isSymbolicLink()) {
    if (!info.isDirectory())
      throw new Error(`Configured workflow source is not a directory: ${source}`);
    if (existsSync(backup)) throw new Error(`Workflow backup already exists: ${backup}`);
    renameSync(source, backup);
  }

  const temporaryLink = `${source}.${process.pid}.tmp`;
  try {
    symlinkSync(snapshot, temporaryLink, "dir");
    renameSync(temporaryLink, source);
  } catch (error) {
    rmSync(temporaryLink, { force: true });
    if (!info.isSymbolicLink() && existsSync(backup) && !existsSync(source))
      renameSync(backup, source);
    throw error;
  }

  return () => {
    if (previousTarget) {
      const rollbackLink = `${source}.${process.pid}.rollback`;
      symlinkSync(previousTarget, rollbackLink, "dir");
      renameSync(rollbackLink, source);
    } else {
      rmSync(source, { force: true });
      if (existsSync(backup)) renameSync(backup, source);
    }
  };
}

function daemonStatus(checkout, paseoHome, env) {
  const cliArgs = ["run", "--silent", "cli", "--"];
  return JSON.parse(
    execute("npm", [...cliArgs, "daemon", "status", "--home", paseoHome, "--json"], {
      cwd: checkout,
      env,
    }),
  );
}

function reloadWorkflow(checkout, env) {
  const cliArgs = ["run", "--silent", "cli", "--"];
  const item = JSON.parse(
    execute(
      "npm",
      [...cliArgs, "plugin", "reload", "paseo-workflow", "--host", "127.0.0.1:6767", "--json"],
      { cwd: checkout, env },
    ),
  );
  if (item.status !== "running") {
    throw new Error(
      `paseo-workflow reload did not reach running status: ${item.status ?? "unknown"}`,
    );
  }
}

function syncWorkflowCommit(env, commit, currentDaemon = null) {
  const { checkout, paseoHome, workflowActivationMarker } = paths(env);
  const configured = workflowSource(env);
  if (!configured) {
    log("paseo-workflow is absent or disabled; skipping sync");
    return 0;
  }

  const snapshot = workflowSnapshot(checkout, configured.workflowReleases, commit, env);
  const currentTarget = currentWorkflowTarget(configured.source, configured.workflowReleases);
  const activatedCommit = existsSync(workflowActivationMarker)
    ? readFileSync(workflowActivationMarker, "utf8").trim()
    : "";
  if (activatedCommit && !/^[a-f0-9]{40}$/.test(activatedCommit)) {
    throw new Error(`Invalid workflow activation commit: ${activatedCommit}`);
  }
  const alreadyActivated = activatedCommit === commit && currentTarget === snapshot;
  if (alreadyActivated) return 0;

  let previousTarget = currentTarget;
  if (activatedCommit) previousTarget = join(configured.workflowReleases, activatedCommit);
  else if (existsSync(configured.backup)) previousTarget = null;
  if (previousTarget && !lstatSync(previousTarget, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Previously activated workflow snapshot is missing: ${previousTarget}`);
  }
  let reloadAttempted = false;
  let restore = null;
  try {
    const daemon = currentDaemon ?? daemonStatus(checkout, paseoHome, env);
    if (daemon.localDaemon !== "running") {
      log(`Published paseo-workflow ${commit}; activation pending because the daemon is stopped`);
      return 0;
    }
    restore = pointWorkflowSource(
      configured.source,
      configured.backup,
      configured.workflowReleases,
      snapshot,
      previousTarget,
    );
    reloadAttempted = true;
    reloadWorkflow(checkout, env);
    writeMarker(workflowActivationMarker, commit);
    log(`Activated paseo-workflow ${commit}`);
    return 0;
  } catch (error) {
    if (restore) {
      try {
        restore();
      } catch (restoreError) {
        throw new Error(
          `Workflow sync failed: ${error.message}; restoring the previous source failed: ${restoreError.message}`,
          { cause: restoreError },
        );
      }
    }
    if (reloadAttempted) {
      try {
        reloadWorkflow(checkout, env);
      } catch (reloadError) {
        throw new Error(
          `Workflow sync failed: ${error.message}; previous source was restored but its reload failed: ${reloadError.message}`,
          { cause: reloadError },
        );
      }
    }
    throw error;
  }
}

function syncWorkflowLocked(env) {
  const { marker } = paths(env);
  if (!existsSync(marker)) throw new Error("No successful Paseo Local build is recorded yet");
  return syncWorkflowCommit(env, readFileSync(marker, "utf8").trim());
}

function xml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function launchctl(env, args, allowMissing = false) {
  const command = env.PASEO_LOCAL_BUILDER_LAUNCHCTL ?? "/bin/launchctl";
  const result = spawnSync(command, args, { encoding: "utf8", env });
  const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim();
  if (
    result.status !== 0 &&
    !(allowMissing && result.status === 3 && /No such process/i.test(detail))
  ) {
    throw new Error(`${command} ${args.join(" ")} failed: ${detail}`);
  }
  return result;
}

function launchDomain() {
  return `gui/${process.getuid()}`;
}

function syncCheckout(checkout, env) {
  if (!existsSync(join(checkout, ".git"))) {
    throw new Error(`Dedicated checkout is missing: ${checkout}. Run the install command first.`);
  }
  if (execute("git", ["branch", "--show-current"], { cwd: checkout, env }) !== "main") {
    throw new Error("Dedicated checkout is not on main");
  }
  if (execute("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: checkout, env })) {
    throw new Error("Dedicated checkout has tracked changes");
  }

  execute("git", ["fetch", "origin", "refs/heads/main:refs/remotes/origin/main"], {
    cwd: checkout,
    env,
  });
  const remoteCommit = execute("git", ["rev-parse", "origin/main"], {
    cwd: checkout,
    env,
  });
  execute("git", ["merge", "--ff-only", "origin/main"], { cwd: checkout, env });
  const commit = execute("git", ["rev-parse", "HEAD"], { cwd: checkout, env });
  if (commit !== remoteCommit) {
    throw new Error("Dedicated checkout does not exactly match origin/main");
  }
  return commit;
}

function plistContents({ checkout, log: logPath, state }, env) {
  const values = [process.execPath, join(checkout, "scripts/paseo-local-auto-build.mjs"), "run"];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${values.map((value) => `    <string>${xml(value)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(checkout)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(env.PATH ?? "")}</string>
    <key>PASEO_LOCAL_BUILDER_HOME</key>
    <string>${xml(state)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>300</integer>
  <key>StandardOutPath</key>
  <string>${xml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logPath)}</string>
</dict>
</plist>
`;
}

function installLocked(env) {
  const builderPaths = paths(env);
  mkdirSync(builderPaths.state, { recursive: true });
  mkdirSync(builderPaths.launchAgents, { recursive: true });
  mkdirSync(resolve(join(builderPaths.log, "..")), { recursive: true });

  const source = resolve(env.PASEO_LOCAL_BUILDER_SOURCE ?? repositoryRoot);
  const repositoryUrl = execute("git", ["remote", "get-url", "origin"], { cwd: source, env });
  let createdCheckout = false;
  if (!existsSync(join(builderPaths.checkout, ".git"))) {
    execute(
      "git",
      ["clone", "--branch", "main", "--single-branch", repositoryUrl, builderPaths.checkout],
      { env },
    );
    createdCheckout = true;
  } else {
    const branch = execute("git", ["branch", "--show-current"], {
      cwd: builderPaths.checkout,
      env,
    });
    const existingUrl = execute("git", ["remote", "get-url", "origin"], {
      cwd: builderPaths.checkout,
      env,
    });
    if (branch !== "main" || existingUrl !== repositoryUrl) {
      throw new Error("Existing dedicated checkout does not match origin/main");
    }
  }

  syncCheckout(builderPaths.checkout, env);

  if (!existsSync(join(builderPaths.checkout, "scripts/paseo-local-auto-build.mjs"))) {
    if (createdCheckout) rmSync(builderPaths.checkout, { recursive: true, force: true });
    throw new Error("origin/main does not contain scripts/paseo-local-auto-build.mjs");
  }

  const sourcesPath = join(builderPaths.state, "source-repositories.json");
  const previous = existsSync(sourcesPath)
    ? JSON.parse(readFileSync(sourcesPath, "utf8"))
    : { repositories: [] };
  const primary = execute("git", ["worktree", "list", "--porcelain"], { cwd: source, env })
    .split("\n")[0]
    .slice(9);
  if (resolve(primary) === resolve(builderPaths.checkout) && previous.repositories.length === 0)
    throw new Error("Declare the development repository with PASEO_LOCAL_BUILDER_SOURCE first");
  const repositories = [...new Set([...previous.repositories, primary])];
  writeFileSync(`${sourcesPath}.tmp`, JSON.stringify({ repositories }, null, 2) + "\n");
  renameSync(`${sourcesPath}.tmp`, sourcesPath);

  const domain = launchDomain();
  launchctl(env, ["bootout", `${domain}/${label}`], true);
  const temporaryPlist = `${builderPaths.plist}.${process.pid}.tmp`;
  writeFileSync(temporaryPlist, plistContents(builderPaths, env));
  renameSync(temporaryPlist, builderPaths.plist);
  launchctl(env, ["bootstrap", domain, builderPaths.plist]);
  log(`Installed ${builderPaths.plist}`);
  return 0;
}

function uninstall(env) {
  const builderPaths = paths(env);
  launchctl(env, ["bootout", `${launchDomain()}/${label}`], true);
  rmSync(builderPaths.plist, { force: true });
  log(`Uninstalled ${builderPaths.plist}`);
  return 0;
}

function verifyLaunchd(env) {
  const verifyRoot = resolve(env.PASEO_LOCAL_BUILDER_VERIFY_DIR ?? tmpdir());
  mkdirSync(verifyRoot, { recursive: true });
  const verifyDirectory = mkdtempSync(join(verifyRoot, "paseo-local-launchd-verification-"));
  const verifyLabel = `${label}.verify.${process.pid}`;
  const completed = join(verifyDirectory, "completed");
  const plist = join(verifyDirectory, `${verifyLabel}.plist`);
  const output = join(verifyDirectory, "launchd.log");
  const domain = launchDomain();
  const verifyEnv = { ...env, PASEO_LOCAL_BUILDER_PROBE_PATH: completed };

  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${verifyLabel}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(process.execPath)}</string>
    <string>${xml(scriptPath)}</string>
    <string>probe</string>
    <string>${xml(completed)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(output)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(output)}</string>
</dict>
</plist>
`,
  );

  try {
    launchctl(verifyEnv, ["bootout", `${domain}/${verifyLabel}`], true);
    launchctl(verifyEnv, ["bootstrap", domain, plist]);
    for (let attempt = 0; attempt < 100 && !existsSync(completed); attempt += 1) {
      spawnSync("/bin/sleep", ["0.05"]);
    }
    if (!existsSync(completed) || readFileSync(completed, "utf8") !== "ok\n") {
      const diagnostic = existsSync(output) ? readFileSync(output, "utf8").trim() : "no output";
      throw new Error(`LaunchAgent verification timed out: ${diagnostic}`);
    }
    launchctl(verifyEnv, ["print", `${domain}/${verifyLabel}`]);
    log("LaunchAgent verification succeeded");
    return 0;
  } finally {
    launchctl(verifyEnv, ["bootout", `${domain}/${verifyLabel}`], true);
    rmSync(verifyDirectory, { recursive: true, force: true });
  }
}

function installDependencies(checkout, env, force) {
  const marker = join(checkout, "node_modules/.paseo-local-install");
  const metadata = join(checkout, "node_modules/.package-lock.json");
  const lockfile = join(checkout, "package-lock.json");
  const input = existsSync(lockfile)
    ? execute(
        "git",
        ["ls-files", "-s", "--", "**/package.json", "package.json", "package-lock.json", ".npmrc"],
        { cwd: checkout, env },
      )
    : null;
  const npm = (env.PATH ?? "")
    .split(":")
    .map((entry) => join(entry, "npm"))
    .find((entry) => existsSync(entry));
  const configFiles = [
    env.npm_config_userconfig ?? env.NPM_CONFIG_USERCONFIG ?? join(homedir(), ".npmrc"),
    env.npm_config_globalconfig ??
      env.NPM_CONFIG_GLOBALCONFIG ??
      resolve(dirname(process.execPath), "../etc/npmrc"),
    npm && resolve(dirname(realpathSync(npm)), "../package.json"),
  ];
  const key =
    input &&
    digest(
      JSON.stringify([
        input,
        process.execPath,
        process.version,
        process.arch,
        configFiles.map((file) => (file && existsSync(file) ? digest(readFileSync(file)) : null)),
        Object.entries(env)
          .filter(([name]) => /^(npm_config_|node_|arch$|path$|cc$|cxx$)/i.test(name))
          .sort(),
      ]),
    );
  const installedKey = () =>
    key && existsSync(metadata) && digest(key + digest(readFileSync(metadata)));
  const current = installedKey();
  if (!force && current && existsSync(marker) && readFileSync(marker, "utf8").trim() === current) {
    log("Dependencies: cached");
    return true;
  }
  rmSync(marker, { force: true });
  const start = performance.now();
  executeStreaming("npm", ["ci"], {
    cwd: checkout,
    env: { ...env, OPENUI_TELEMETRY_DISABLED: "1" },
  });
  const installed = installedKey();
  if (installed) writeMarker(marker, installed);
  log(`Dependencies: ${((performance.now() - start) / 1000).toFixed(1)} s`);
  return false;
}

function isCleanIntegrationMerge(git, commit) {
  const parents = git("show", "-s", "--format=%P", commit).split(" ");
  if (parents.length !== 2) return false;
  try {
    const mergedTree = git("merge-tree", "--write-tree", "--no-messages", ...parents);
    return mergedTree === git("rev-parse", `${commit}^{tree}`);
  } catch {
    return false;
  }
}

function publishApproved(env) {
  const { state, checkout } = paths(env);
  const queue = openDeliveryQueue(state);
  const pending = pendingDeliveries(queue);
  if (!pending.length) return queue;
  try {
    const { repositories } = JSON.parse(
      readFileSync(join(state, "source-repositories.json"), "utf8"),
    );
    const [root] = repositories;
    const git = (...args) => execute("git", args, { cwd: root, env });
    if (
      git("remote", "get-url", "origin") !==
      execute("git", ["remote", "get-url", "origin"], { cwd: checkout, env })
    ) {
      throw new Error("Delivery source and builder must use the same origin");
    }
    git("fetch", "origin", "refs/heads/main:refs/remotes/origin/main");
    git("merge-base", "--is-ancestor", "origin/main", "refs/heads/main");
    const approved = new Set(pending.flatMap((entry) => entry.commits));
    const unpublished = git("rev-list", "origin/main..refs/heads/main").split("\n").filter(Boolean);
    if (
      unpublished.some((commit) => !approved.has(commit) && !isCleanIntegrationMerge(git, commit))
    ) {
      throw new Error("Des modifications sur main attendent une validation.");
    }
    const candidate = git("rev-parse", "refs/heads/main");
    for (const commit of approved) git("merge-base", "--is-ancestor", commit, candidate);
    assertReleaseInventory({ root, commit: candidate, state });
    if (unpublished.length) git("push", "origin", `${candidate}:refs/heads/main`);
    for (const entry of pending) {
      if (entry.release !== candidate) delete entry.restartNoticeAt;
      if (entry.status !== "En livraison" || entry.release !== candidate) {
        Object.assign(entry, { status: "En livraison", release: candidate, reason: null });
      }
    }
  } catch (error) {
    for (const entry of pending) {
      Object.assign(entry, {
        status: "En attente",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    log("Approved delivery is waiting for complete sources");
  }
  queue.save();
  return queue;
}

function hasActiveDesktop(file, commit) {
  try {
    const { verified, phase, active, installed, pid } = JSON.parse(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return verified === true && phase === "current" && active === commit && installed === commit;
  } catch {
    return false;
  }
}

function finishApproved(queue, env, commit) {
  const pending = pendingDeliveries(queue).filter(
    (entry) => entry.status === "En livraison" && entry.release === commit,
  );
  if (!pending.length) return;
  const { checkout, paseoHome, desktopStatus } = paths(env);
  if (!hasActiveDesktop(desktopStatus, commit)) return;
  const daemon = daemonStatus(checkout, paseoHome, env);
  if (daemon.connectedDaemon === "reachable" && daemon.daemonBuildCommit === commit) {
    for (const entry of pending) Object.assign(entry, { status: "Livré", reason: null });
    queue.save();
    return;
  }
  if (!pending.every((entry) => entry.restartNoticeAt)) {
    execute(
      "/usr/bin/osascript",
      [
        "-e",
        'display notification "Le redémarrage prévu peut interrompre les agents." with title "Mise à jour Paseo Local"',
      ],
      { env },
    );
    for (const entry of pending) entry.restartNoticeAt = Date.now();
    queue.save();
    return;
  }
  if (pending.some((entry) => entry.reason === "Version du daemon à vérifier")) return;
  if (pending.some((entry) => Date.now() - entry.restartNoticeAt < 60_000)) return;
  if (daemon.localDaemon !== "running" || daemon.desktopManaged !== true) {
    log("Waiting for the managed Local daemon before activation");
    return;
  }
  executeStreaming(
    "npm",
    ["run", "--silent", "cli", "--", "daemon", "restart", "--home", paseoHome, "--json"],
    { cwd: checkout, env },
  );
  const restarted = daemonStatus(checkout, paseoHome, env);
  if (restarted.connectedDaemon === "reachable" && restarted.daemonBuildCommit === commit) {
    for (const entry of pending) Object.assign(entry, { status: "Livré", reason: null });
    queue.save();
  } else {
    // Surface the mismatch and avoid interrupting running agents repeatedly.
    for (const entry of pending) entry.reason = "Version du daemon à vérifier";
    queue.save();
  }
}

function runLocked(env) {
  const { checkout, marker } = paths(env);
  const queue = timedStep("Approved delivery queue", () => publishApproved(env));
  const commit = timedStep("Source sync", () => syncCheckout(checkout, env));
  timedStep("Source audit", () =>
    assertReleaseInventory({ root: checkout, commit, state: paths(env).state }),
  );
  const successfulCommit = existsSync(marker) ? readFileSync(marker, "utf8").trim() : "";
  const force = env.PASEO_LOCAL_FORCE_REBUILD === "1";
  if (force || successfulCommit !== commit) {
    log(`Building ${commit}`);
    const reusedDependencies = installDependencies(checkout, env, force);
    try {
      executeStreaming("npm", ["run", "build"], { cwd: checkout, env });
    } catch (error) {
      if (!reusedDependencies) throw error;
      // The registry lock prevents a retry from sharing the working tree with a build.
      assertReleaseInventory({ root: checkout, commit, state: paths(env).state });
      log("Retrying with fresh dependencies and build outputs");
      installDependencies(checkout, env, true);
      executeStreaming("npm", ["run", "build"], {
        cwd: checkout,
        env: { ...env, PASEO_LOCAL_FORCE_REBUILD: "1" },
      });
    }
    writeMarker(marker, commit);
    log(`Built ${commit}`);
  } else {
    log(`Already built ${commit}`);
  }

  // Installation does not authorize interrupting agents. The desktop activates its UI at idle.
  const { activeMarker, desktopStatus } = paths(env);
  let active = false;
  try {
    const status = JSON.parse(readFileSync(desktopStatus, "utf8"));
    if (status.verified && status.active === commit && Number.isInteger(status.pid)) {
      process.kill(status.pid, 0);
      active = true;
    }
  } catch {
    /* Closed or unverified desktop: installation is still pending activation. */
  }
  if (active) {
    writeMarker(activeMarker, commit);
    log(`Active ${commit}`);
  } else {
    log(`Installed ${commit}; waiting for desktop activation confirmation`);
  }
  const workflow = timedStep("Workflow plugin activation", () =>
    syncWorkflowCommit(env, commit, null),
  );
  timedStep("Delivery activation", () => finishApproved(queue, env, commit));
  return workflow;
}

function withLock(command, env, busyExitCode, args = []) {
  const { state, lock } = paths(env);
  mkdirSync(state, { recursive: true });
  const result = spawnSync(
    "/usr/bin/lockf",
    ["-k", "-s", "-t", "0", lock, process.execPath, scriptPath, command, ...args],
    { env, stdio: "inherit" },
  );
  if (result.status === 75) {
    log("Another builder operation is already running");
    return busyExitCode;
  }
  return result.status ?? 1;
}

function run(env) {
  return withLock("run-locked", env, 0);
}

function syncWorkflow(env) {
  return withLock("sync-workflow-locked", env, 1);
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const [command, argument] = argv;
  if (command === "delivery") return withLock("delivery-locked", env, 1, argv.slice(1));
  if (command === "delivery-locked") {
    const queue = openDeliveryQueue(paths(env).state);
    if (argument === "status") console.log(JSON.stringify(queue.entries, null, 2));
    else updateDelivery(queue, argv.slice(1));
    return 0;
  }
  if (command === "run") return run(env);
  if (command === "run-locked") return runLocked(env);
  if (command === "sync-workflow") return syncWorkflow(env);
  if (command === "sync-workflow-locked") return syncWorkflowLocked(env);
  if (command === "install") return withLock("install-locked", env, 1);
  if (command === "install-locked") return installLocked(env);
  if (command === "uninstall") return uninstall(env);
  if (command === "verify-launchd") return verifyLaunchd(env);
  if (command === "probe" && argument) {
    mkdirSync(dirname(argument), { recursive: true });
    writeFileSync(argument, "ok\n");
    return 0;
  }
  throw new Error(`Unknown command: ${command ?? ""}`);
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
