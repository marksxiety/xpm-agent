import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts"],
    setupFiles: ["./src/tests/preload.ts"],
    testTimeout: 180000,
    hookTimeout: 120000,
  },
});
