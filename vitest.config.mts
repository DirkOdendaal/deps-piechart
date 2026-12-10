import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["__tests__/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The CLI entry point only wires things together and prints; its logic is tested via the other modules.
      exclude: ["src/cli.ts"],
      reporter: ["text", "html"],
    },
  },
});
