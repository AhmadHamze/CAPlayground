// `defineConfig` from vitest/config is Vite's own defineConfig plus the `test` section.
import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    rolldownOptions: {
      onwarn(warning, defaultHandler) {
        // react-router ships "use client" directives for React Server Components, which we don't
        // use. Dropping them during bundling is harmless, so don't print a warning for each one.
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") return;
        defaultHandler(warning);
      },
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
