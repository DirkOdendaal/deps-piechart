import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["__tests__/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "html"],
      // Every line and branch must be tested. Code that can never run, such as a fallback the type
      // checker requires, is marked with a "v8 ignore" comment that says why.
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
