import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StartOptions } from "pm2";
import {
  buildParkedStartConfig,
  shouldParkRegistration,
} from "../../pm2/parked-start";

let appDir: string;
let pm2Home: string;

const startOptions = (overrides: Partial<StartOptions> = {}): StartOptions => ({
  name: "scheduled-job",
  cwd: appDir,
  script: "server.js",
  interpreter: process.execPath,
  exec_mode: "fork",
  instances: 1,
  namespace: "jobs",
  env: { namespace: "jobs" },
  filter_env: ["SECRET"],
  time: true,
  windowsHide: true,
  autorestart: false,
  cron_restart: "*/5 * * * *",
  autostart: false,
  ...overrides,
});

beforeAll(async () => {
  appDir = await mkdtemp(join(tmpdir(), "xpm-parked-app-"));
  pm2Home = await mkdtemp(join(tmpdir(), "xpm-parked-home-"));
  await writeFile(join(appDir, "server.js"), "console.log(1)");
});

afterAll(async () => {
  await rm(appDir, { recursive: true, force: true });
  await rm(pm2Home, { recursive: true, force: true });
});

describe("shouldParkRegistration", () => {
  test("parks only an explicit autostart:false", () => {
    expect(shouldParkRegistration({ autostart: false })).toBe(true);
    expect(shouldParkRegistration({ autostart: true })).toBe(false);
    expect(shouldParkRegistration({})).toBe(false);
  });
});

describe("buildParkedStartConfig", () => {
  test("builds a stopped single-instance registration with the cron job intact", () => {
    const config = buildParkedStartConfig(startOptions(), {
      pm2Home,
      agentCwd: appDir,
    });

    expect(config.status).toBe("stopped");
    expect("instances" in config).toBe(false);
    expect(config.cron_restart).toBe("*/5 * * * *");
    expect(config.autorestart).toBe(false);
  });

  test("keeps PM2's own autostart flag truthy and records the request separately", () => {
    const config = buildParkedStartConfig(startOptions(), {
      pm2Home,
      agentCwd: appDir,
    });

    // PM2 7.1.1 refuses cron/manual launches while this is strictly false.
    expect(config.autostart).toBe(true);
    expect(config.xpm_options).toEqual({ autostart: false });
  });

  test("preserves the sanitized environment, log paths and namespace", () => {
    const config = buildParkedStartConfig(
      startOptions({
        output: join(pm2Home, "logs", "jobs-scheduled-job-out.log"),
        error: join(pm2Home, "logs", "jobs-scheduled-job-error.log"),
      }),
      { pm2Home, agentCwd: appDir },
    );

    expect(config.env).toMatchObject({ namespace: "jobs", PM2_HOME: pm2Home });
    expect(config.filter_env).toEqual(["SECRET"]);
    expect(String(config.pm_out_log_path)).toContain("jobs-scheduled-job-out.log");
    expect(String(config.pm_err_log_path)).toContain("jobs-scheduled-job-error.log");
  });

  test("fails with PM2's script-not-found error for a missing script", () => {
    expect(() =>
      buildParkedStartConfig(startOptions({ script: "missing.js" }), {
        pm2Home,
        agentCwd: appDir,
      }),
    ).toThrow(/script not found/i);
  });
});
