import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    // Playwright specs in e2e/ run with `pnpm test:e2e`, not Vitest.
    include: ["src/**/*.test.ts"],
  },
});
