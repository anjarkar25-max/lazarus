import { configDefaults, defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 180_000,
    // `npm run resurrect` writes generated suites to resurrected/<name>/; they are outputs, not part of this repo's tests.
    exclude: [...configDefaults.exclude, "resurrected/**"],
  },
});
