import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/unit/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      "tests/e2e/**/*.test.ts",
    ],
    testTimeout: 60_000,
    hookTimeout: 120_000,

    fileParallelism: false,
    maxWorkers: 1,
  },
});
