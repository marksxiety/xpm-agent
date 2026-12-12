import { createRequire } from "node:module";
import type { StartOptions } from "pm2";

const require = createRequire(import.meta.url);

interface Pm2Common {
  verifyConfs(config: Record<string, unknown>): Record<string, unknown>[] | Error;
  resolveAppAttributes(
    opts: { cwd: string; pm2_home: string },
    config: Record<string, unknown>,
  ): Record<string, unknown>;
}

interface Pm2PrepareClient {
  executeRemote(
    method: string,
    payload: unknown,
    callback: (error: Error | null, result?: unknown) => void,
  ): void;
}

export interface Pm2Internals {
  pm2_home: string;
  Client: Pm2PrepareClient;
}

export interface ParkedStartContext {
  pm2Home: string;
  agentCwd: string;
}

/** Metadata key stored on pm2_env for values PM2 itself cannot represent. */
export const XPM_OPTIONS_KEY = "xpm_options";

export interface XpmOptions {
  /** The requested `autostart` value; PM2's own flag stays truthy on purpose. */
  autostart?: boolean;
}

/**
 * True when the process must be registered idle instead of spawned.
 *
 * PM2 7.1.1's own `autostart: false` cannot be used for this: the daemon
 * refuses every later launch (cron and manual) while `pm2_env.autostart` is
 * strictly false (God.executeApp). The agent therefore keeps PM2's flag unset
 * and parks the process through God.prepare's stopped branch.
 */
export function shouldParkRegistration(options: Pick<StartOptions, "autostart">): boolean {
  return options.autostart === false;
}

function loadCommon(): Pm2Common {
  return require("pm2/lib/Common.js") as Pm2Common;
}

/**
 * Builds the payload for the `prepare` RPC in its parked form:
 *
 * - `status: "stopped"` and no `instances` make God.prepare store the process
 *   without spawning it, while still registering its cron job.
 * - `xpm_options.autostart` preserves the requested setting for `describe`,
 *   because PM2's own flag has to stay truthy for later launches to work.
 */
export function buildParkedStartConfig(
  options: StartOptions,
  context: ParkedStartContext,
): Record<string, unknown> {
  const pm2Options: StartOptions = { ...options };
  // Never forward autostart: PM2 7.1.1 treats false as "never launch again".
  delete pm2Options.autostart;
  const common = loadCommon();

  // Mirror PM2's public start path: validate/default the config client-side,
  // then resolve paths. Only the parked additions below are ours.
  const verified = common.verifyConfs(pm2Options as Record<string, unknown>);
  if (verified instanceof Error) throw verified;
  const config = verified[0];
  if (config === undefined) throw new Error("PM2 rejected the process configuration");

  const resolved = common.resolveAppAttributes(
    { cwd: context.agentCwd, pm2_home: context.pm2Home },
    config,
  );

  // God.prepare only parks single-instance configs; instances are otherwise
  // launched through the cluster path.
  delete resolved.instances;
  resolved.status = "stopped";
  // Keep PM2's own flag truthy so cron ticks and manual restarts spawn it.
  resolved.autostart = true;
  resolved.restart_time = 0;
  resolved.unstable_restarts = 0;
  resolved[XPM_OPTIONS_KEY] = { autostart: false };

  if (resolved.env !== null && typeof resolved.env === "object") {
    (resolved.env as Record<string, unknown>).PM2_HOME = context.pm2Home;
  }

  return resolved;
}

/** Reads the prepare RPC and PM2 home off the API instance, failing closed. */
export function getPm2Internals(api: unknown): Pm2Internals {
  const candidate = api as Partial<Pm2Internals> | undefined;
  if (
    typeof candidate?.pm2_home !== "string" ||
    typeof candidate.Client?.executeRemote !== "function"
  ) {
    throw new Error(
      "The installed pm2 does not expose the internal prepare RPC; autostart:false requires the bundled pm2 7.x client",
    );
  }
  return candidate as Pm2Internals;
}
