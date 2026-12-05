// Compiles crates/engine to WebAssembly and copies the module to where Vite imports it from.
// Run with `pnpm build:wasm`. Node runs this TypeScript file directly (type stripping).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";

const target = "wasm32-unknown-unknown";
const built = `target/${target}/release/ca_engine.wasm`;
const outDir = "src/engine/generated";
const out = `${outDir}/ca_engine.wasm`;

execFileSync("cargo", ["build", "--release", "--target", target, "--package", "ca-engine"], {
  stdio: "inherit",
});
mkdirSync(outDir, { recursive: true });
copyFileSync(built, out);

const kib = (statSync(out).size / 1024).toFixed(1);
console.log(`build-wasm: ${out} (${kib} KiB)`);
