import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { ApiResponse, ProcessSummary } from "../../types";
import {
  cleanupCanary,
  configureIsolatedPm2,
  launchIsolatedDaemon,
  waitForDaemon,
  type CanaryContext,
} from "./helpers/canary";

const require = createRequire(import.meta.url);
const integrationDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(integrationDir, "../../..");
const distServerPath = path.join(repoRoot, "dist", "server.mjs");
const shimSourcePath = path.join(integrationDir, "helpers", "pm2-pipe-shim.cjs");

const NAME_PREFIX = "xpm-dist-parked";
const SENTINEL_PREFIX = "xpm-dist-sentinel";

interface AgentResponse<T> {
  status: number;
  body: ApiResponse<T>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => reject(new Error("could not allocate a free port")));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function readPidFile(filePath: string): Promise<string | undefined> {
  try {
    return (await fs.readFile(filePath, "utf8")).trim();
  } catch {
    return undefined;
  }
}

function killChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      try {
        process.kill(child.pid ?? 0, "SIGKILL");
      } catch {
        // Already gone.
      }
      resolve();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

async function waitForHealth(port: number, child: ChildProcess, diagnostics: () => string): Promise<void> {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`agent exited before becoming healthy (code ${child.exitCode})\n${diagnostics()}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/pm2/health`);
      if (response.status === 200) return;
    } catch {
      // Agent still starting.
    }
    await sleep(200);
  }
  throw new Error(`timed out waiting for /pm2/health on port ${port}\n${diagnostics()}`);
}

async function request<T>(
  port: number,
  method: string,
  route: string,
  body?: unknown,
): Promise<AgentResponse<T>> {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as ApiResponse<T> };
}

async function listProcesses(port: number): Promise<ProcessSummary[]> {
  const response = await request<ProcessSummary[]>(port, "GET", "/pm2/list");
  expect(response.status).toBe(200);
  expect(response.body.success).toBe(true);
  return response.body.info ?? [];
}

async function waitForStatus(
  port: number,
  name: string,
  expected: "online" | "stopped",
  timeoutMs = 15000,
): Promise<ProcessSummary> {
  const deadline = Date.now() + timeoutMs;
  let last: ProcessSummary | undefined;
  while (Date.now() < deadline) {
    const processes = await listProcesses(port);
    last = processes.find((process) => process.name === name);
    if (last?.status === expected) return last;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${name} to become ${expected} (last: ${JSON.stringify(last)})`);
}

function promisifyCallback<T>(
  operation: (callback: (error: Error | null, result?: T) => void) => void,
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    operation((error, result) => (error ? reject(error) : resolve(result)));
  });
}

interface Pm2Process {
  name?: string;
  pid?: number;
  pm2_env?: { status?: string };
}

interface Pm2Client {
  connect(callback: (error: Error | null) => void): void;
  start(
    options: Record<string, unknown>,
    callback: (error: Error | null, result?: unknown) => void,
  ): void;
  list(callback: (error: Error | null, list?: Pm2Process[]) => void): void;
}

async function getPm2Client(): Promise<Pm2Client> {
  const module = (await import("pm2")) as unknown as { default: Pm2Client };
  return module.default;
}

async function waitForPm2ProcessOnline(
  pm2: Pm2Client,
  name: string,
  timeoutMs = 15000,
): Promise<Pm2Process> {
  const deadline = Date.now() + timeoutMs;
  let last: Pm2Process | undefined;
  while (Date.now() < deadline) {
    const list = (await promisifyCallback<Pm2Process[]>((callback) => pm2.list(callback))) ?? [];
    last = list.find((process) => process.name === name);
    const status = last?.pm2_env?.status;
    if (last && status === "online" && typeof last.pid === "number" && last.pid > 0) return last;
    await sleep(200);
  }
  throw new Error(`timed out waiting for sentinel ${name} to come online (last: ${JSON.stringify(last)})`);
}

describe("dist/server.mjs parked start against an isolated PM2 daemon", () => {
  expect(existsSync(distServerPath), `missing ${distServerPath}; run npm run build:agent first`).toBe(true);

  const runId = `dist-${process.pid}-${Date.now()}`;
  const parkedName = `${NAME_PREFIX}-${runId}`;
  const sentinelName = `${SENTINEL_PREFIX}-${runId}`;
  const namespace = "xpm-dist";
  const parkedMarkerPath = path.join(os.tmpdir(), `${parkedName}.marker`);
  const sentinelMarkerPath = path.join(os.tmpdir(), `${sentinelName}.sentinel`);
  const liveDaemonPidFile = path.join(os.homedir(), ".pm2", "pm2.pid");

  let context: CanaryContext;
  let daemonPid: number | undefined;
  let agentChild: ChildProcess | undefined;
  let agentOutput = "";
  let runDir = "";
  let shimPath = "";
  let probeFile = "";
  let liveDaemonPidBefore: string | undefined;
  let port = 0;

  beforeAll(async () => {
    liveDaemonPidBefore = await readPidFile(liveDaemonPidFile);
    expect(existsSync(shimSourcePath), `missing ${shimSourcePath}`).toBe(true);
    context = configureIsolatedPm2("dist");
    // A space in the run directory proves NODE_OPTIONS quoting survives Windows paths with spaces.
    runDir = path.join(os.tmpdir(), `xpm dist run ${runId}`);
    await fs.mkdir(runDir, { recursive: true });
    await fs.mkdir(context.appDir, { recursive: true });
    shimPath = path.join(runDir, "pm2-pipe-shim.cjs");
    probeFile = path.join(runDir, "shim-probe.txt");
    await fs.copyFile(shimSourcePath, shimPath);
    port = await getFreePort();
  });

  afterAll(async () => {
    if (agentChild) await killChild(agentChild);
    await cleanupCanary(context, daemonPid);
    if (runDir) await fs.rm(runDir, { recursive: true, force: true });
    await fs.rm(parkedMarkerPath, { force: true });
    await fs.rm(sentinelMarkerPath, { force: true });
    const liveDaemonPidAfter = await readPidFile(liveDaemonPidFile);
    expect(liveDaemonPidAfter).toBe(liveDaemonPidBefore);
  });

  test("registers parked, restarts, stops and deletes through the built bundle", async () => {
    daemonPid = launchIsolatedDaemon(context);
    await waitForDaemon(context);
    const recordedDaemonPid = await readPidFile(path.join(context.homeDir, "pm2.pid"));
    expect(recordedDaemonPid).toBe(String(daemonPid));

    const pm2 = await getPm2Client();
    await promisifyCallback<void>((callback) => pm2.connect((error) => callback(error ?? null)));
    await fs.writeFile(path.join(context.appDir, "sentinel.js"), "setInterval(() => {}, 1000);\n", "utf8");
    await fs.writeFile(
      path.join(context.appDir, "marker.js"),
      `require("node:fs").appendFileSync(${JSON.stringify(parkedMarkerPath)}, "ran\\n");\nsetInterval(() => {}, 1000);\n`,
      "utf8",
    );
    await promisifyCallback<unknown>((callback) =>
      pm2.start(
        {
          name: sentinelName,
          namespace,
          cwd: context.appDir,
          script: "sentinel.js",
          interpreter: process.execPath,
          exec_mode: "fork",
          autorestart: true,
          windowsHide: true,
        },
        (error, result) => callback(error ?? null, result),
      ),
    );
    const sentinel = await waitForPm2ProcessOnline(pm2, sentinelName);
    expect(typeof sentinel.pid).toBe("number");
    expect(sentinel.pid).toBeGreaterThan(0);
    await fs.writeFile(sentinelMarkerPath, "sentinel-started\n", "utf8");

    const pm2PathsPath = require.resolve("pm2/paths.js");
    const shimForNodeOptions = shimPath.replaceAll("\\", "/");
    const childEnv: NodeJS.ProcessEnv = { ...process.env };
    for (const key of [
      "AUTH_TOKEN",
      "CORS_ORIGIN",
      "INTERPRETER_FLAGS",
      "NODE_ENV",
      "SERVER_PORT",
      "APP_ROOTS",
      "INTERPRETER_ROOTS",
    ]) {
      delete childEnv[key];
    }
    childEnv.PM2_HOME = context.homeDir;
    childEnv.SERVER_PORT = String(port);
    childEnv.APP_ROOTS = context.appDir;
    childEnv.INTERPRETER_ROOTS = path.dirname(process.execPath);
    childEnv.XPM_ISOLATE_PM2 = "1";
    childEnv.XPM_PM2_PATHS_PATH = pm2PathsPath;
    childEnv.XPM_SHIM_PROBE = probeFile;
    childEnv.XPM_SHIM_STRICT = "1";
    childEnv.NODE_OPTIONS = `--require "${shimForNodeOptions}"`;

    // Prove the quoted path loads the shim in a child Node process before relying on it.
    const probeChild = spawnSync(process.execPath, ["-e", "process.exit(0)"], {
      cwd: runDir,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    expect(probeChild.status, probeChild.stderr?.toString()).toBe(0);
    expect(readFileSync(probeFile, "utf8")).toContain(String(probeChild.pid));

    const agent = spawn(process.execPath, [distServerPath], {
      cwd: runDir,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    agentChild = agent;
    agent.stdout?.on("data", (chunk: Buffer) => {
      agentOutput += chunk.toString();
    });
    agent.stderr?.on("data", (chunk: Buffer) => {
      agentOutput += chunk.toString();
    });
    const diagnostics = () => `agent output:\n${agentOutput}`;
    await waitForHealth(port, agent, diagnostics);
    expect(readFileSync(probeFile, "utf8")).toContain(String(agent.pid));

    // The sentinel must be visible through the agent before any POST proves
    // the agent and the test are talking to the same isolated daemon.
    const initialList = await listProcesses(port);
    const visibleSentinel = initialList.find((process) => process.name === sentinelName);
    expect(visibleSentinel, "sentinel missing from agent /pm2/list").toBeDefined();
    expect(visibleSentinel?.pid).toBe(sentinel.pid);
    expect(initialList).toHaveLength(1);

    const startResponse = await request<ProcessSummary[]>(port, "POST", "/pm2/start", {
      name: parkedName,
      namespace,
      targetOs: process.platform === "win32" ? "win32" : "linux",
      cwd: context.appDir,
      script: "marker.js",
      interpreter: process.execPath,
      autostart: false,
      exec_mode: "fork",
      instances: 1,
      autorestart: false,
    });
    expect(startResponse.status, JSON.stringify(startResponse.body)).toBe(200);
    expect(startResponse.body.success).toBe(true);

    const afterRegister = await listProcesses(port);
    expect(afterRegister).toHaveLength(2);
    expect(afterRegister.map((process) => process.name).sort()).toEqual([parkedName, sentinelName].sort());
    const parkedSummary = afterRegister.find((process) => process.name === parkedName);
    expect(parkedSummary).toBeDefined();
    expect(parkedSummary?.status).toBe("stopped");
    expect(parkedSummary?.pid).toBe(0);
    expect(parkedSummary?.uptime).toBe(0);
    expect(parkedSummary?.restarts).toBe(0);
    expect(existsSync(parkedMarkerPath)).toBe(false);
    await sleep(1000);
    expect(existsSync(parkedMarkerPath)).toBe(false);
    expect(existsSync(sentinelMarkerPath)).toBe(true);

    const pmId = parkedSummary?.pm_id;
    expect(typeof pmId).toBe("number");
    const describeResponse = await request<{ describe?: { autostart?: boolean; script_path?: string | null } }>(
      port,
      "GET",
      `/pm2/describe/${pmId}`,
    );
    expect(describeResponse.status).toBe(200);
    expect(describeResponse.body.info?.describe?.autostart).toBe(false);
    expect(describeResponse.body.info?.describe?.script_path?.replaceAll("\\", "/")).toMatch(/\/marker\.js$/);

    const restartResponse = await request<ProcessSummary[]>(port, "POST", `/pm2/restart/${pmId}`);
    expect(restartResponse.status, JSON.stringify(restartResponse.body)).toBe(200);
    const online = await waitForStatus(port, parkedName, "online");
    expect(online.pid).toBeGreaterThan(0);
    await sleep(200);
    expect(existsSync(parkedMarkerPath)).toBe(true);
    expect(readFileSync(parkedMarkerPath, "utf8")).toBe("ran\n");

    const stopResponse = await request<ProcessSummary[]>(port, "POST", `/pm2/stop/${pmId}`);
    expect(stopResponse.status, JSON.stringify(stopResponse.body)).toBe(200);
    const stopped = await waitForStatus(port, parkedName, "stopped");
    expect(stopped.pid).toBe(0);
    await sleep(300);
    expect(readFileSync(parkedMarkerPath, "utf8")).toBe("ran\n");

    const restartAgainResponse = await request<ProcessSummary[]>(port, "POST", `/pm2/restart/${pmId}`);
    expect(restartAgainResponse.status, JSON.stringify(restartAgainResponse.body)).toBe(200);
    await waitForStatus(port, parkedName, "online");
    await sleep(200);
    expect(readFileSync(parkedMarkerPath, "utf8")).toBe("ran\nran\n");

    const deleteResponse = await request<ProcessSummary[]>(port, "DELETE", `/pm2/delete/${pmId}?delete_logs=true`);
    expect(deleteResponse.status, JSON.stringify(deleteResponse.body)).toBe(200);
    const afterDelete = await listProcesses(port);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]?.name).toBe(sentinelName);
    expect(afterDelete[0]?.pid).toBe(sentinel.pid);
    expect(afterDelete[0]?.status).toBe("online");

    const missingResponse = await request<null>(port, "GET", `/pm2/describe/${pmId}`);
    expect(missingResponse.status).toBe(404);
    expect(missingResponse.body.code).toBe("PROCESS_NOT_FOUND");

    expect(await readPidFile(path.join(context.homeDir, "pm2.pid"))).toBe(String(daemonPid));
  });
});
