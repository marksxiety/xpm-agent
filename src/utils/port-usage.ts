import { runCommand } from "./command";
import { findListeningPids, parseTasklistImageName } from "./port";

const NETSTAT_COMMAND = "netstat";
const TASKLIST_COMMAND = "tasklist";

// Returns the PIDs listening on the port, or undefined when the OS listener
// table is unavailable (non-Windows, command failure) so callers can fall back
// to a bind probe.
export function findListeningPidsOnHost(port: number): number[] | undefined {
  if (process.platform !== "win32") return undefined;
  const output = runCommand([NETSTAT_COMMAND, "-ano"]);
  if (output === undefined) return undefined;
  return findListeningPids(output, port);
}

export function findProcessName(pid: number): string | undefined {
  if (process.platform !== "win32") return undefined;
  const output = runCommand([TASKLIST_COMMAND, "/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
  if (output === undefined) return undefined;
  return parseTasklistImageName(output);
}
