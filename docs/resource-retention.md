# Resource retention

Retention applies per workspace. Desktop mounts at most three workspace views and releases hidden
views after five minutes. Native keeps one. Layout, drafts, attachments and scroll anchors keep
their existing persistent owners. [Timeline sync](timeline-sync.md#resume-behavior) owns conversation
release and catch-up; [agent lifecycle](agent-lifecycle.md) owns runtime safety. Browser guest
expiration and its test harness are described in [browser capture](browser-capture-harness.md).

## Local samples

Every thirty seconds the daemon writes `$PASEO_HOME/logs/resource-retention.ndjson`. It records
estimated process RSS by agent and for the daemon, shared runtimes and unassigned descendants. A
shared process enters the total once. On macOS the browser guard also supplies verified ownership
for detached browsers. Each entry includes the highest daemon-side sample since startup, its time
and the largest tool processes on that sample. The diagnostics sheet reads the latest cached sample.

The desktop records interface memory and its sampled peak separately in `resource-retention.ndjson`
under Electron's user-data directory. Its sample includes mounted workspaces and browser guests.
Closing the window ends its sampling. Each journal has two segments of at most five MiB each.
`.1` is the previous segment. Slow samples are skipped rather than queued.

## Heavy builds and tests on macOS

New Paseo Codex, Claude, Pi and ACP sessions get command shims. The shims share one OS-backed slot
per macOS account across projects and daemons. Full test suites, Playwright tests, recognized
builds and simulator setup wait for that slot. Reads, edits, conversations and targeted
Vitest, Jest and pytest runs use their normal launch paths. Recognized Xcode builds default
to four jobs and full Vitest suites to two workers. Explicit job or worker settings take
precedence. New jobs also wait under high CPU load, memory warning or critical pressure,
or rising swap. A threshold of 80% CPU holds admission until it drops below 72%. A swap
increase of 64 MiB between samples holds admission until two samples stabilize. Current
swap occupancy alone is insufficient to delay a job. These checks do not change provider
launch pressure or the 15-minute inactivity rules.

A queued conversation shows why it is waiting. The daemon supplies memory and swap readings on demand when the shell sandbox hides them.
The command also prints the reason to
its output when the provider sandbox prevents the live update. The slot lasts until the
worker exits and its owned descendants are cleaned up. A process marker and kernel
identity checks cover detached children that inherit the marker. Existing servers,
browsers and simulator devices are neither adopted nor stopped. Run related browser tests
together and use the project's normal server reuse in that batch. The regular agent-browser
guard still handles named browser sessions.

Use `paseo-heavy -- <command>` for custom scripts and programmatic test runs the shims
cannot recognize. For an owned iOS device, run
`paseo-heavy simulator <source-UDID> -- <command>` and use `{simulator}` as a
destination placeholder or read `PASEO_SIMULATOR_UDID` in the command. One queued command
can run the whole batch. Paseo clones the source and deletes only its clone. Direct
`simctl boot` is queued for recognized shells, but gives Paseo no ownership of the device.

Paseo asks managed Codex tools to use non-login shells so the injected PATH survives.
The daemon has already loaded the user's login environment. Codex applies this setting to
the managed session without editing the user's Codex configuration.

The daemon cannot intercept arbitrary tool calls after handing execution to a provider.
Absolute executables, direct Node or Python API use, project scripts the classifier cannot
resolve, preserved or reset PATHs, and providers running outside the managed environment
can run independently. The shared OpenCode runtime does not get a per-agent shell. Processes
started from the Finder, Terminal or another IDE stay outside
the queue. Detached processes that change their environment or are created by an external
service require that tool's cleanup. The browser guard's existing ownership remains separate.

## Codex sessions

Codex 0.171.0 and later must affirm an idle thread, no background terminals, no active goal and
no other loaded thread before Paseo releases the runtime. Pending work, a reader on any client,
an active workspace terminal or an incomplete response retains it. **Put to sleep** in host diagnostics skips the inactivity
delay and uses the same proof and durable save. It requires workspace write access.

On macOS, a memory warning lets one agent start immediately and starts waiting agents one
at a time while the warning persists. Critical pressure queues launches in order and checks
once a second. The first waiting launch can start as soon as a reading reports warning or normal
pressure. Paseo checks pressure before each launch. An unavailable reading keeps a confirmed
critical state in effect until a new reading clears it.

Warning and critical pressure trigger the same safe inactivity check without the 15-minute delay.
A connected creation client resubmits waiting creation receipts after a daemon restart.

Paseo gives Codex a dedicated, named agent-browser session. Browse on demand and use the integrated
browser for an existing Paseo page. On turn completion, Paseo closes the dedicated session only
when Codex confirms it has no remaining work. The macOS guard retains ownership evidence for
orphaned browser processes.

Use the REA CLI on demand. Set `PASEO_CODEX_CHROME_DEVTOOLS=1` or `PASEO_CODEX_REA_MCP=1` in a
Codex provider profile to use the corresponding configured MCP server on launch. Paseo applies
its defaults at launch and when opening a thread, so the global Codex configuration and running sessions are preserved.

Samples contain
process RSS for the daemon and descendants, Node memory, resident runtime counts, cumulative releases
and counts by retention reason. `provider-unverified` means no provider proof is available, including
a refused or timed-out check. A retained runtime is expected in that case.

The desktop preload reports mounted workspace views and browser guest counts. The main process writes
`resource-retention.ndjson` under Electron's user-data directory with those counts, guest release totals,
retention reasons and Electron process memory. Closing the window ends its sampling. Each journal has
two segments of at most five MiB each; `.1` is the previous segment. Slow samples are skipped rather
than queued. Sampling errors leave the retention safety rules intact.

Samples contain no conversation content, command arguments or heap dumps. RSS can remain above its
initial value after resource release because allocators and Chromium keep shared caches. Compare
resident counts over repeated cycles as well as memory; a one-off RSS reading does not explain an OOM.
