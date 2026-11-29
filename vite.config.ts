import { defineConfig } from "vite";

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
});
