import { describe, expect, vi, test } from "vitest";
import type { ProcessDescription } from "pm2";
import type { ApiResponse, ProcessSummary } from "../../types";

const fsState = vi.hoisted(() => ({
    unlinkError: null as Error | null,
    unlinkCalls: [] as string[],
}));

vi.mock("node:fs", async () => {
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    return {
        ...actual,
        promises: {
            ...actual.promises,
            unlink: async (filePath: string) => {
                fsState.unlinkCalls.push(filePath);
                if (fsState.unlinkError) throw fsState.unlinkError;
            },
        },
    };
});

const state = vi.hoisted(() => ({
    described: [] as ProcessDescription[],
    deleted: [] as ProcessDescription[],
    describeError: null as Error | null,
    deleteError: null as Error | null,
    connectError: null as Error | null,
    dumpCalls: 0,
}));

vi.mock("pm2", () => ({
    default: {
        connect(cb: (err?: Error | null) => void) { cb(state.connectError); },
        disconnect() { },
        describe(_id: number, cb: (err?: Error | null, procs?: ProcessDescription[]) => void) {
            cb(state.describeError, state.described);
        },
        delete(_id: number, cb: (err?: Error | null, procs?: ProcessDescription[]) => void) {
            cb(state.deleteError, state.deleted);
        },
        dump(cb: (err?: Error | null) => void) {
            state.dumpCalls += 1;
            cb(null);
        },
    },
}));

const { processController } = await import("../../controller/process.controller");
const { pm2Connection } = await import("../../pm2/client");
const { createApp } = await import("../../index");

function resetState() {
    state.described = [];
    state.deleted = [];
    state.describeError = null;
    state.deleteError = null;
    state.connectError = null;
    fsState.unlinkCalls = [];
    fsState.unlinkError = null;
    state.dumpCalls = 0;
    pm2Connection.reset();
}

async function requestDelete(processId: number | string, deleteLogs = false): Promise<{ status: number; body: ApiResponse }> {
    const query = deleteLogs ? "?delete_logs=true" : "";
    const response = await createApp().handle(
        new Request(`http://localhost/pm2/delete/${processId}${query}`, {
            method: "DELETE",
            headers: { "content-type": "application/json" },
        }),
    );
    return { status: response.status, body: (await response.json()) as ApiResponse };
}

describe("pm2 delete service", () => {
    test("returns the deleted process summaries on success", async () => {
        resetState();
        state.deleted = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.deleteProcess(3);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process deleted successfully");
        expect(response.info).toHaveLength(1);
        expect((response.info as ProcessSummary[])?.[0].name).toBe("my-app");
    });

    test("auto-saves (dump) the process list after a successful delete", async () => {
        resetState();
        state.deleted = [{ pm_id: 3, name: "my-app" }];

        await processController.deleteProcess(3);

        expect(state.dumpCalls).toBe(1);
    });

    test("returns 409, does not delete, and does not dump when the target is the xpm-agent", async () => {
        resetState();
        state.described = [{ pm_id: 0, name: "xpm-agent", pm2_env: { namespace: "XPM" } as ProcessDescription["pm2_env"] }];

        const response = await processController.deleteProcess(0);

        expect(response.success).toBe(false);
        expect(response.status).toBe(409);
        expect(response.code).toBe("AGENT_SELF_MANAGEMENT_FORBIDDEN");
        expect(response.message).toBe("Refusing to manage the xpm-agent process itself");
        expect(state.dumpCalls).toBe(0);
    });

    test("returns success when delete_logs is true even if log file removal fails", async () => {
        resetState();
        state.described = [{
            pm_id: 3,
            name: "my-app",
            pm2_env: {
                pm_out_log_path: "C:\\nonexistent\\my-app-out.log",
                pm_err_log_path: "C:\\nonexistent\\my-app-error.log",
            } as ProcessDescription["pm2_env"],
        }];
        state.deleted = [{ pm_id: 3, name: "my-app" }];

        const response = await processController.deleteProcess(3, true);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process deleted successfully");
        expect(response.info).toHaveLength(1);
    });

    test("returns success and unlinks both log files when a log file does not exist", async () => {
        resetState();
        state.described = [{
            pm_id: 3,
            name: "my-app",
            pm2_env: {
                pm_out_log_path: "C:\\nonexistent\\my-app-out.log",
                pm_err_log_path: "C:\\nonexistent\\my-app-error.log",
            } as ProcessDescription["pm2_env"],
        }];
        state.deleted = [{ pm_id: 3, name: "my-app" }];
        fsState.unlinkError = Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
        const originalConsoleError = console.error;
        const errorSpy = vi.fn<(...args: unknown[]) => void>(() => {});
        console.error = errorSpy;

        const response = await processController.deleteProcess(3, true);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process deleted successfully");
        expect(fsState.unlinkCalls).toEqual([
            "C:\\nonexistent\\my-app-out.log",
            "C:\\nonexistent\\my-app-error.log",
        ]);
        console.error = originalConsoleError;
    });

    test("logs the failure to console.error when log file removal fails", async () => {
        resetState();
        state.described = [{
            pm_id: 3,
            name: "my-app",
            pm2_env: {
                pm_out_log_path: "C:\\nonexistent\\my-app-out.log",
                pm_err_log_path: "C:\\nonexistent\\my-app-error.log",
            } as ProcessDescription["pm2_env"],
        }];
        state.deleted = [{ pm_id: 3, name: "my-app" }];
        fsState.unlinkError = new Error("EPERM: operation not permitted, unlink");
        const originalConsoleError = console.error;
        const errorSpy = vi.fn<(...args: unknown[]) => void>(() => {});
        console.error = errorSpy;

        const response = await processController.deleteProcess(3, true);

        expect(response.success).toBe(true);
        expect(response.message).toBe("PM2 process deleted successfully");
        expect(errorSpy.mock.calls.length).toBe(2);
        expect(errorSpy.mock.calls[0][0]).toContain("my-app-out.log");
        console.error = originalConsoleError;
    });

    test("returns 404 when the process is not found", async () => {
        resetState();
        state.deleteError = new Error("Process not found");

        const response = await processController.deleteProcess(99);

        expect(response.success).toBe(false);
        expect(response.status).toBe(404);
        expect(response.code).toBe("PROCESS_NOT_FOUND");
        expect(response.message).toBe("Process not found");
    });

    test("returns 503 when the PM2 daemon is unreachable", async () => {
        resetState();
        state.connectError = new Error("connect ECONNREFUSED 127.0.0.1:4444");

        const response = await processController.deleteProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(503);
        expect(response.code).toBe("PM2_DAEMON_UNAVAILABLE");
        expect(response.message).toBe("Cannot connect to PM2 daemon");
    });

    test("returns 500 with the raw message on an unexpected delete error", async () => {
        resetState();
        state.deleteError = new Error("Unexpected error");

        const response = await processController.deleteProcess(3);

        expect(response.success).toBe(false);
        expect(response.status).toBe(500);
        expect(response.code).toBe("PM2_OPERATION_FAILED");
        expect(response.message).toBe("PM2 operation failed: Unexpected error");
    });

    test("returns the describe error when delete_logs is true and describe fails", async () => {
        resetState();
        state.describeError = new Error("Unexpected error");

        const response = await processController.deleteProcess(3, true);

        expect(response.success).toBe(false);
        expect(response.status).toBe(500);
        expect(response.code).toBe("PM2_OPERATION_FAILED");
        expect(response.message).toBe("PM2 operation failed: Unexpected error");
    });
});

describe("pm2 delete route", () => {
    test("returns 200 when deleting an existing process", async () => {
        resetState();
        state.deleted = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await requestDelete(3);

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.message).toBe("PM2 process deleted successfully");
    });

    test("returns 200 when deleting with delete_logs enabled", async () => {
        resetState();
        state.described = [{
            pm_id: 3,
            name: "my-app",
            pm2_env: {
                pm_out_log_path: "C:\\nonexistent\\my-app-out.log",
                pm_err_log_path: "C:\\nonexistent\\my-app-error.log",
            } as ProcessDescription["pm2_env"],
        }];
        state.deleted = [{ pm_id: 3, name: "my-app" }];

        const { status, body } = await requestDelete(3, true);

        expect(status).toBe(200);
        expect(body.success).toBe(true);
        expect(body.message).toBe("PM2 process deleted successfully");
    });

    test("returns 404 when the process does not exist", async () => {
        resetState();
        state.deleteError = new Error("Process not found");

        const { status, body } = await requestDelete(99);

        expect(status).toBe(404);
        expect(body.success).toBe(false);
        expect(body.code).toBe("PROCESS_NOT_FOUND");
        expect(body.message).toBe("Process not found");
    });

    test("returns 422 when the id is not numeric", async () => {
        resetState();

        const { status, body } = await requestDelete("abc");

        expect(status).toBe(422);
        expect(body.success).toBe(false);
        expect(body.code).toBe("VALIDATION_FAILED");
        expect(body.message).toContain("Validation failed");
    });
});
