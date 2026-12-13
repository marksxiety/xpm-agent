import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProcessDescription, StartOptions, Proc } from "pm2";
import type { ApiResponse, ProcessSummary } from "../../types";
import { StartIssue } from "../../types/inspect";

const state = {
    started: [] as ProcessDescription[],
    list: [] as ProcessDescription[],
    listAfterStart: null as ProcessDescription[] | null,
    startError: null as Error | null,
    listError: null as Error | null,
    listErrorOnCall: null as number | null,
    listCalls: 0,
    startCalls: 0,
    connectError: null as Error | null,
    startOpts: null as StartOptions | null,
    dumpCalls: 0,
    prepared: [] as ProcessDescription[],
    prepareCalls: 0,
    prepareError: null as Error | null,
    prepareMethod: null as string | null,
    preparePayload: null as Record<string, unknown> | null,
    pm2Home: join(tmpdir(), "xpm-start-pm2-home"),
};

mock.module("pm2", () => ({
    default: {
        get pm2_home() { return state.pm2Home; },
        Client: {
            executeRemote(
                method: string,
                payload: unknown,
                cb: (err?: Error | null, result?: unknown) => void,
            ) {
                state.prepareCalls += 1;
                state.prepareMethod = method;
                state.preparePayload = payload as Record<string, unknown>;
                cb(state.prepareError, state.prepared);
            },
        },
        connect(cb: (err?: Error | null) => void) { cb(state.connectError); },
        disconnect() { },
        start(opts: StartOptions, cb: (err?: Error | null, procs?: Proc | Proc[]) => void) {
            state.startCalls += 1;
            state.startOpts = opts;
            cb(state.startError, state.started);
        },
        list(cb: (err?: Error | null, list?: ProcessDescription[]) => void) {
            state.listCalls += 1;
            const shouldFail = state.listError !== null
                && (state.listErrorOnCall === null || state.listCalls >= state.listErrorOnCall);
            const currentList = state.startCalls > 0 && state.listAfterStart !== null ? state.listAfterStart : state.list;
            cb(shouldFail ? state.listError : null, currentList);
        },
        dump(cb: (err?: Error | null) => void) {
            state.dumpCalls += 1;
            cb(null);
        },
    },
}));

// The paths phase stats the real filesystem, so route tests need a real cwd
// with a real script. A global mock.module("../../utils/paths") leaked into
// other test files, so the fixture below replaces it. Real cwd-vs-script
// behavior is covered in paths.test.ts.
const { processController } = await import("../../controller/process.controller");
const { pm2Connection } = await import("../../pm2/client");
const { createApp } = await import("../../index");

let fixtureDir: string;
let VALID_PAYLOAD: StartOptions;

beforeAll(async () => {
    // The suite's .env sets AUTH_TOKEN; the route tests post without one, so
    // clear it here instead of relying on auth.test.ts running first.
    delete process.env.AUTH_TOKEN;

    fixtureDir = await mkdtemp(join(tmpdir(), "xpm-start-"));
    await writeFile(join(fixtureDir, "server.js"), "console.log(1)");

    VALID_PAYLOAD = {
        name: "my-app",
        namespace: "example",
        cwd: fixtureDir,
        script: "server.js",
        args: ["--port", "3000"],
        // Windows-only path: safe because pm2.start is mocked below, so PM2
        // never runs `which` on it. Tests that hit real PM2 internals (the
        // parked prepare path) override it with process.execPath.
        interpreter: "C:\\Program Files\\nodejs\\node.exe",
        exec_mode: "fork",
        instances: 1,
        autorestart: true,
        watch: false,
    };
});

afterAll(async () => {
    await rm(fixtureDir, { recursive: true, force: true });
});

function resetState() {
    state.started = [];
    state.list = [];
    state.listAfterStart = null;
    state.startError = null;
    state.listError = null;
    state.listErrorOnCall = null;
    state.listCalls = 0;
    state.startCalls = 0;
    state.connectError = null;
    state.startOpts = null;
    state.dumpCalls = 0;
    state.prepared = [];
    state.prepareCalls = 0;
    state.prepareError = null;
    state.prepareMethod = null;
    state.preparePayload = null;
    pm2Connection.reset();
}

async function postStart(payload: object): Promise<{ status: number; body: ApiResponse }> {
    const response = await createApp().handle(
        new Request("http://localhost/pm2/start", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
        }),
    );
    return { status: response.status, body: (await response.json()) as ApiResponse };
}

describe("pm2 start service", () => {
    test("starts the process with time: true so logs are timestamped", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess(VALID_PAYLOAD);

        expect(state.startOpts?.time).toBe(true);
    });

    test("accepts an absolute script outside cwd (interpreter-as-script recipe)", async () => {
        resetState();
        state.started = [{ name: "php-web" }];
        const phpBinary = join(tmpdir(), "xpm-php.exe");

        const response = await processController.startProcess({
            ...VALID_PAYLOAD,
            name: "php-web",
            script: phpBinary,
            interpreter: "none",
        });

        expect(response.success).toBe(true);
        expect(state.startOpts?.script).toBe(phpBinary);
        expect(state.startOpts?.interpreter).toBe("none");
    });

    test("auto-saves (dump) the process list after a successful start", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess(VALID_PAYLOAD);

        expect(state.dumpCalls).toBe(1);
    });

    test("forces time: true even when the payload sets time: false", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess({ ...VALID_PAYLOAD, time: false });

        expect(state.startOpts?.time).toBe(true);
    });

    test("passes the payload namespace through to pm2.start", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess(VALID_PAYLOAD);

        expect(state.startOpts?.namespace).toBe("example");
    });

    test("mirrors the namespace into env.namespace so PM2 does not overwrite it with the agent's inherited namespace", async () => {
        // PM2 copies the agent's own process env into the new app and God.executeApp
        // extends pm2_env with that env last (God.js: Utility.extend(env_copy, env_copy.env)),
        // so a namespace leaked from the agent's PM2 environment (e.g. XPM) would replace
        // the payload's namespace without this mirror.
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess(VALID_PAYLOAD);

        expect(state.startOpts?.env?.namespace).toBe("example");
    });

    test("defaults namespace to 'default' when the payload omits it", async () => {
        resetState();
        state.started = [{ name: "my-app" }];
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { namespace: _namespace, ...withoutNamespace } = VALID_PAYLOAD;

        await processController.startProcess(withoutNamespace);

        expect(state.startOpts?.namespace).toBe("default");
        expect(state.startOpts?.env?.namespace).toBe("default");
    });

    test("preserves other env entries when mirroring the namespace", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess({ ...VALID_PAYLOAD, env: { FOO: "bar" } });

        expect(state.startOpts?.env).toEqual({ FOO: "bar", namespace: "example" });
    });

    test("denies every inherited variable so the agent environment cannot leak into the child", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess(VALID_PAYLOAD);

        expect(state.startOpts?.filter_env).toEqual(Object.keys(process.env));
    });

    test("rejects reserved PM2 keys in the payload env", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        const response = await processController.startProcess({
            ...VALID_PAYLOAD,
            env: { FOO: "bar", pm_id: "0", name: "evil", NODE_APP_INSTANCE: "1" },
        });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect((response.info as StartIssue[]).map((issue) => issue.field)).toEqual(["env", "env", "env"]);
        expect(state.startOpts).toBeNull();
    });

    test("defaults an empty namespace to 'default'", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess({ ...VALID_PAYLOAD, namespace: "" });

        expect(state.startOpts?.namespace).toBe("default");
        expect(state.startOpts?.env?.namespace).toBe("default");
    });

    test("converts max_restarts: 0 into autorestart: false", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess({ ...VALID_PAYLOAD, max_restarts: 0 });

        expect(state.startOpts?.autorestart).toBe(false);
        expect(state.startOpts?.max_restarts).toBeUndefined();
    });

    test("registers autostart:false through PM2's parked prepare RPC", async () => {
        resetState();
        const home = await mkdtemp(join(tmpdir(), "xpm-parked-home-"));
        const previousHome = process.env.PM2_HOME;
        process.env.PM2_HOME = home;
        state.pm2Home = home;
        state.prepared = [{
            pm_id: 11,
            name: "my-app",
            pm2_env: {
                pm_id: 11,
                name: "my-app",
                status: "stopped",
                namespace: "example",
                exec_mode: "fork",
                autostart: true,
                xpm_options: { autostart: false },
                env: { namespace: "example" },
            } as ProcessDescription["pm2_env"],
        }];

        try {
            const response = await processController.startProcess({
                ...VALID_PAYLOAD,
                // This is the only start test that reaches real PM2 internals:
                // God.prepare's resolveAppAttributes runs Common's `which` on the
                // interpreter, so it must exist on the host. VALID_PAYLOAD's
                // Windows-only path is fine for the mocked pm2.start tests but
                // cannot resolve on a POSIX runner (e.g. GitHub Actions).
                interpreter: process.execPath,
                autorestart: false,
                autostart: false,
                cron_restart: "*/5 * * * *",
            });

            expect(response.success).toBe(true);
            expect(response.message).toBe("PM2 process registered successfully");
            expect(state.startCalls).toBe(0);
            expect(state.prepareCalls).toBe(1);
            expect(state.prepareMethod).toBe("prepare");
            expect(state.preparePayload?.status).toBe("stopped");
            expect("instances" in (state.preparePayload ?? {})).toBe(false);
            // PM2's own flag stays truthy so cron/manual launches work.
            expect(state.preparePayload?.autostart).toBe(true);
            expect(state.preparePayload?.xpm_options).toEqual({ autostart: false });
            expect(state.preparePayload?.cron_restart).toBe("*/5 * * * *");
            expect(state.dumpCalls).toBe(1);
        } finally {
            if (previousHome === undefined) delete process.env.PM2_HOME;
            else process.env.PM2_HOME = previousHome;
            state.pm2Home = join(tmpdir(), "xpm-start-pm2-home");
            await rm(home, { recursive: true, force: true });
        }
    });

    test("starts immediately when autostart is true and never forwards the flag to PM2", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        await processController.startProcess({ ...VALID_PAYLOAD, autostart: true });

        expect(state.startCalls).toBe(1);
        expect(state.prepareCalls).toBe(0);
        expect(state.startOpts?.autostart).toBeUndefined();
    });

    test("returns 422 with the issue list when cwd is relative", async () => {
        resetState();

        const response = await processController.startProcess({ ...VALID_PAYLOAD, cwd: "relative\\dir" });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect((response.info as StartIssue[])[0]?.field).toBe("cwd");
        expect(state.startOpts).toBeNull();
    });

    test("returns the launched process when pm2 does not report a pm_id", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process started successfully");
        expect(response.info).toHaveLength(1);
        expect((response.info as ProcessSummary[])?.[0].name).toBe("my-app");
    });

    test("returns 400 when PM2 fails to start the process", async () => {
        resetState();
        state.startError = new Error("Script not found");

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(400);
        expect(response.code).toBe("SCRIPT_NOT_FOUND");
        expect(response.message).toBe("Script not found — check the 'script' path in your request");
    });

    test("returns 409 and does not start when the name already exists", async () => {
        resetState();
        state.list = [{ pm_id: 7, name: "my-app", pm2_env: { namespace: "example" } as ProcessDescription["pm2_env"] }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(409);
        expect(response.code).toBe("PROCESS_NAME_CONFLICT");
        expect(response.message).toBe("Process name 'my-app' already exists in namespace 'example' (pm_id 7)");
        expect(response.info).toEqual({ pm_id: 7, name: "my-app", namespace: "example" });
        expect(state.startOpts).toBeNull();
        expect(state.dumpCalls).toBe(0);
    });

    test("rejects a same-name process in a different namespace because PM2 matches names across namespaces", async () => {
        resetState();
        state.list = [{ pm_id: 9, name: "my-app", pm2_env: { namespace: "other" } as ProcessDescription["pm2_env"] }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(409);
        expect(response.code).toBe("PROCESS_NAME_CONFLICT");
        expect(response.info).toEqual({ pm_id: 9, name: "my-app", namespace: "other" });
        expect(state.startOpts).toBeNull();
    });

    test("returns 503 and does not start when the conflict pre-check cannot reach the daemon", async () => {
        resetState();
        state.listError = new Error("PM2 daemon not running");

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(state.startOpts).toBeNull();
    });

    test("allows the start when no process with the requested name exists", async () => {
        resetState();
        state.list = [{ pm_id: 7, name: "other-app", pm2_env: { namespace: "example" } as ProcessDescription["pm2_env"] }];
        state.started = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(true);
        expect(state.startOpts?.name).toBe("my-app");
    });

    test("returns 422 with the issue list when name is empty", async () => {
        resetState();

        const response = await processController.startProcess({ ...VALID_PAYLOAD, name: "" });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.message).toBe("Invalid process configuration");
        expect(response.info as unknown as StartIssue[]).toEqual([{ field: "name", message: "name is required and cannot be empty" }]);
    });

    test("returns 422 with the issue list when script is empty", async () => {
        resetState();

        const response = await processController.startProcess({ ...VALID_PAYLOAD, script: "" });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.message).toBe("Invalid process configuration");
        expect(response.info as unknown as StartIssue[]).toEqual([{ field: "script", message: "script is required and cannot be empty" }]);
    });

    test("returns 422 with the issue list when instances is a string", async () => {
        resetState();

        const response = await processController.startProcess({
            ...VALID_PAYLOAD,
            // @ts-expect-error Testing runtime validation for an invalid type
            instances: "2",
        });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.message).toBe("Invalid process configuration");
        expect(response.info as unknown as StartIssue[]).toEqual([
            { field: "instances", message: "instances must be 1 — cluster mode is disabled" },
        ]);
    });

    test("returns 422 with the issue list when instances is zero", async () => {
        resetState();

        const response = await processController.startProcess({ ...VALID_PAYLOAD, instances: 0 });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.message).toBe("Invalid process configuration");
        expect(response.info as unknown as StartIssue[]).toEqual([
            { field: "instances", message: "instances must be 1 — cluster mode is disabled" },
        ]);
    });

    test("returns 422 with the issue list when instances exceeds 1", async () => {
        resetState();

        const response = await processController.startProcess({ ...VALID_PAYLOAD, exec_mode: "fork", instances: 2 });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.message).toBe("Invalid process configuration");
        expect(response.info as unknown as StartIssue[]).toEqual([
            { field: "instances", message: "instances must be 1 — cluster mode is disabled" },
        ]);
    });

    test("returns 422 with the issue list when exec_mode is cluster", async () => {
        resetState();

        const response = await processController.startProcess({
            ...VALID_PAYLOAD,
            exec_mode: "cluster",
        });

        expect(response.success).toBe(false);
        expect(response.status).toBe(422);
        expect(response.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(response.info as unknown as StartIssue[]).toEqual([
            { field: "exec_mode", message: "only 'fork' exec_mode is supported — cluster mode would inherit the daemon environment" },
        ]);
    });

    test("returns only the launched processes filtered from the list call when pm_id is present", async () => {
        resetState();
        state.started = [{ pm_id: 3, name: "my-app" }];
        state.listAfterStart = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process started successfully");
        expect(response.info as ProcessSummary[]).toHaveLength(1);
        expect((response.info as ProcessSummary[])?.[0].pm_id).toBe(3);
        expect((response.info as ProcessSummary[])?.[0].name).toBe("my-app");
    });

    test("returns the launched process when pm_id is only present in pm2_env", async () => {
        resetState();
        state.started = [{ name: "my-app", pm2_env: { pm_id: 3 } as ProcessDescription["pm2_env"] }];
        state.listAfterStart = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(true);
        expect(response.info as ProcessSummary[]).toHaveLength(1);
        expect((response.info as ProcessSummary[])?.[0].pm_id).toBe(3);
    });

    test("returns the list error when the post-start list call fails", async () => {
        resetState();
        state.started = [{ pm_id: 3, name: "my-app" }];
        state.listError = new Error("PM2 daemon not running");
        state.listErrorOnCall = 2;

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(response.message).toBe("Cannot connect to PM2 daemon");
    });

    test("returns 503 when the PM2 daemon is unreachable", async () => {
        resetState();
        state.connectError = new Error("connect ECONNREFUSED 127.0.0.1:4444");

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(response.message).toBe("Cannot connect to PM2 daemon");
    });

    test("returns 500 with the raw message on an unexpected PM2 start error", async () => {
        resetState();
        state.startError = new Error("Unexpected error");

        const response = await processController.startProcess(VALID_PAYLOAD);

        expect(response.success).toBe(false);
        expect(response.status).toBe(500);
        expect(response.code).toBe("PM2_OPERATION_FAILED");
        expect(response.message).toBe("PM2 operation failed: Unexpected error");
    });
});

describe("pm2 start route", () => {
    test("returns 200 with the launched process when the payload is valid", async () => {
        resetState();
        state.started = [{ pm_id: 3, name: "my-app" }];
        state.listAfterStart = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await postStart(VALID_PAYLOAD);

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.info).toHaveLength(1);
        expect((body.info as { pm_id: number; name: string }[])[0].pm_id).toBe(3);
        expect((body.info as { pm_id: number; name: string }[])[0].name).toBe("my-app");
    });

    test("returns 200 with a posix interpreter on a linux target", async () => {
        resetState();
        state.started = [{ pm_id: 3, name: "my-app" }];
        state.listAfterStart = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await postStart({
            ...VALID_PAYLOAD,
            targetOs: "linux",
            // On Windows the check is skipped (foreign OS); on Linux it runs,
            // so the cwd must exist there and stay POSIX-absolute.
            cwd: process.platform === "win32" ? "/srv/example" : fixtureDir,
            interpreter: "/usr/bin/node",
        });

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect((body.info as { pm_id: number; name: string }[])[0].pm_id).toBe(3);
    });

    test("returns 200 for interpreter 'none' without AUTH_TOKEN", async () => {
        resetState();
        state.started = [{ name: "my-app" }];

        const { status, body } = await postStart({ ...VALID_PAYLOAD, interpreter: "none" });

        expect(status).toBe(200);
        expect(body.success).toBe(true);
    });

    test("normalizes every duration and passes the advanced fields through to pm2", async () => {
        resetState();
        state.started = [{ pm_id: 3, name: "my-app" }];

        const { status } = await postStart({
            ...VALID_PAYLOAD,
            min_uptime: "10s",
            restart_delay: "4s",
            max_memory_restart: "500M",
            increment_var: "PORT",
            env: { PORT: "3000" },
            kill_timeout: "5s",
            watch_delay: "1s",
        });

        expect(status).toBe(200);
        expect(state.startOpts?.min_uptime).toBe(10000);
        expect(state.startOpts?.restart_delay).toBe(4000);
        expect(state.startOpts?.max_memory_restart).toBe("500M");
        expect(state.startOpts?.increment_var).toBe("PORT");
        expect(state.startOpts?.kill_timeout).toBe(5000);
        expect(state.startOpts?.watch_delay).toBe(1000);
    });

    test("defaults windowsHide to true when the payload omits it", async () => {
        resetState();
        state.started = [{ pm_id: 4, name: "my-app" }];

        const { status } = await postStart({ ...VALID_PAYLOAD });

        expect(status).toBe(200);
        expect(state.startOpts?.windowsHide).toBe(true);
    });

    test("returns 422 when min_uptime is not a duration", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, min_uptime: "soon" });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("INVALID_PROCESS_CONFIGURATION");
        expect(body.info).toEqual([
            {
                field: "min_uptime",
                message:
                    "min_uptime must be a number of milliseconds or a duration string like '10s', '500ms', '2m'",
            },
        ]);
    });

    test("returns 422 when a required field (script) is missing", async () => {
        resetState();
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { script: _script, ...withoutScript } = VALID_PAYLOAD;

        const { status, body } = await postStart(withoutScript);

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });

    test("returns 422 when instances is a string", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, instances: "2" });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });

    test("returns 422 when name is empty", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, name: "" });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });

    test("returns 400 when PM2 reports script not found", async () => {
        resetState();
        state.startError = new Error("Script not found");

        const { status, body } = await postStart(VALID_PAYLOAD);

        expect(status).toBe(400);
        expect(body.success).toBe(false);
        expect(body.code).toBe("SCRIPT_NOT_FOUND");
        expect(body.message).toBe("Script not found — check the 'script' path in your request");
    });

    test("returns 409 when the process name already exists", async () => {
        resetState();
        state.list = [{ pm_id: 7, name: "my-app", pm2_env: { namespace: "example" } as ProcessDescription["pm2_env"] }];

        const { status, body } = await postStart(VALID_PAYLOAD);

        expect(status).toBe(409);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NAME_CONFLICT");
        expect(body.info).toEqual({ pm_id: 7, name: "my-app", namespace: "example" });
    });

    test("returns 422 when the payload contains an unknown key", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, uid: 1000 });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("uid");
    });

    test("returns 422 when cwd is omitted", async () => {
        resetState();
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { cwd: _cwd, ...withoutCwd } = VALID_PAYLOAD;

        const { status, body } = await postStart(withoutCwd);

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("cwd");
    });

    test("returns 422 when exec_mode is cluster", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, exec_mode: "cluster" });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
    });

    test("returns 422 when instances is not 1", async () => {
        resetState();

        const { status, body } = await postStart({ ...VALID_PAYLOAD, instances: 2 });

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
    });

    test("returns 503 when the PM2 daemon is unreachable", async () => {
        resetState();
        state.connectError = new Error("connect ECONNREFUSED 127.0.0.1:4444");

        const { status, body } = await postStart(VALID_PAYLOAD);

        expect(status).toBe(503);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(body.message).toBe("Cannot connect to PM2 daemon");
    });
    test("returns 409 when a process with the same name and namespace already exists", async () => {
        resetState();
        state.list = [{ pm_id: 7, name: "my-app", pm2_env: { namespace: "example" } as ProcessDescription["pm2_env"] }];

        const PAYLOAD: StartOptions = {
            name: "my-app",
            namespace: "example",
            cwd: fixtureDir,
            script: "server.js",
            interpreter: "C:\\Program Files\\nodejs\\node.exe"
        };

        const { status, body } = await postStart(PAYLOAD);

        expect(status).toBe(409);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NAME_CONFLICT");
        expect(body.info).toEqual({ pm_id: 7, name: "my-app", namespace: "example" });
    });

    test("returns 409 when the process name differs only by letter case (uppercase)", async () => {
        resetState();
        state.list = [{ pm_id: 7, name: "my-app", pm2_env: { namespace: "example" } as ProcessDescription["pm2_env"] }];

        const PAYLOAD: StartOptions = {
            name: "MY-APP",
            namespace: "example",
            cwd: fixtureDir,
            script: "server.js",
            interpreter: "C:\\Program Files\\nodejs\\node.exe",
        };

        const { status, body } = await postStart(PAYLOAD);

        expect(status).toBe(409);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NAME_CONFLICT");
        expect(body.info).toEqual({ pm_id: 7, name: "my-app", namespace: "example" });
    });

    const UNKNOWN_KEYS: Array<[string, Record<string, unknown>]> = [
        ["uid", { uid: 1000 }],
        ["gid", { gid: 1000 }],
        ["out_file", { out_file: "C:\\evil.log" }],
        ["error_file", { error_file: "C:\\evil.log" }],
        ["pid_file", { pid_file: "C:\\evil.pid" }],
        ["post_update", { post_update: ["npm install"] }],
        ["pm_exec_path", { pm_exec_path: "C:\\evil.js" }],
        ["env_FOO", { env_FOO: "bar" }],
    ];

    for (const [label, extra] of UNKNOWN_KEYS) {
        test(`returns 422 for the unknown key '${label}'`, async () => {
            resetState();

            const { status, body } = await postStart({ ...VALID_PAYLOAD, ...extra });

            expect(status).toBe(422);
            expect(body.success).toBe(false);
            expect(body.code).toBe("VALIDATION_FAILED");
        });
    }

    const REJECTED_CONFIGS: Array<[string, Record<string, unknown>]> = [
        ["a relative cwd", { cwd: "relative\\dir" }],
        ["a cwd with '..' segments", { cwd: "C:\\apps\\..\\windows" }],
        ["a bare (non-absolute) interpreter", { interpreter: "node" }],
        ["an env-file outside cwd", { interpreter_args: ["--env-file=C:\\outside\\.env"] }],
        ["a --require flag", { interpreter_args: ["--require=./evil.js"] }],
        ["a reserved env key", { env: { pm_id: "0" } }],
        ["an invalid env key", { env: { "BAD KEY": "1" } }],
        ["a loader env key", { env: { NODE_OPTIONS: "--require ./evil.js" } }],
        ["an invalid name", { name: "bad name!" }],
        ["an invalid namespace", { namespace: "..\\evil" }],
        ["an invalid increment_var", { increment_var: "1BAD", env: { "1BAD": "1" } }],
        ["an increment_var missing from env", { increment_var: "PORT", env: { FOO: "bar" } }],
        ["a script with whitespace", { script: "my app.js" }],
    ];

    for (const [label, extra] of REJECTED_CONFIGS) {
        test(`returns 422 for ${label}`, async () => {
            resetState();

            const { status, body } = await postStart({ ...VALID_PAYLOAD, ...extra });

            expect(status).toBe(422);
            expect(body.success).toBe(false);
            expect(["VALIDATION_FAILED", "INVALID_PROCESS_CONFIGURATION"]).toContain(body.code ?? "");
            expect(state.startOpts).toBeNull();
        });
    }
});