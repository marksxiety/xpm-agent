"use strict";

// Loaded via NODE_OPTIONS --require in the agent and every Node child it
// spawns. On Windows, pm2's paths.js applies the PM2_DAEMON_* overrides and
// then unconditionally replaces them with the machine-wide named pipes; this
// shim wraps paths.js so the explicit per-run pipes survive.
if (process.env.XPM_ISOLATE_PM2 === "1") {
  const fs = require("node:fs");

  const probeFile = process.env.XPM_SHIM_PROBE;
  if (probeFile) {
    try {
      fs.appendFileSync(probeFile, `${process.pid}\n`);
    } catch {
      // Probe failures are reported by the test through the missing file.
    }
  }

  const pathsPath = process.env.XPM_PM2_PATHS_PATH || require.resolve("pm2/paths.js");
  try {
    const original = require(pathsPath);
    const cacheEntry = require.cache[pathsPath];
    if (cacheEntry && typeof original === "function" && !original.__xpmPatched) {
      const wrapped = (overHome) => {
        const structure = original(overHome);
        if (process.env.PM2_DAEMON_RPC_PORT) structure.DAEMON_RPC_PORT = process.env.PM2_DAEMON_RPC_PORT;
        if (process.env.PM2_DAEMON_PUB_PORT) structure.DAEMON_PUB_PORT = process.env.PM2_DAEMON_PUB_PORT;
        if (process.env.PM2_INTERACTOR_RPC_PORT) structure.INTERACTOR_RPC_PORT = process.env.PM2_INTERACTOR_RPC_PORT;
        return structure;
      };
      wrapped.__xpmPatched = true;
      cacheEntry.exports = wrapped;
    }
  } catch (error) {
    if (process.env.XPM_SHIM_STRICT === "1") throw error;
  }
}
