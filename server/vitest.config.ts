import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../src"),
    },
  },
  test: {
    // Server suites set process-wide SQLITE_PATH while creating isolated
    // databases. Forked workers keep one suite's database selection and
    // module cache out of another suite.
    pool: "forks",
    poolOptions: {
      forks: {
        singleFork: false,
      },
    },
  },
});
