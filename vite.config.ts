import type { Plugin } from "vite";
// `defineConfig` from vitest/config is Vite's own defineConfig plus the `test` section.
import { defineConfig } from "vitest/config";

/**
 * Adds the Cloudflare Web Analytics beacon to index.html, in production builds only.
 * The token comes from the VITE_CF_BEACON_TOKEN environment variable (set in the Cloudflare
 * build settings, see docs/DEPLOY.md). Without it, the build succeeds without analytics.
 */
function cloudflareWebAnalytics(): Plugin {
  let token: string | undefined;
  return {
    name: "cloudflare-web-analytics",
    apply: "build",
    configResolved(config) {
      token = config.env.VITE_CF_BEACON_TOKEN;
    },
    transformIndexHtml() {
      if (!token) {
        this.warn("VITE_CF_BEACON_TOKEN is not set; building without the analytics beacon.");
        return;
      }
      // The token ends up inside an HTML attribute, so accept only the characters a token has.
      if (!/^[A-Za-z0-9]+$/.test(token)) {
        throw new Error("VITE_CF_BEACON_TOKEN contains unexpected characters.");
      }
      return [
        {
          tag: "script",
          attrs: {
            defer: true,
            src: "https://static.cloudflareinsights.com/beacon.min.js",
            "data-cf-beacon": JSON.stringify({ token }),
          },
          injectTo: "body",
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [cloudflareWebAnalytics()],
  build: {
    // Always emit the engine as a separate .wasm file, even while it is small enough to be
    // inlined as a data: URL, so it's always loaded (and cached) the same way.
    assetsInlineLimit: (file) => (file.endsWith(".wasm") ? false : undefined),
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
    benchmark: {
      include: ["src/**/*.bench.ts"],
    },
  },
});
