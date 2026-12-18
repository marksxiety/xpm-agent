import { describe, expect, vi, test } from "vitest";
import type { ProcessDescription } from "pm2";
import type { ApiResponse, ProcessDescriptionDetails } from "../../types";

const state = vi.hoisted(() => ({
    described: [] as ProcessDescription[],
    describeError: null as Error | null,
    connectError: null as Error | null,
}));

vi.mock("pm2", () => ({
    default: {
        connect(cb: (err?: Error | null) => void) { cb(state.connectError); },
        disconnect() { },
        describe(_id: number, cb: (err?: Error | null, procs?: ProcessDescription[]) => void) {
            cb(state.describeError, state.described);
        },
    },
}));

const { processController } = await import("../../controller/process.controller");
const { pm2Connection } = await import("../../pm2/client");
const { createApp } = await import("../../index");

function resetState() {
    state.described = [];
    state.describeError = null;
    state.connectError = null;
    pm2Connection.reset();
}

async function getDescribe(processId: number | string): Promise<{ status: number; body: ApiResponse }> {
    const response = await createApp().handle(
        new Request(`http://localhost/pm2/describe/${processId}`, { method: "GET" }),
    );
    return { status: response.status, body: (await response.json()) as ApiResponse };
}

describe("pm2 describe service", () => {
    test("returns a summary/describe/metrics object on success", async () => {
        resetState();
        state.described = [{
            pid: 12345,
            pm_id: 3,
            name: "my-app",
            monit: { cpu: 1.5, memory: 9420800 },
            pm2_env: {
                status: "online",
                pm_uptime: Date.now() - 60000,
                restart_time: 1,
                unstable_restarts: 0,
                exec_mode: "fork",
                exec_interpreter: "bun",
                pm_cwd: "C:\\Apps\\my-app",
                namespace: "XPM",
                watch: false,
                autorestart: true,
                version: "1.2.3",
                pm_exec_path: "C:\\Apps\\my-app\\dist\\index.js",
                pm_out_log_path: "C:\\logs\\my-app-out.log",
                pm_err_log_path: "C:\\logs\\my-app-error.log",
                pm_pid_path: "C:\\pids\\my-app.pid",
                node_args: ["--env-file=.env"],
                node_version: "26.3.0",
                env: { NODE_ENV: "production" },
                created_at: 1758246546651,
                max_restarts: 5,
                min_uptime: 1000,
                kill_timeout: 1600,
                windowsHide: true,
                axm_monitor: { "Heap Size": { value: "3.92", unit: "MiB" } },
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(3);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process described successfully");
        const info = response.info as ProcessDescriptionDetails;
        expect(Array.isArray(info)).toBe(false);
        expect(info.summary.name).toBe("my-app");
        expect(info.describe.version).toBe("1.2.3");
        expect(info.describe.script_path).toBe("C:\\Apps\\my-app\\dist\\index.js");
        expect(info.describe.interpreter_args).toEqual(["--env-file=.env"]);
        expect(info.describe.node_version).toBe("26.3.0");
        expect(info.describe.node_env).toBe("production");
        expect(info.describe.created_at).toBe(new Date(1758246546651).toISOString());
        expect(info.describe.autostart).toBe(true);
        expect(info.describe.max_restarts).toBe(5);
        expect(info.describe.min_uptime).toBe(1000);
        expect(info.describe.kill_timeout).toBe(1600);
        expect(info.describe.windowsHide).toBe(true);
        expect(info.metrics).toEqual({ "Heap Size": { value: "3.92", unit: "MiB" } });
    });

    test("returns null for absent describe fields and empty metrics for non-Node processes", async () => {
        resetState();
        state.described = [{ pm_id: 5, name: "py-app", pm2_env: { status: "online", exec_interpreter: "python" } as ProcessDescription["pm2_env"] }];

        const response = await processController.describeProcess(5);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.node_version).toBeNull();
        expect(info.describe.node_env).toBeNull();
        expect(info.describe.interpreter_args).toBeNull();
        expect(info.describe.script_args).toBeNull();
        expect(info.describe.script_path).toBeNull();
        expect(info.describe.created_at).toBeNull();
        expect(info.describe.autostart).toBe(true);
        expect(info.metrics).toEqual({});
        expect(info.describe.entire_log_path).toBeUndefined();
        expect(info.describe.cron_restart).toBeUndefined();
        expect(info.describe.max_memory_restart).toBeUndefined();
        expect(info.describe.max_restarts).toBeUndefined();
        expect(info.describe.min_uptime).toBeUndefined();
        expect(info.describe.restart_delay).toBeUndefined();
        expect(info.describe.kill_timeout).toBeUndefined();
        expect(info.describe.ignore_watch).toBeUndefined();
        expect(info.describe.watch_delay).toBeUndefined();
        expect(info.describe.windowsHide).toBeUndefined();
    });

    test("reports the requested autostart value, preferring the agent metadata", async () => {
        resetState();
        state.described = [{
            pm_id: 12,
            name: "scheduled-job",
            pm2_env: {
                status: "stopped",
                autostart: true,
                xpm_options: { autostart: false },
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(12);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.autostart).toBe(false);
    });

    test("falls back to PM2's flag for processes registered outside the agent", async () => {
        resetState();
        state.described = [{
            pm_id: 13,
            name: "cli-job",
            pm2_env: {
                status: "stopped",
                autostart: false,
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(13);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.autostart).toBe(false);
    });

    test("returns whatever node metadata pm2_env carries, regardless of interpreter", async () => {        resetState();
        state.described = [{
            pm_id: 7,
            name: "py-app",
            pm2_env: {
                status: "online",
                exec_interpreter: "C:\\Program Files\\Python313\\python.exe",
                node_version: "24.3.0",
                version: "1.0.0-beta",
                env: { NODE_ENV: "production" },
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(7);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.node_version).toBe("24.3.0");
        expect(info.describe.node_env).toBe("production");
        expect(info.describe.version).toBe("1.0.0-beta");
    });

    test("returns node metadata for a Node interpreter", async () => {
        resetState();
        state.described = [{
            pm_id: 8,
            name: "node-app",
            pm2_env: {
                status: "online",
                exec_interpreter: "C:\\Program Files\\nodejs\\node.exe",
                node_version: "24.3.0",
                version: "2.0.0",
                env: { NODE_ENV: "staging" },
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(8);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.node_version).toBe("24.3.0");
        expect(info.describe.node_env).toBe("staging");
        expect(info.describe.version).toBe("2.0.0");
    });

    test("includes conditional describe fields only when configured", async () => {
        resetState();
        state.described = [{
            pm_id: 6,
            name: "job",
            pm2_env: {
                status: "online",
                pm_log_path: "C:\\logs\\job-combined.log",
                cron_restart: "*/5 * * * *",
                max_memory_restart: "500M",
                max_restarts: 3,
                min_uptime: "10s",
                restart_delay: 500,
                kill_timeout: 2000,
                ignore_watch: ["node_modules"],
                watch_delay: 100,
                windowsHide: false,
                env: { NODE_ENV: "production" },
            } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(6);

        const info = response.info as ProcessDescriptionDetails;
        expect(info.describe.entire_log_path).toBe("C:\\logs\\job-combined.log");
        expect(info.describe.cron_restart).toBe("*/5 * * * *");
        expect(info.describe.max_memory_restart).toBe("500M");
        expect(info.describe.max_restarts).toBe(3);
        expect(info.describe.min_uptime).toBe("10s");
        expect(info.describe.restart_delay).toBe(500);
        expect(info.describe.kill_timeout).toBe(2000);
        expect(info.describe.ignore_watch).toEqual(["node_modules"]);
        expect(info.describe.watch_delay).toBe(100);
        expect(info.describe.windowsHide).toBe(false);
    });

    test("returns 404 when PM2 returns no descriptions", async () => {
        resetState();

        const response = await processController.describeProcess(99);

        expect(response.success).toBe(false);
        expect(response.status).toBe(404);
        expect(response.code).toBe("PROCESS_NOT_FOUND");
        expect(response.message).toBe("Process 99 not found");
    });

    test("returns 404 for the hidden pm2-logrotate module", async () => {
        resetState();
        state.described = [{ pm_id: 9, name: "pm2-logrotate", pm2_env: { status: "online" } as ProcessDescription["pm2_env"] }];

        const response = await processController.describeProcess(9);

        expect(response.success).toBe(false);
        expect(response.status).toBe(404);
        expect(response.code).toBe("PROCESS_NOT_FOUND");
        expect(response.message).toBe("Process 9 not found");
    });

    test("describes the agent's own process", async () => {
        resetState();
        state.described = [{
            pid: 12345,
            pm_id: 0,
            name: "xpm-agent",
            pm2_env: { status: "online", namespace: "XPM" } as ProcessDescription["pm2_env"],
        }];

        const response = await processController.describeProcess(0);

        expect(response.success).toBe(true);
        expect(response.status).toBe(200);
        expect((response.info as ProcessDescriptionDetails).summary.name).toBe("xpm-agent");
    });

    test("returns 404 when PM2 reports process not found", async () => {
        resetState();
        state.describeError = new Error("Process not found");

        const response = await processController.describeProcess(99);

        expect(response.success).toBe(false);
        expect(response.status).toBe(404);
        expect(response.code).toBe("PROCESS_NOT_FOUND");
        expect(response.message).toBe("Process not found");
    });

    test("returns 503 when the PM2 daemon is unreachable", async () => {
        resetState();
        state.connectError = new Error("connect ECONNREFUSED 127.0.0.1:4444");

        const response = await processController.describeProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(response.message).toBe("Cannot connect to PM2 daemon");
    });

    test("returns 500 with the raw message on an unexpected error", async () => {
        resetState();
        state.describeError = new Error("Unexpected error");

        const response = await processController.describeProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(500);
        expect(response.code).toBe("PM2_OPERATION_FAILED");
        expect(response.message).toBe("PM2 operation failed: Unexpected error");
    });
});

describe("pm2 describe route", () => {
    test("returns 200 when describing an existing process", async () => {
        resetState();
        state.described = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await getDescribe(3);

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.message).toBe("PM2 process described successfully");
    });

    test("returns 404 when the process does not exist", async () => {
        resetState();

        const { status, body } = await getDescribe(99);

        expect(status).toBe(404);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NOT_FOUND");
        expect(body.message).toBe("Process 99 not found");
    });

    test("returns 422 when the id is not numeric", async () => {
        resetState();

        const { status, body } = await getDescribe("abc");

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });
});