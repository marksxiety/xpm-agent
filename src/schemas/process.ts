import { t } from "elysia";

export const ProcessIdParams = t.Object({ id: t.Number({ description: "pm_id of the process (see GET /list)" }) });

export const FlushParams = t.Object({ id: t.Number({ description: "pm_id of the process (see GET /list)" }) });

export const LogsParams = t.Object({ id: t.Number({ description: "pm_id of the process (see GET /list)" }) });

export const LogsQuery = t.Object({
  tail: t.Optional(t.Integer({
    description: "Number of trailing log lines to return (default 50, max 500)",
    minimum: 1,
    maximum: 500,
    examples: [50],
  })),
  type: t.Optional(t.Union(
    [t.Literal("both"), t.Literal("output"), t.Literal("error")],
    { description: "Which log stream(s) to return (default: both)" },
  )),
});

export const LogClearQuery = t.Object({
  stream: t.Optional(t.String({
    description:
      "Target output stream: 'all' (default), 'out', or 'err'. Any other value returns 400 `INVALID_LOG_QUERY`.",
    examples: ["all", "out", "err"],
  })),
  scope: t.Optional(t.String({
    description:
      "What to clear: 'active' truncates the open log file(s) to 0 bytes in place (default), 'rotated' deletes historical archive files, 'all' does both. Any other value returns 400 `INVALID_LOG_QUERY`.",
    examples: ["active", "rotated", "all"],
  })),
});

export const ListQuery = t.Object({
  logs: t.Optional(t.Integer({
    description:
      "Number of trailing log lines to attach to each process summary (last N lines of both the `out` and `error` streams). Omit for a list without logs (no default line count). Max 500.",
    minimum: 1,
    maximum: 500,
    examples: [10],
  })),
  overview: t.Optional(t.Boolean({
    description:
      "When `true`, returns an `overview` object with host-level metrics (CPU utilization percentage and memory) alongside the `processes` array. The `logs` param (if provided) still applies to each process summary.",
    examples: [true],
  })),
});

export const DeleteLogsQuery = t.Object({
  delete_logs: t.Optional(t.Boolean({
    description:
      "Also delete the process's log files (<base>-out.log and <base>-error.log) from ~/.pm2/logs/. Defaults to false — PM2 does not remove log files on delete.",
    examples: [true],
  })),
});

/**
 * Flat passthrough schema for POST /pm2/start.
 *
 * The payload mirrors pm2's own `StartOptions` (see node_modules/pm2/types/index.d.ts).
 * This API applies NOTHING: every field is passed to pm2 verbatim. The `default`
 * values below are pm2's own runtime defaults — pm2 applies them when the field
 * is omitted (the one exception is `targetOs`, an API-level default used for
 * interpreter path validation). Descriptions state the provenance for each default.
 *
 * Fields are grouped: identity → invocation → execution → restart behavior →
 * Windows → environment → watching → scheduling.
 */
export const StartPayload = t.Object({
  name: t.String({
    description: "Process name shown in `pm2 list`. Used in log file names and lifecycle commands. Required. `pm2-logrotate` is reserved for the PM2 log-rotation module and is rejected.",
    pattern: "^[A-Za-z0-9._-]{1,64}$",
    examples: ["client", "server", "worker"],
  }),
  targetOs: t.Optional(t.Union([t.Literal("win32"), t.Literal("linux")], {
    description:
      "OS of the target server this process will run on. Determines interpreter path validation rules (Windows drive-letter paths vs POSIX absolute paths). Defaults to 'win32'.",
    examples: ["win32", "linux"],
    default: "win32",
  })),
  namespace: t.Optional(t.String({
    description:
      "PM2 namespace for the process. Empty or whitespace-only values fall back to `'default'`. Grouping label only — a `name` already registered in PM2 (in any namespace) is rejected with `409`.",
    examples: ["example", "default"],
    default: "default",
  })),
  cwd: t.String({
    description:
      "Working directory the process is launched from. Required and must be an **absolute** path for the declared `targetOs` — relative paths, paths containing `..` segments, and the agent's own directory are rejected with `422` because PM2 would otherwise resolve them against the agent's directory, not the target app root.",
    examples: ["C:\\apps\\my-service", "/srv/apps/my-service"],
  }),
  script: t.String({
    description:
      "Path to the script to run. Relative paths are resolved against `cwd`; absolute paths are accepted as-is and may live outside `cwd` (e.g. an interpreter binary such as `C:\\php\\php.exe`). Examples: a Node entry file (`.output/server/index.mjs`), an artisan binary (`artisan`), a PHP file, or a compiled binary.",
    examples: ["C:\\apps\\my-service\\index.js", ".output/server/index.mjs", "artisan", "C:\\php\\php.exe"],
  }),
  args: t.Optional(t.Union([t.String(), t.Array(t.String())], {
    description:
      "Arguments passed to the script itself. Examples: `-S 127.0.0.1:8080 server.php` (PHP built-in server), `--port 3000`, or `schedule:work` (artisan subcommand). No pm2 default.",
    examples: ["-S 127.0.0.1:8080 server.php", "--port 3000", ["--port", "3000"]],
  })),
  interpreter: t.String({
    description:
      "Absolute path to the interpreter executable used to launch `script`. Required. Use `'none'` when `script` is itself an executable/binary. Bare names like `'node'`/`'php'` are rejected — only `'none'` is accepted as a bare value.",
    examples: ["C:\\Program Files\\nodejs\\node.exe", "C:\\php\\php.exe", "C:\\Python312\\python.exe", "none"],
  }),
  interpreter_args: t.Optional(t.Union([t.String(), t.Array(t.String())], {
    description:
      "Arguments passed to the interpreter process (e.g. Node/V8 flags like `--max-old-space-size=512` or `--env-file=.env`). Only supported for interpreters that accept extra args (Node/Bun and Python); rejected for PHP, Go, and `'none'`. No pm2 default.",
    examples: ["--env-file=.env", ["--env-file=.env", "--max-old-space-size=512"]],
  })),
  exec_mode: t.Optional(t.Literal("fork", {
    description:
      "Execution mode. Only `'fork'` is accepted: PM2's cluster mode forks workers from the daemon and would leak the agent's environment into them, so `'cluster'` is rejected with `422`.",
    examples: ["fork"],
    default: "fork",
  })),
  instances: t.Optional(t.Literal(1, {
    description:
      "Number of process instances. Only `1` is accepted — cluster mode is disabled, so `'max'` and any other count are rejected with `422`. Defaults to `1`.",
    examples: [1],
    default: 1,
  })),
  autorestart: t.Optional(t.Boolean({
    description:
      "Restart the process automatically when it crashes. Defaults to `true` (pm2 built-in). Set `false` for one-shot jobs (e.g. `schedule:work`). Independent of `autostart`, which controls whether the process is spawned at registration.",
    examples: [true, false],
    default: true,
  })),
  autostart: t.Optional(t.Boolean({
    description:
      "Start the process at registration. Defaults to `true`. Set `false` to register it in the **stopped** state: it then starts only via `POST /pm2/restart/:id` or at the next `cron_restart` tick. Independent of `autorestart`. The requested value is reported by `GET /pm2/describe/:id` as `describe.autostart`.",
    examples: [true, false],
    default: true,
  })),
  max_restarts: t.Optional(t.Number({
    description:
      "Consecutive unstable-restart limit — an unstable restart is a crash within `min_uptime` (default 1s) of launch. At the limit PM2 marks the process `errored` and stops restarting it. Defaults to `16` (pm2 built-in). `0` is normalized to `autorestart: false` (PM2's zero-limit check would otherwise mark the app errored on its first exit, including a manual stop).",
    examples: [10, 16],
    default: 16,
  })),
  min_uptime: t.Optional(t.Union([t.Number(), t.String()], {
    description:
      "Time the app must stay up before its start counts as stable (resetting the unstable-restart counter). A number is milliseconds; strings accept durations like `'10s'`, `'500ms'`, `'2m'`, `'1h'`, or a bare number string. Defaults to `1000` (pm2 built-in). The agent normalizes strings to milliseconds before `pm2.start` because PM2 does numeric math on this value — a raw string would silently disable unstable-restart counting.",
    examples: ["10s", 10000],
  })),
  restart_delay: t.Optional(t.Union([t.Number(), t.String()], {
    description:
      "Delay before restarting a crashed app, so rapid crash loops don't spike CPU. A number is milliseconds; strings accept durations like `'10s'`, `'500ms'`, `'2m'` and are normalized to milliseconds. No pm2 default (restarts immediately).",
    examples: [4000, "10s"],
  })),
  max_memory_restart: t.Optional(t.Union([t.String(), t.Number()], {
    description:
      "Restart the app when its memory usage exceeds this threshold. A number is bytes; strings accept K/M/G units (`'500M'`, `'1G'`). No pm2 default.",
    examples: ["500M", "1G"],
  })),
  increment_var: t.Optional(t.String({
    description:
      "Environment variable auto-incremented per forked instance (e.g. `PORT` with `env.PORT` set assigns 8000, 8001, … so ports don't collide). No pm2 default.",
    examples: ["PORT"],
  })),
  kill_timeout: t.Optional(t.Union([t.Number(), t.String()], {
    description:
      "Time PM2 waits after sending the stop signal for the app to exit gracefully before force-killing it. A number is milliseconds; duration strings like `'5s'` are normalized to milliseconds. Defaults to `1600` (pm2 built-in).",
    examples: [5000, "5s"],
  })),
  windowsHide: t.Optional(t.Boolean({
    description:
      "Hide the process console window on Windows. Defaults to `true` so a console window is not spawned per process on Windows hosts.",
    examples: [true, false],
    default: true,
  })),
  env: t.Optional(t.Record(t.String(), t.String(), {
    description:
      "Environment variables injected into the spawned process. Only these explicit pairs are applied — the agent's own environment is not inherited at all, so the child runs with exactly this object (plus PM2's own runtime metadata like `pm_id`/`NODE_APP_INSTANCE`). Reserved PM2 keys (`pm_id`, `name`, `namespace`, `exec_mode`, `NODE_APP_INSTANCE`, `pm_*`, `PM2_*`, `axm_*`, …) are stripped from this object; the canonical `namespace` is added back automatically. Defaults to `{}`.",
    examples: [{ NODE_ENV: "production", PORT: "3000" }],
    default: {},
  })),
  watch: t.Optional(t.Union([t.Boolean(), t.Array(t.String())], {
    description:
      "Restart on file changes. `true` watches the whole tree; a string array watches only those paths. Defaults to `false` (pm2 built-in).",
    examples: [false, true, ["src", "app"]],
    default: false,
  })),
  ignore_watch: t.Optional(t.Array(t.String(), {
    description:
      "Paths/glob patterns excluded from `watch`. No pm2 default. Recommended: `['node_modules', 'logs', '*.log']` when `watch` is enabled — otherwise pm2 restarts on its own log writes.",
    examples: [["node_modules", "logs", "*.log"]],
  })),
  watch_delay: t.Optional(t.Union([t.Number(), t.String()], {
    description:
      "Delay before restarting a watched process after a file change. A number is milliseconds; duration strings like `'1s'` are normalized to milliseconds. PM2 has no default — restarts fire immediately on change.",
    examples: [1000, "1s"],
  })),
  cron_restart: t.Optional(t.String({
    description:
      "Cron expression that restarts the process on the given schedule, e.g. `'*/5 * * * *'`. Independent of `autorestart` and `autostart`: with `autostart: false` the process is registered idle and first runs at the next tick; with `autostart: true` it runs immediately and then at every tick. No pm2 default.",
    examples: ["*/5 * * * *"],
  })),
}, {
  additionalProperties: false,
  examples: [{
    name: "example-app",
    namespace: "example",
    targetOs: "win32",
    cwd: "C:\\Example\\Application",
    script: ".output/server/index.mjs",
    args: ["--port", "3000"],
    interpreter: "C:\\Program Files\\nodejs\\node.exe",
    interpreter_args: ["--env-file=.env"],
    exec_mode: "fork",
    instances: 1,
    autorestart: true,
    autostart: true,
    max_restarts: 10,
    windowsHide: true,
    watch: false,
  }],
});
