import { describe, expect, vi, test } from "vitest";
import type { ProcessDescription } from "pm2";
import type { ApiResponse, ProcessSummary } from "../../types";

const state = vi.hoisted(() => ({
    restarted: [] as ProcessDescription[],
    described: [] as ProcessDescription[],
    restartError: null as Error | null,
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
        restart(_id: number, cb: (err?: Error | null, procs?: ProcessDescription[]) => void) {
            cb(state.restartError, state.restarted);
        },
    },
}));

const { processController } = await import("../../controller/process.controller");
const { pm2Connection } = await import("../../pm2/client");
const { createApp } = await import("../../index");

function resetState() {
    state.restarted = [];
    state.described = [];
    state.restartError = null;
    state.describeError = null;
    state.connectError = null;
    pm2Connection.reset();
}

async function postRestart(processId: number | string): Promise<{ status: number; body: ApiResponse }> {
    const response = await createApp().handle(
        new Request(`http://localhost/pm2/restart/${processId}`, { method: "POST" }),
    );
    return { status: response.status, body: (await response.json()) as ApiResponse };
}

describe("pm2 restart service", () => {
    test("returns the restarted process summaries on success", async () => {
        resetState();
        state.restarted = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.restartProcess(3);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process restarted successfully");
        expect(response.info).toHaveLength(1);
        expect((response.info as ProcessSummary[])?.[0].name).toBe("my-app");
    });

    test("returns 409 and does not restart when the target is the xpm-agent", async () => {
        resetState();
        state.described = [{ pm_id: 0, name: "xpm-agent", pm2_env: { namespace: "XPM" } as ProcessDescription["pm2_env"] }];

        const response = await processController.restartProcess(0);

        expect(response.success).toBe(false);
        expect(response.status).toBe(409);
        expect(response.code).toBe("AGENT_SELF_MANAGEMENT_FORBIDDEN");
        expect(response.message).toBe("Refusing to manage the xpm-agent process itself");
    });

    test("returns 404 when the process is not found", async () => {
        resetState();
        state.restartError = new Error("Process not found");

        const response = await processController.restartProcess(99);

        expect(response.success).toBe(false);
        expect(response.status).toBe(404);
        expect(response.code).toBe("PROCESS_NOT_FOUND");
        expect(response.message).toBe("Process not found");
    });

    test("returns 503 when the PM2 daemon is unreachable", async () => {
        resetState();
        state.connectError = new Error("connect ECONNREFUSED 127.0.0.1:4444");

        const response = await processController.restartProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(response.message).toBe("Cannot connect to PM2 daemon");
    });

    test("returns 500 with the raw message on an unexpected error", async () => {
        resetState();
        state.restartError = new Error("Unexpected error");

        const response = await processController.restartProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(500);
        expect(response.code).toBe("PM2_OPERATION_FAILED");
        expect(response.message).toBe("PM2 operation failed: Unexpected error");
    });
});

describe("pm2 restart route", () => {
    test("returns 200 when restarting an existing process", async () => {
        resetState();
        state.restarted = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await postRestart(3);

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.message).toBe("PM2 process restarted successfully");
    });

    test("returns 404 when the process does not exist", async () => {
        resetState();
        state.restartError = new Error("Process not found");

        const { status, body } = await postRestart(99);

        expect(status).toBe(404);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NOT_FOUND");
        expect(body.message).toBe("Process not found");
    });

    test("returns 422 when the id is not numeric", async () => {
        resetState();

        const { status, body } = await postRestart("abc");

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });
});