// Runs the shared fixtures in /fixtures (see fixtures/README.md) through the WASM engine.
// Mirrors crates/engine/tests/fixtures.rs, so the same expectations hold on both sides.
import { readdirSync, readFileSync } from "node:fs";
import type { Engine, EngineModule, ParsedRle } from "../types";

const FIXTURES_DIR = new URL("../../../fixtures/", import.meta.url);

export type Expectation =
  | { kind: "still" }
  | { kind: "oscillator"; period: number }
  | { kind: "spaceship"; period: number; dx: number; dy: number }
  | { kind: "population"; after: number; count: number }
  | { kind: "evolve"; after: number; expect: string };

export interface Fixture {
  name: string;
  rle: ParsedRle;
  /** The text after "C test:" on each expectation line. */
  tests: string[];
}

export function loadFixtures(module: EngineModule): Fixture[] {
  return readdirSync(FIXTURES_DIR)
    .filter((name) => name.endsWith(".rle"))
    .sort()
    .map((name) => {
      const rle = module.parseRle(readFileSync(new URL(name, FIXTURES_DIR), "utf8"));
      const tests = rle.comments
        .filter((c) => c.startsWith("C test:"))
        .map((c) => c.slice("C test:".length).trim());
      return { name, rle, tests };
    });
}

export function parseExpectation(line: string): Expectation {
  const [kind, ...pairs] = line.split(/\s+/);
  const args = new Map(
    pairs.map((pair) => {
      const [key, value] = pair.split("=");
      if (key === undefined || value === undefined)
        throw new Error(`expected key=value, got "${pair}"`);
      return [key, value] as const;
    }),
  );
  const number = (key: string) => {
    const value = Number(args.get(key));
    if (!Number.isInteger(value)) throw new Error(`${kind} needs a whole number ${key}=`);
    return value;
  };
  switch (kind) {
    case "still":
      return { kind };
    case "oscillator":
      return { kind, period: number("period") };
    case "spaceship":
      return { kind, period: number("period"), dx: number("dx"), dy: number("dy") };
    case "population":
      return { kind, after: number("after"), count: number("count") };
    case "evolve": {
      const expect = args.get("expect");
      if (!expect) throw new Error("evolve needs expect=");
      return { kind, after: number("after"), expect };
    }
    default:
      throw new Error(`unknown expectation "${kind}"`);
  }
}

/** Generations an expectation runs, hence the dead margin an unbounded pattern needs. */
function margin(e: Expectation): number {
  const generations =
    e.kind === "still" ? 1 : e.kind === "oscillator" || e.kind === "spaceship" ? e.period : e.after;
  return generations + 2;
}

function setup(
  module: EngineModule,
  rle: ParsedRle,
  m: number,
): { engine: Engine; origin: number[] } {
  const rule = rle.rule ?? "B3/S23";
  const { pattern, boundedGrid } = rle;
  const engine = boundedGrid
    ? module.createEngine({ ...boundedGrid, rule })
    : module.createEngine({
        width: pattern.width + 2 * m,
        height: pattern.height + 2 * m,
        rule,
        boundary: "dead",
      });
  const origin = boundedGrid ? [0, 0] : [m, m];
  engine.stamp(pattern, origin[0] ?? 0, origin[1] ?? 0);
  return { engine, origin };
}

const cellsOf = (engine: Engine) => engine.serialize().cells;
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function liveCells(engine: Engine): string[] {
  const { cells, width } = engine.serialize();
  const result: string[] = [];
  cells.forEach((state, i) => {
    if (state !== 0) result.push(`${i % width},${Math.floor(i / width)}`);
  });
  return result.sort();
}

/** Returns null if the fixture meets the expectation, otherwise what went wrong. */
export function checkExpectation(
  module: EngineModule,
  rle: ParsedRle,
  e: Expectation,
): string | null {
  const { engine, origin } = setup(module, rle, margin(e));
  try {
    const start = cellsOf(engine);
    switch (e.kind) {
      case "still":
        engine.step();
        return same(cellsOf(engine), start) ? null : "changed after one generation";
      case "oscillator":
        for (let generation = 1; generation <= e.period; generation++) {
          engine.step();
          const back = same(cellsOf(engine), start);
          if (back && generation < e.period)
            return `returned to its start already at generation ${generation}`;
          if (!back && generation === e.period)
            return `is not back at its start after ${e.period} generations`;
        }
        return null;
      case "spaceship": {
        const shifted = liveCells(engine)
          .map((cell) => cell.split(",").map(Number))
          .map(([x = 0, y = 0]) => `${x + e.dx},${y + e.dy}`)
          .sort();
        engine.step(e.period);
        return liveCells(engine).join(" ") === shifted.join(" ")
          ? null
          : `after ${e.period} generations it is not shifted by (${e.dx}, ${e.dy})`;
      }
      case "population": {
        engine.step(e.after);
        const actual = engine.population();
        return actual === e.count
          ? null
          : `population after ${e.after} is ${actual}, expected ${e.count}`;
      }
      case "evolve": {
        engine.step(e.after);
        const [ox = 0, oy = 0] = origin;
        const expected = module.parseRle(
          `x = ${engine.width - ox}, y = ${engine.height - oy}\n${e.expect}`,
        );
        const reference = module.restoreEngine({
          ...engine.serialize(),
          cells: new Uint8Array(engine.width * engine.height),
        });
        reference.stamp(expected.pattern, ox, oy);
        const result = same(cellsOf(engine), cellsOf(reference))
          ? null
          : `after ${e.after} generations the grid differs from expect=${e.expect}`;
        reference.dispose();
        return result;
      }
    }
  } finally {
    engine.dispose();
  }
}
