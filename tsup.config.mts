import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22.4",
  outDir: "dist",
  clean: true,
  // A CLI ships as one runnable file; it has no library API, so no type declarations.
  dts: false,
  sourcemap: false,
  minify: false,
  splitting: false,
});
