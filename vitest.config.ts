import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
      // "server-only" throws outside a React Server Components build. Tests
      // run server modules directly, so stub it.
      "server-only": resolve(__dirname, "./src/test/server-only.ts"),
    },
  },
  // tsconfig uses "jsx": "preserve" for Next.js; component tests need it compiled.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    // Playwright specs in e2e/ run with `pnpm test:e2e`, not Vitest.
    // Component tests (*.test.tsx) opt into jsdom with a file comment.
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
