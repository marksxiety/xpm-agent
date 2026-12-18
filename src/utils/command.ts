import { spawnSync } from "node:child_process";

const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/** Runs a command synchronously, returning stdout only when it exits cleanly. */
export function runCommand(command: string[]): string | undefined {
  const [executable, ...args] = command;
  if (executable === undefined) return undefined;

  const result = spawnSync(executable, args, {
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
    maxBuffer: MAX_BUFFER_BYTES,
  });

  if (result.error || result.status !== 0) return undefined;
  return result.stdout.toString();
}
