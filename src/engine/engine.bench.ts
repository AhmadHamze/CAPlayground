// Benchmarks in Node: the WASM engine vs. the naive TypeScript reference stepper.
// Run with `pnpm bench`. Same setup as crates/engine/examples/bench.rs: 30% random soup,
// seed 42, B3/S23 on a torus. Each WASM iteration is 10 generations and each reference
// iteration is 1 generation, so generations/s = 10 × ops/s for WASM, = ops/s for the reference.
// (Vitest 5 runs benchmarks inside a test, through the `bench` fixture in the test context.)
import { test } from "vitest";
import { loadEngineForTests } from "./testing/load-node";
import { parseCanonicalRule, referenceStep } from "./testing/reference-stepper";

const module = await loadEngineForTests();
const life = parseCanonicalRule("B3/S23");

for (const size of [256, 512, 1024]) {
  test(`${size}×${size}`, async ({ bench }) => {
    const engine = module.createEngine({
      width: size,
      height: size,
      rule: "B3/S23",
      boundary: "wrap",
    });
    engine.randomize(0.3, 42);
    engine.step(10);
    let cells = engine.serialize().cells;

    await bench.compare(
      bench("WASM engine (10 generations)", () => {
        engine.step(10);
      }),
      bench("TS reference (1 generation)", () => {
        cells = referenceStep(cells, size, size, "wrap", life);
      }),
    );
    engine.dispose();
  });
}
