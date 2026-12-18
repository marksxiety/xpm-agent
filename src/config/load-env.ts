import { existsSync } from "node:fs";
import path from "node:path";

const envDir = process.cwd();

// process.loadEnvFile does not override already-set variables.
// Load production first so it wins over .env; real process env wins over both.
if (process.env.NODE_ENV === "production") {
  const productionPath = path.join(envDir, ".env.production");
  if (existsSync(productionPath)) process.loadEnvFile(productionPath);
}

const basePath = path.join(envDir, ".env");
if (existsSync(basePath)) process.loadEnvFile(basePath);
