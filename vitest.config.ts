import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["server/src/**/*.ts", "client/src/**/*.{ts,tsx}", "api/**/*.ts"],
      exclude: ["client/src/main.tsx", "server/src/index.ts", "**/*.d.ts"],
      reporter: ["text-summary", "html"],
      // CI fails if coverage drops below these floors (measured ~91% lines, ~82% branches).
      thresholds: { statements: 85, branches: 75, functions: 85, lines: 85 }
    }
  }
});
