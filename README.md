<h1 align="center">xpm-agent</h1>

<p align="center"><b>PM2, but make it an API — one agent per server.</b></p>

<p align="center">
  <a href="https://github.com/marksxiety/xpm-agent/actions/workflows/tests.yml"><img src="https://github.com/marksxiety/xpm-agent/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/marksxiety/xpm-agent/actions/workflows/lint.yml"><img src="https://github.com/marksxiety/xpm-agent/actions/workflows/lint.yml/badge.svg" alt="Lint"></a>
  <a href="https://github.com/marksxiety/xpm-agent/actions/workflows/build.yml"><img src="https://github.com/marksxiety/xpm-agent/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="https://github.com/marksxiety/xpm-agent/tags"><img src="https://img.shields.io/github/v/tag/marksxiety/xpm-agent?label=release&sort=semver" alt="Release"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%20only-0078D6" alt="Platform: Windows only">
  <img src="https://img.shields.io/badge/Node.js-24%20LTS%20%7C%2022.18%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS or 22.18+">
  <img src="https://img.shields.io/badge/PM2-7.1.1-2B037A?logo=pm2&logoColor=white" alt="PM2 7.1.1">
</p>

A small [Node.js](https://nodejs.org/) + [Elysia](https://elysiajs.com/) service (running on Node through `@elysiajs/node`) that runs next to PM2 on each machine and exposes it over HTTP. Install one on every server and manage your whole fleet with plain HTTP requests, with no SSH sessions needed.

> **⚠️ Use at your own risk.** xpm-agent can launch arbitrary scripts on the
> machine it runs on, and it is provided as is, without warranty. Set
> `AUTH_TOKEN` and restrict network access before exposing it beyond
> localhost. See [SECURITY.md](./docs/SECURITY.md).

## Features

- **Full process lifecycle:** list, start, stop, restart, reload, delete
- **Logs:** tail `out`/`error` logs and flush them, with per-stream byte sizes (current + rotated)
- **Log rotation:** optional one-time `pm2-logrotate` module; the agent hides the module from its API
- **Live metrics:** per-process CPU, memory, and restarts, plus host stats and the total log-directory size/count
- **Prometheus metrics:** bundled `xpm-exporter` sidecar serving PM2 process plus whole-host CPU/memory metrics at `GET /metrics`, built and started by `npm run start`
- **Safe by default:** optional bearer-token auth and guardrails on what can be launched
- **Survives reboots:** `npm run start` registers with `pm2-windows-startup` and saves the process list
- **Interactive API docs:** served at `/swagger`

## How it works

> **PM2 does the real work.** This agent does not reimplement process management — it connects to PM2's daemon and relays your HTTP commands to it. PM2 handles daemonization, restarts, and persistence; the optional `pm2-logrotate` module handles log rotation; the agent just makes PM2 callable over HTTP.


```mermaid
flowchart LR
    Client -->|HTTP request| Guard
    subgraph Agent["xpm-agent"]
        Guard["1. Guard<br/>auth + payload checks"] --> Relay["2. Relay<br/>start / stop / restart / ..."]
        Answer["3. Answer<br/>normalized JSON, no env values"]
    end
    Relay --> PM2["PM2 daemon"]
    PM2 --> Procs["Your processes"]
    PM2 --> Answer
    Answer -->|JSON response| Client
```

## API

All PM2 routes are prefixed with `/pm2`. `GET /` is a public liveness banner (no auth). Interactive docs are served at `/swagger`. Full request/response details are in **[ROUTES.md](./docs/ROUTES.md)**.

| Route | Method | Purpose |
|---|---|---|
| `/` | GET | Public liveness banner with the agent's process id |
| `/pm2/health` | GET | Liveness check |
| `/pm2/list` | GET | All processes with live CPU/memory/restarts (`?overview=true`, `?logs=N`) |
| `/pm2/system` | GET | Host-level metrics (CPU usage/core count, memory, total log-directory size/count) |
| `/pm2/describe/:id` | GET | Details and code metrics for one process |
| `/pm2/start` | POST | Register and launch a new process |
| `/pm2/stop/:id` | POST | Stop, keeping it registered |
| `/pm2/restart/:id` | POST | Kill and relaunch |
| `/pm2/reload/:id` | POST | Graceful restart (fork mode falls back to restart) |
| `/pm2/delete/:id` | DELETE | Stop and remove permanently |
| `/pm2/logs/:id` | GET | Tail `out`/`error` logs (last N lines) with per-stream byte sizes |
| `/pm2/logs/:id` | DELETE | Truncate active and/or delete rotated logs (`?stream=all\|out\|err`, `?scope=active\|rotated\|all`) |
| `/pm2/flush/:id` | POST | Empty a process's log files |

> The optional `pm2-logrotate` module is hidden from the API: it is omitted from `/pm2/list`, and routes that target it return `404`.

## Security

`POST /pm2/start` launches an arbitrary script as the service account. Treat the agent as remote code execution by design and protect it like SSH access.

| Scenario | Recommendation |
|---|---|
| Localhost only | Auth is optional |
| Reachable beyond localhost | Set `AUTH_TOKEN` (requests must send `Authorization: Bearer <token>`) and add a firewall or reverse-proxy rule. CORS only restricts browsers, so the token is your real access control. |

**Guardrails on `/start`:** `cwd` must be absolute (and inside `APP_ROOTS` if set), children receive only the env you send, interpreter flags are allowlisted, the agent refuses to touch its own processes, and responses never include env values.

**Known limits:** any process running as the service account can read stored env (`pm2 jlist`, plaintext `dump.pm2`), and there is no built-in IP allowlist. Run the agent as a dedicated account and restrict `%USERPROFILE%\.pm2` ACLs.

Full threat model: **[SECURITY.md](./docs/SECURITY.md)**.

## Documentation

| Doc | Covers |
|---|---|
| [SETUP.md](./docs/SETUP.md) | Install, configure, and run under PM2 |
| [exporter/README.md](./exporter/README.md) | Prometheus exporter: metrics, status codes, and sample response |
| [ROUTES.md](./docs/ROUTES.md) | API reference, response envelopes, language recipes |
| [SECURITY.md](./docs/SECURITY.md) | Auth, enforcement, allowlists, known limits |
| [PM2_payload_reference.md](./docs/PM2_payload_reference.md) | Every field accepted by `POST /pm2/start` |

> **Windows only, for now.** Boot-time startup relies on `pm2-windows-startup`. Linux/macOS is not yet supported.