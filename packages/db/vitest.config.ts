import { defineConfig } from "vitest/config";
import { dbTestConfig } from "./test/helpers/vitest";

export default defineConfig({
  test: {
    ...dbTestConfig("db"),
    coverage: {
      provider: "v8",
      // Enforced on full runs only (pnpm verify and CI set DMS_COVERAGE=1), so a focused run like
      // `pnpm --filter @dms/db test leak-suite` is judged by its tests, not by package coverage.
      enabled: process.env.DMS_COVERAGE === "1",
      include: ["src/**"],
      reporter: ["text-summary"],
      // Tenancy code: a floor so untested paths can't slip in (Task 6.1).
      thresholds: { lines: 90, functions: 90, statements: 85, branches: 70 },
    },
  },
});
