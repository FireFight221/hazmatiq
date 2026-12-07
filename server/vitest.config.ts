import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../src"),
    },
  },
  test: {
    // Server suites use process-wide SQLITE_PATH while creating isolated
    // databases. Serial file execution prevents one suite from changing the
    // database selected by another suite during module initialization.
    fileParallelism: false,
  },
});
