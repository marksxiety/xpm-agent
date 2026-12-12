import { DeleteLogsQuery, FlushParams, ListQuery, LogClearQuery, LogsParams, LogsQuery, ProcessIdParams, StartPayload } from "../schemas/process";
import { DescribeResponse, ProcessListResponse, ProcessLogsClearResponse, ProcessOverviewResponse } from "./schemas";

const routeMeta = {
  list: {
    query: ListQuery,
    detail: {
      summary: "List all PM2 processes",
      description:
        "Returns all PM2-managed processes with live CPU, memory, restart counts, and status. The optional `pm2-logrotate` module is excluded. Use this first to discover the `pm_id` values required by other routes.\n\nPass `?logs=N` (1–500) to also attach the trailing N lines of each process's `out` and `error` log files as a `logs` field on every item, along with a `logs.size` object holding the raw byte footprint of each stream (current file plus every rotated sibling). Omit it for a lightweight list without logs — there is no default line count.\n\nPass `?overview=true` to return an object with two keys: `overview` (host-level metrics: CPU utilization percentage over a fixed sampling window, memory usage, and the PM2 log-directory footprint under `logs`) and `processes` (the same process summaries). The overview uses the same cached host sample as GET /system and includes `cpu.windowMs` and `sampledAt`. The `logs` param, if provided, still applies to each process summary.",
      tags: ["Processes"],
      operationId: "listProcesses",
      responses: {
        200: {
          description: "`ProcessSummary[]` by default; an object with `overview` and `processes` keys when `?overview=true`.",
          content: {
            "application/json": {
              schema: { oneOf: [ProcessListResponse, ProcessOverviewResponse] },
              examples: {
                list: {
                  summary: "Plain process list (GET /pm2/list)",
                  value: {
                    success: true,
                    message: "PM2 process list retrieved successfully",
                    info: [{
                      pid: 30628,
                      pm_id: 0,
                      name: "example-app",
                      namespace: "example",
                      status: "online",
                      uptime: 1786687862669,
                      restarts: 3,
                      unstable_restarts: 0,
                      exec_mode: "fork_mode",
                      instances: 1,
                      interpreter: "C:\\Program Files\\nodejs\\node.exe",
                      cpu: 1.5,
                      memory: 9420800,
                      cwd: "C:\\Example\\Application",
                      ip_address: "192.168.1.10",
                      watch: false,
                      autorestart: true,
                    }],
                  },
                },
                overview: {
                  summary: "With overview=true (GET /pm2/list?overview=true)",
                  value: {
                    success: true,
                    message: "PM2 process list retrieved successfully",
                    info: {
                      overview: {
                        cpu: {
                          usagePercent: 12.5,
                          cores: 8,
                        },
                        memory: {
                          totalBytes: 17179869184,
                          freeBytes: 6012954214,
                          usedBytes: 11166914970,
                          percentUsed: 65,
                        },
                        logs: {
                          totalBytes: 48234496,
                          fileCount: 128,
                        },
                      },
                      processes: [{
                        pid: 30628,
                        pm_id: 0,
                        name: "example-app",
                        namespace: "example",
                        status: "online",
                        uptime: 1786687862669,
                        restarts: 3,
                        unstable_restarts: 0,
                        exec_mode: "fork_mode",
                        instances: 1,
                        interpreter: "C:\\Program Files\\nodejs\\node.exe",
                        cpu: 1.5,
                        memory: 9420800,
                        cwd: "C:\\Example\\Application",
                        ip_address: "192.168.1.10",
                        watch: false,
                        autorestart: true,
                      }],
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  describe: {
    params: ProcessIdParams,
    detail: {
      summary: "Get details of one process",
      description:
        "Fetches detailed info for a single process by its `pm_id`. Returns a single object (not an array) with three keys: `summary` (the same shape used across all routes), `describe` (snake_case process-table fields mirroring `pm2 describe`; non-conditional keys are `null` when PM2 reports no value, `autostart` is always present and reports the value requested at registration, and the registration settings — `entire_log_path`, `cron_restart`, `max_memory_restart`, `max_restarts`, `min_uptime`, `restart_delay`, `kill_timeout`, `ignore_watch`, `watch_delay`, `windowsHide` — are included only when configured, so an absent key means PM2 applied its built-in default), and `metrics` (raw `pm2_env.axm_monitor` code metrics; `{}` for non-Node/Bun interpreters). Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "describeProcess",
      responses: {
        200: {
          description: "A single object with `summary`, `describe`, and `metrics` keys.",
          content: {
            "application/json": {
              schema: DescribeResponse,
              examples: {
                describe: {
                  summary: "GET /pm2/describe/0",
                  value: {
                    success: true,
                    message: "PM2 process described successfully",
                    info: {
                      summary: {
                        pid: 30628,
                        pm_id: 0,
                        name: "xpm-agent",
                        namespace: "XPM",
                        status: "online",
                        uptime: 660000,
                        restarts: 0,
                        unstable_restarts: 0,
                        exec_mode: "fork_mode",
                        instances: 1,
                        interpreter: "bun",
                        cpu: 0.3,
                        memory: 51380224,
                        cwd: "C:\\Users\\<user>\\xpm-agent",
                        ip_address: "192.168.1.10",
                        watch: false,
                        autorestart: true,
                      },
                      describe: {
                        version: "1.2.0",
                        script_path: "C:\\Users\\<user>\\xpm-agent\\dist\\index.js",
                        script_args: null,
                        error_log_path: "C:\\Users\\<user>\\.pm2\\logs\\xpm-agent-error-0.log",
                        out_log_path: "C:\\Users\\<user>\\.pm2\\logs\\xpm-agent-out-0.log",
                        pid_path: "C:\\Users\\<user>\\.pm2\\pids\\xpm-agent-0.pid",
                        interpreter_args: null,
                        node_version: "1.0.0",
                        node_env: "production",
                        created_at: "2026-01-01T00:00:00.000Z",
                        autostart: true,
                        max_restarts: 5,
                        min_uptime: 1000,
                        restart_delay: 0,
                        kill_timeout: 1600,
                        windowsHide: true,
                      },
                      metrics: {
                        "Heap Size": { value: "3.92", unit: "MiB" },
                        "Heap Usage": { value: "100", unit: "%" },
                        "Used Heap Size": { value: "3.92", unit: "MiB" },
                        "Active requests": { value: "0", unit: "" },
                        "Active handles": { value: "0", unit: "" },
                        "Event Loop Latency": { value: "1.07", unit: "ms" },
                        "Event Loop Latency p95": { value: "1.98", unit: "ms" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  start: {
    body: StartPayload,
    detail: {
      summary: "Register a new process",
      description:
        "Registers a new process under PM2 and starts it immediately unless `autostart: false` is set. `name`, `script`, `cwd`, and `interpreter` are required; every other field is an optional PM2 option (plus the API-level `targetOs` and the agent-level `autostart`). Before dispatch the payload is sanitized: empty/whitespace `namespace` becomes 'default'; reserved PM2 keys and runtime loader options (`NODE_OPTIONS`, `BUN_OPTIONS`, `NODE_PATH`, `PYTHONSTARTUP`/`PYTHONPATH`, `PHPRC`, `PHP_INI_SCAN_DIR`, `LD_PRELOAD`) are rejected from `env` with 422, and the agent's own environment is never inherited, so only the explicit `env` pairs reach the child; `max_restarts: 0` becomes `autorestart: false`. `autostart: false` registers the process idle: it starts only on `POST /pm2/restart/:id` or at the next `cron_restart` tick, and PM2's own `autostart` flag stays truthy so those later launches work. `interpreter` must be an absolute path to the interpreter executable; path validation is OS-aware via `targetOs` - Windows drive-letter paths (e.g. `C:\\Program Files\\nodejs\\node.exe`) for `'win32'` (default), POSIX absolute paths (e.g. `/usr/bin/node`) for `'linux'`. Bare names like `'node'`/`'php'` are rejected (only `'none'` is accepted as a bare value); any other absolute executable path is accepted as-is, since the agent is runtime-agnostic and does not validate the language. After the shape checks, `cwd` must exist as a directory (skipped when `targetOs` differs from the host OS) - a missing `cwd` reports `field: 'cwd'`. Script handling is left to PM2: relative paths resolve against `cwd`, absolute paths (including an interpreter binary outside `cwd`) are accepted as-is, and a missing script surfaces as `400 SCRIPT_NOT_FOUND`. When an optional field is omitted, PM2 applies its own built-in default: `exec_mode` → 'fork', `instances` → 1, `autorestart` → true, `autostart` → true, `max_restarts` → 16, `min_uptime` → 1000ms, `restart_delay` → 0, `kill_timeout` → 1600ms, `watch` → false, `windowsHide` → false, `namespace` → 'default', `env` → {} (`max_memory_restart` and `increment_var` are unset). `min_uptime`, `restart_delay`, `kill_timeout` and `watch_delay` accept milliseconds or a duration string (`'10s'`, `'500ms'`, `'2m'`) and are normalized to milliseconds before `pm2.start` because PM2 does numeric math on them.\n\nThe body is validated twice:\n1. **Schema validation (422)** - wrong types / missing required fields, handled by the API's validation layer.\n2. **Configuration guide (422)** - cross-field checks that catch impossible or misleading combos before PM2 sees them. Returns the list of issues in `info` (see error example). Rules: `name` and `script` must be non-empty; `cwd` is required, must be absolute for the declared `targetOs`, must not contain `..` segments or be the agent's own directory, and must resolve inside `APP_ROOTS` when configured; `interpreter` must be an absolute executable path for the declared `targetOs` (`'none'` is the only bare value allowed); `instances` must be exactly 1; `min_uptime` must be milliseconds or a duration string; cluster mode is rejected - only `fork` is supported; `interpreter_args` are allowlisted by the server's configured interpreter flags (rejected entirely until the server configures them); `exec_mode` must be `'fork'`; `instances` must be `1`; `name`/`namespace` must match `^[A-Za-z0-9._-]{1,64}$`; `script` must resolve inside `cwd`; `increment_var` must be a valid env key present in `env`.\n\nLogs are always written with PM2's `time: true` - every log line is prefixed with a `[YYYY-MM-DD HH:mm:ss]` timestamp; any `time` value in the payload is ignored.\n\nThe response `info` is always an array - one `ProcessSummary` per launched instance (a parked `autostart: false` registration returns its stopped summary). A `name` already registered in PM2 is rejected with `409 PROCESS_NAME_CONFLICT` - PM2 matches by name across namespaces, so `/start` never silently restarts or overrides an existing process; the conflicting process's `pm_id` and `namespace` are returned in `info`.",
      tags: ["Processes"],
      operationId: "startProcess",
    },
  },
  stop: {
    params: ProcessIdParams,
    detail: {
      summary: "Stop a process",
      description:
        "Gracefully stops a running process. The process stays **registered** in PM2 (status 'stopped') and can be started again via restart. To remove it entirely, use DELETE /delete/:id. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "stopProcess",
    },
  },
  restart: {
    params: ProcessIdParams,
    detail: {
      summary: "Restart a process",
      description:
        "Kills and re-launches a process. Also works on stopped processes (acts as start). Use after code or environment changes. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "restartProcess",
    },
  },
  reload: {
    params: ProcessIdParams,
    detail: {
      summary: "Zero-downtime reload",
      description:
        "Reloads a process without downtime by restarting instances one at a time. Only meaningful for **cluster mode** processes with multiple instances; falls back to a normal restart in fork mode. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "reloadProcess",
    },
  },
  delete: {
    params: ProcessIdParams,
    query: DeleteLogsQuery,
    detail: {
      summary: "Delete a process permanently",
      description:
        "Stops the process **and removes it from PM2's registry entirely**. The `pm_id` is freed and may be recycled by PM2 for future processes. Unlike stop, this cannot be undone via restart.\n\nBy default the process's log files are left on disk (PM2 never removes them). Pass `?delete_logs=true` to also delete the `-out.log`/`-error.log` files from `~/.pm2/logs/`. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "deleteProcess",
    },
  },
  flush: {
    params: FlushParams,
    detail: {
      summary: "Flush (empty) log files",
      description:
        "Clears (empties) the log files for one process. Does not affect running state. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "flushLogs",
    },
  },
  logs: {
    params: LogsParams,
    query: LogsQuery,
    detail: {
      summary: "Get process logs",
      description:
        "Returns the trailing lines of a process's stdout (`out`) and stderr (`error`) log files, plus a `size` object with the raw byte footprint of each returned stream (current log file plus every rotated sibling produced by log rotation). `id` is the process's `pm_id`. `tail` caps the number of lines per stream (default 50, max 500). `type` selects the stream: `both` (default), `output`, or `error` — `size` follows the selection, so `output` returns only `size.out`. A log file that does not exist (or a stream the process does not write) returns an empty array and a size of `0`. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "getProcessLogs",
    },
  },
  clearLogs: {
    params: LogsParams,
    query: LogClearQuery,
    detail: {
      summary: "Clear a process's logs",
      description:
        "Truncates active log files in place and/or deletes historical rotated archives for one process. `id` is the process's `pm_id` (the agent's own process is refused with 409). `stream` selects `all` (default), `out`, or `err`; `scope` selects `active` (default — truncate the open file(s) to 0 bytes without unlinking), `rotated` (delete archive files matching the process/stream log stem), or `all` (both). Active files are never unlinked, so a running process keeps writing seamlessly. Missing files or directories are ignored (not an error). Invalid `stream`/`scope` values return 400 `INVALID_LOG_QUERY`; a filesystem failure returns 500 `LOG_IO_FAILED`. Returns 404 if the id does not exist or belongs to the hidden `pm2-logrotate` module.",
      tags: ["Processes"],
      operationId: "clearProcessLogs",
      responses: {
        200: {
          description: "Summary of truncated bytes and deleted archives.",
          content: {
            "application/json": {
              schema: ProcessLogsClearResponse,
              example: {
                success: true,
                message: "Process 3 logs cleared successfully",
                info: {
                  pm_id: 3,
                  name: "example-app",
                  stream: "all",
                  scope: "all",
                  truncated: { out: 12800000, error: 4096 },
                  deleted: {
                    out: { count: 3, bytesFreed: 900000 },
                    error: { count: 0, bytesFreed: 0 },
                  },
                  bytesFreed: 13704096,
                },
              },
            },
          },
        },
      },
    },
  },
};

export const getRouteMeta = <K extends keyof typeof routeMeta>(key: K) => routeMeta[key];
