// Differential testing: the Rust engine (through WASM) and the naive TypeScript reference
// stepper must agree on every generation, across sizes, boundaries and rules. Any disagreement
// is a bug in one of them.
import { beforeAll, describe, expect, it } from "vitest";
import { loadEngineForTests } from "./testing/load-node";
import { parseCanonicalRule, referenceStep } from "./testing/reference-stepper";
import type { BoundaryKind, EngineModule } from "./types";

let module: EngineModule;
beforeAll(async () => {
  module = await loadEngineForTests();
});

const SIZES: [number, number][] = [
  [1, 1],
  [1, 7],
  [7, 1],
  [2, 2],
  [3, 3],
  [17, 13],
  [64, 64],
];
const BOUNDARIES: BoundaryKind[] = ["dead", "wrap", "clamp"];
// Life, HighLife, Seeds, an odd rule where empty cells are born (B0), Replicator, and
// two rules with 4 neighbors: parity, and one that treats live and dead cells differently.
const RULES = ["B3/S23", "B36/S23", "B2/S", "B0/S8", "B1357/S1357", "B13/S13V", "B2/S013V"];
const GENERATIONS = 30;

describe("WASM engine vs. reference stepper", () => {
  for (const rule of RULES) {
    for (const boundary of BOUNDARIES) {
      it(`agree on ${rule} with ${boundary} edges`, () => {
        const reference = parseCanonicalRule(rule);
        SIZES.forEach(([width, height], i) => {
          const engine = module.createEngine({ width, height, rule, boundary });
          engine.randomize(0.4, 1000 + i);
          let expected = engine.serialize().cells;
          for (let generation = 1; generation <= GENERATIONS; generation++) {
            engine.step();
            expected = referenceStep(expected, width, height, boundary, reference);
            const actual = engine.serialize().cells;
            // A precise message on the first mismatch, instead of a 4096-element diff.
            if (!actual.every((state, j) => state === expected[j])) {
              expect.fail(`${width}×${height} differs at generation ${generation}`);
            }
          }
          engine.dispose();
        });
      });
    }
  }
});
