import { afterAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../../..");
const loaderSource = pathToFileURL(path.join(repoRoot, "src", "config", "load-env.ts")).href;
const tsxLoader = pathToFileURL(require.resolve("tsx")).href;

const tempDirs: string[] = [];

async function makeTempDir(files: Record<string, string> = {}): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "xpm-load-env-"));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content, "utf8");
  }
  return dir;
}

function readLoaderEnv(cwd: string, overrides: Record<string, string | undefined>): Record<string, string | null> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ["NODE_ENV", "SERVER_PORT", "SHARED", "PROD_ONLY", "BASE_ONLY", "REAL_ONLY"]) {
    delete env[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }

  const probePath = path.join(cwd, ".xpm-load-env-probe.mjs");
  writeFileSync(
    probePath,
    `import ${JSON.stringify(loaderSource)};
process.stdout.write(JSON.stringify({
  NODE_ENV: process.env.NODE_ENV ?? null,
  SERVER_PORT: process.env.SERVER_PORT ?? null,
  SHARED: process.env.SHARED ?? null,
  PROD_ONLY: process.env.PROD_ONLY ?? null,
  BASE_ONLY: process.env.BASE_ONLY ?? null,
  REAL_ONLY: process.env.REAL_ONLY ?? null,
}));\n`,
    "utf8",
  );

  const result = spawnSync(process.execPath, ["--import", tsxLoader, probePath], {
    cwd,
    env,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(`load-env child failed (${result.status}): ${result.stderr}`);
  }
  return JSON.parse(result.stdout) as Record<string, string | null>;
}

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("config/load-env", () => {
  const baseFiles = {
    ".env": "SERVER_PORT=1111\nSHARED=base\nBASE_ONLY=base\n",
    ".env.production": "SERVER_PORT=2222\nSHARED=prod\nPROD_ONLY=prod\n",
  };

  test("loads .env.production on top of .env in production", async () => {
    const cwd = await makeTempDir(baseFiles);

    const env = readLoaderEnv(cwd, { NODE_ENV: "production" });

    expect(env.SERVER_PORT).toBe("2222");
    expect(env.SHARED).toBe("prod");
    expect(env.PROD_ONLY).toBe("prod");
    expect(env.BASE_ONLY).toBe("base");
  });

  test("keeps real process environment variables above both files", async () => {
    const cwd = await makeTempDir(baseFiles);

    const env = readLoaderEnv(cwd, {
      NODE_ENV: "production",
      SERVER_PORT: "3333",
      SHARED: "real",
      REAL_ONLY: "real",
    });

    expect(env.SERVER_PORT).toBe("3333");
    expect(env.SHARED).toBe("real");
    expect(env.REAL_ONLY).toBe("real");
    expect(env.PROD_ONLY).toBe("prod");
  });

  test("ignores .env.production outside production", async () => {
    const cwd = await makeTempDir(baseFiles);

    const env = readLoaderEnv(cwd, { NODE_ENV: "test" });

    expect(env.SERVER_PORT).toBe("1111");
    expect(env.SHARED).toBe("base");
    expect(env.PROD_ONLY).toBeNull();
  });

  test("resolves env files from process.cwd(), not the dist directory", async () => {
    const emptyCwd = await makeTempDir();

    const env = readLoaderEnv(emptyCwd, { NODE_ENV: "production" });

    expect(env.SERVER_PORT).toBeNull();
    expect(env.BASE_ONLY).toBeNull();
    expect(env.PROD_ONLY).toBeNull();
  });
});
