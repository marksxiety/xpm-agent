import "./config/load-env";
import { createApp } from "./index";
import { validateConfig } from "./config";
import { formatPortError, formatPortInUseError, resolveServerPort, STARTUP_ERROR_EXIT_CODE } from "./utils/port";
import { findListeningPidsOnHost, findProcessName } from "./utils/port-usage";
import { warmUpHostMetrics } from "./utils/system";

const resolution = resolveServerPort(process.env.SERVER_PORT);
if (!resolution.ok) {
  console.error(`xpm-agent failed to start: ${resolution.message}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
}

const listeningPids = findListeningPidsOnHost(resolution.port) ?? [];
if (listeningPids.length > 0) {
  const [pid] = listeningPids;
  const processName = pid === undefined ? undefined : findProcessName(pid);
  console.error(`xpm-agent failed to start: ${formatPortInUseError(resolution.port, pid, processName)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
}

// Start the fixed-window host sampler so the first /system call already has
// a timestamped snapshot instead of paying the warm-up window.
warmUpHostMetrics();
try {
  validateConfig();
} catch (error) {
  console.error(`xpm-agent failed to start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
}

const app = createApp();
try {
  app.listen({ port: resolution.port });
  console.log(`PM2 API is running on port ${resolution.port}`);
} catch (error) {
  console.error(`xpm-agent failed to start: ${formatPortError(resolution.port, error)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
}

// The Node adapter may surface bind failures asynchronously on the server.
const server = app.server as { once?: (event: string, listener: (error: unknown) => void) => void } | null | undefined;
server?.once?.("error", (error) => {
  console.error(`xpm-agent failed to start: ${formatPortError(resolution.port, error)}`);
  process.exit(STARTUP_ERROR_EXIT_CODE);
});
