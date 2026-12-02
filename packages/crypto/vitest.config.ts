import { dbTestConfig } from "@dms/db/testing/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...dbTestConfig("crypto"),
    coverage: {
      provider: "v8",
      // Enforced on full runs only (pnpm verify and CI set DMS_COVERAGE=1), so a focused run like
      // `pnpm --filter @dms/db test leak-suite` is judged by its tests, not by package coverage.
      enabled: process.env.DMS_COVERAGE === "1",
      include: ["src/**"],
      reporter: ["text-summary"],
      thresholds: { lines: 95, functions: 95, branches: 95, statements: 95 },
    },
  },
});
