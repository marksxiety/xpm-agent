import "./config/load-env";
import net from "node:net";
import { formatPortError, formatPortInUseError, resolveServerPort, STARTUP_ERROR_EXIT_CODE } from "./utils/port";
import { findListeningPidsOnHost, findProcessName } from "./utils/port-usage";
import { isAgentHoldingPort, readAgentProcesses } from "./pm2/cli";

function canBind(port: number): Promise<{ ok: true } | { ok: false; error: Error }> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (error: Error) => resolve({ ok: false, error }));
    server.listen(port, () => {
      server.close((error) => {
        if (error) resolve({ ok: false, error });
        else resolve({ ok: true });
      });
    });
  });
}

async function main(): Promise<void> {
  const resolution = resolveServerPort(process.env.SERVER_PORT);
  if (!resolution.ok) {
    console.error(`xpm-agent preflight failed: ${resolution.message}`);
    process.exit(STARTUP_ERROR_EXIT_CODE);
  }

  const agentProcesses = readAgentProcesses();

  if (agentProcesses !== undefined && isAgentHoldingPort(agentProcesses)) {
    console.log("xpm-agent is already running under PM2 — skipping port check (startOrReload will restart it).");
    return;
  }

  if (agentProcesses === undefined) {
    console.warn("xpm-agent preflight: could not query PM2; relying on the runtime port check.");
  }

  const listeningPids = findListeningPidsOnHost(resolution.port);
  if (listeningPids && listeningPids.length > 0) {
    const [pid] = listeningPids;
    const processName = pid === undefined ? undefined : findProcessName(pid);
    console.error(`xpm-agent preflight failed: ${formatPortInUseError(resolution.port, pid, processName)}`);
    process.exit(STARTUP_ERROR_EXIT_CODE);
  }

  if (listeningPids !== undefined) {
    console.log(`Port ${resolution.port} is available.`);
    return;
  }

  // OS listener table unavailable (non-Windows or command failure): fall back
  // to a bind probe, which at least catches exact-address conflicts.
  const probe = await canBind(resolution.port);
  if (probe.ok) {
    console.log(`Port ${resolution.port} is available.`);
    return;
  }
  console.error(`xpm-agent preflight failed: ${formatPortError(resolution.port, probe.error)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
}

main().catch((error: unknown) => {
  console.error(`xpm-agent preflight failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
});
